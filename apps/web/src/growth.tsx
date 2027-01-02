import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Sprout,
  Target,
  BookOpen,
} from "lucide-react";
import {
  localDay,
  needsCorrection,
  useView,
  type Task,
  type Goal,
  type Profile,
} from "./api";

type ExtendedTask = Task & {
  origin?: "free_drill" | "assigned_drill";
};

function isDrillCorrection(task: ExtendedTask) {
  if (task.kind !== "interactive_drill") return false;
  if (task.origin === "free_drill") return true;
  return task.solvedCount !== undefined && task.solvedCount < task.items.length;
}

function drillTarget(task: ExtendedTask) {
  if (!task.pluginType) return "home";
  if (task.origin === "free_drill" && !task.plannedCount) {
    return "drill:" + task.pluginType;
  }
  return "drill:" + task.pluginType + ":" + task.id;
}

export function Mistakes({
  tasks,
  goals,
  practice,
}: {
  tasks: Task[];
  goals: Goal[];
  practice: () => void;
}) {
  const { navigate } = useView();
  const extendedTasks = tasks as ExtendedTask[];
  const errors = extendedTasks
    .flatMap((task) =>
      task.progress.flatMap((first, index) =>
        first.correct ? [] : [{ first, task, index }],
      ),
    )
    .sort((a, b) => b.first.at - a.first.at);
  const pending = errors.filter((e) => needsCorrection(e.first));
  const standardPending = pending.filter((e) => !isDrillCorrection(e.task));
  const fixed = errors.filter((e) => e.first.correction);
  const reviewed = new Set(
    goals.flatMap((g) =>
      g.evidence.filter((e) => e.reviewed).map((e) => e.task + ":" + e.index),
    ),
  );
  return (
    <section className="child stack">
      <div className="line">
        <h1>错题再练</h1>
        <button className="soft" onClick={() => navigate("home")}>
          <ArrowLeft />
          回清单
        </button>
      </div>
      {pending.length > 0 ? (
        <h2>
          <Target />
          还有 {pending.length} 道题待订正
        </h2>
      ) : (
        <p className="success">没有待订正的题啦！</p>
      )}
      {!!standardPending.length && (
        <button
          className="primary"
          onClick={() =>
            navigate(
              "correct:" +
                standardPending[0].task.id +
                ":" +
                standardPending[0].index +
                ":all",
            )
          }
        >
          <Target />
          连续订正全部待订正错题
        </button>
      )}
      {pending.map(({ first, task, index }) => {
        const viaDrill = isDrillCorrection(task);
        return (
          <button
            className="child-row"
            key={task.id + ":" + index}
            onClick={() =>
              navigate(
                viaDrill
                  ? drillTarget(task)
                  : "correct:" + task.id + ":" + index,
              )
            }
          >
            <span>
              {task.items[index].stem}
              <small>
                {task.title}
                {task.origin === "free_drill" ? " · 自选闯关" : ""} ·{" "}
                {localDay(first.at)} · 第 {index + 1} 题
              </small>
            </span>
            {viaDrill ? "回闯关订正" : "去订正"}
            <ChevronRight />
          </button>
        );
      })}
      {pending.length > 0 && (
        <button className="soft" onClick={practice}>
          <BookOpen />
          再练三道同类题
        </button>
      )}
      {fixed.length > 0 && (
        <h2>
          <CheckCircle2 />
          已订正 {fixed.length} 题
        </h2>
      )}
      {fixed.map(({ task, first, index }) => (
        <details key={task.id + ":" + index}>
          <summary>
            {task.items[index].stem} ·{" "}
            {reviewed.has(task.id + ":" + index) ? "已复做" : "已订正"}
          </summary>
          <p>
            {task.title}
            {task.origin === "free_drill" ? "（自选闯关）" : ""} · 首答{" "}
            {first.value} · 订正 {first.correction?.value}
          </p>
          <p className="muted">{task.items[index].explanation}</p>
        </details>
      ))}
    </section>
  );
}

export function isCurrent(goal: Goal, child: Profile) {
  return (
    goal.curriculumBound !== false &&
    goal.grade === child.grade &&
    goal.term === child.term
  );
}

function schedule(goal: Goal, child: Profile) {
  if (goal.curriculumBound === false) {
    return goal.pending
      ? `${goal.pending} 题待订正（自选练习）`
      : "自选练习 · 不计入教材单元掌握";
  }
  if (!isCurrent(goal, child)) return "以前学过的内容";
  if (goal.pending) return goal.pending + " 题待订正";
  if (!goal.due) return "本轮复习已完成";
  if (!goal.active && !goal.hasNew) return "这一课暂时没有新题了";
  if (goal.dueNow) return "今天可以复习";
  return "下次复习 " + goal.due;
}

function evidenceStatus(e: Goal["evidence"][number]) {
  if (!e.correct) return e.help === null ? "纸面首答错误" : "首答错误";
  if (e.independent) return "独立答对新题";
  if (e.help === true) return "提示后答对";
  if (e.help === null) return "纸面答对（独立性待确认）";
  return "重复题答对（未计入独立新题）";
}

export function Growth({
  goals,
  child,
  revisit,
  assignReview,
  receipt,
}: {
  goals: Goal[];
  child: Profile;
  revisit?: (g: Goal) => void;
  assignReview?: (g: Goal) => void;
  receipt?: (task: string) => void;
}) {
  const { navigate } = useView();
  const ordered = [...goals].sort(
    (a, b) =>
      Number(b.dueNow) - Number(a.dueNow) ||
      Number(b.curriculumBound !== false) - Number(a.curriculumBound !== false),
  );
  return (
    <>
      {revisit && (
        <div className="line">
          <h1>我的成长</h1>
          <button className="soft" onClick={() => navigate("home")}>
            <ArrowLeft />
            回清单
          </button>
        </div>
      )}
      {receipt && goals.length > 0 && (
        <div className="line">
          <h2>
            <Sprout />
            累计成长（跨周全部记录）
          </h2>
          <small className="muted">不随上方周次切换</small>
        </div>
      )}
      {!goals.length && revisit && (
        <p className="muted">完成第一道题，就能看到你的进步啦。</p>
      )}
      {goals.length > 0 && (
        <p className="muted">
          {receipt
            ? "教材单元在两个不同日期独立答对新题，记为已掌握；自选闯关和纸面作答单独记录，不误算为教材单元掌握。"
            : "在两个不同的日子，自己答对教材新题，就能点亮两片叶子；自选闯关也会帮你记录练习足迹。"}
        </p>
      )}
      {ordered.map((g) => {
        const isFreePractice = g.curriculumBound === false;
        return (
          <article className="sheet stack" key={g.unit + ":" + g.dictation}>
            <div className="line">
              <h2>
                <Sprout />
                {g.title}
                {g.dictation ? " · 听写" : ""}
              </h2>
              {isFreePractice ? (
                <span className="pill amber">自选练习</span>
              ) : (
                <span className={"pill " + (g.mastered ? "sage" : "blue")}>
                  {g.mastered ? "已掌握" : "独立答对 " + g.days.length + " 天"}
                </span>
              )}
            </div>
            <div className="line">
              <div>
                <p className="row">
                  {!isFreePractice &&
                    [0, 1].map((i) => (
                      <Sprout
                        key={i}
                        className={
                          g.days[i] ? "text-emerald-700" : "text-slate-300"
                        }
                      />
                    ))}
                  {schedule(g, child)}
                </p>
                <small>
                  {g.subject} · 共练 {g.evidence.length} 题 · 已订正{" "}
                  {g.corrected} 题
                  {!isFreePractice && g.days.length > 0
                    ? " · 独立答对 " + g.days.join("、")
                    : ""}
                </small>
              </div>
              {assignReview &&
                !isFreePractice &&
                isCurrent(g, child) &&
                !g.pending &&
                g.dueNow &&
                (g.active || g.hasNew) &&
                (g.active ? (
                  <span className="pill sage">已安排复习</span>
                ) : (
                  <button className="primary" onClick={() => assignReview(g)}>
                    <Target />
                    安排复习一题
                  </button>
                ))}
              {revisit &&
                (g.pending ? (
                  <button className="soft" onClick={() => navigate("mistake")}>
                    <Target />
                    去订正
                  </button>
                ) : (
                  isCurrent(g, child) &&
                  g.dueNow &&
                  (g.active || g.hasNew) && (
                    <button className="primary" onClick={() => revisit(g)}>
                      {g.active ? "继续练习" : "换一道新题"}
                      <ChevronRight />
                    </button>
                  )
                ))}
            </div>
            {receipt && (
              <details>
                <summary>作答记录 · {g.evidence.length} 题</summary>
                {[...g.evidence].reverse().map((e) => (
                  <button
                    className="list-row"
                    key={e.task + ":" + e.index}
                    onClick={() => receipt(e.task)}
                  >
                    <span>
                      {localDay(e.at)} · 第 {e.index + 1} 题
                      <small>
                        {evidenceStatus(e)}
                        {e.reviewed
                          ? " · 已复做"
                          : e.corrected
                            ? " · 已订正"
                            : !e.correct
                              ? " · 待订正"
                              : ""}
                      </small>
                    </span>
                    看回执
                    <ChevronRight />
                  </button>
                ))}
              </details>
            )}
          </article>
        );
      })}
    </>
  );
}
