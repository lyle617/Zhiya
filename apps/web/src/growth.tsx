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
  const errors = tasks
    .flatMap((task) =>
      task.progress.flatMap((first, index) =>
        first.correct ? [] : [{ first, task, index }],
      ),
    )
    .sort((a, b) => b.first.at - a.first.at);
  const pending = errors.filter((e) => needsCorrection(e.first));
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
      {!!pending.length && (
        <button
          className="primary"
          onClick={() =>
            navigate(
              "correct:" + pending[0].task.id + ":" + pending[0].index + ":all",
            )
          }
        >
          <Target />
          连续订正全部待订正错题
        </button>
      )}
      {pending.map(({ first, task, index }) => (
        <button
          className="child-row"
          key={task.id + index}
          onClick={() => navigate("correct:" + task.id + ":" + index)}
        >
          <span>
            {task.items[index].stem}
            <small>
              {task.title} · {localDay(first.at)} · 第 {index + 1} 题
            </small>
          </span>
          去订正
          <ChevronRight />
        </button>
      ))}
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
        <details key={task.id + index}>
          <summary>
            {task.items[index].stem} ·{" "}
            {reviewed.has(task.id + ":" + index) ? "已复做" : "已订正"}
          </summary>
          <p>
            {task.title} · 首答 {first.value} · 订正 {first.correction?.value}
          </p>
          <p className="muted">{task.items[index].explanation}</p>
        </details>
      ))}
    </section>
  );
}

export function isCurrent(goal: Goal, child: Profile) {
  return goal.grade === child.grade && goal.term === child.term;
}

function schedule(goal: Goal, child: Profile) {
  if (!isCurrent(goal, child)) return "以前学过的内容";
  if (goal.pending) return goal.pending + " 题待订正";
  if (!goal.due) return "本轮复习已完成";
  if (!goal.active && !goal.hasNew) return "这一课暂时没有新题了";
  if (goal.dueNow) return "今天可以复习";
  return "下次复习 " + goal.due;
}

export function Growth({
  goals,
  child,
  revisit,
  receipt,
}: {
  goals: Goal[];
  child: Profile;
  revisit?: (g: Goal) => void;
  receipt?: (task: string) => void;
}) {
  const { navigate } = useView();
  const ordered = [...goals].sort(
    (a, b) => Number(b.dueNow) - Number(a.dueNow),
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
      {!goals.length && revisit && (
        <p className="muted">完成第一道题，就能看到你的进步啦。</p>
      )}
      {goals.length > 0 && (
        <p className="muted">
          {receipt
            ? "同一目标在两个不同日期独立答对新题，记为已掌握。再答错时重新累计。"
            : "在两个不同的日子，自己答对新题，就能点亮两片叶子。"}
        </p>
      )}
      {ordered.map((g) => (
        <article className="sheet stack" key={g.unit + g.dictation}>
          <div className="line">
            <h2>
              <Sprout />
              {g.title}
              {g.dictation ? " · 听写" : ""}
            </h2>
            <span className={"pill " + (g.mastered ? "sage" : "blue")}>
              {g.mastered ? "已掌握" : "独立答对 " + g.days.length + " 天"}
            </span>
          </div>
          <div className="line">
            <div>
              <p className="row">
                {[0, 1].map((i) => (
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
                {g.subject} · 已订正 {g.corrected} 题
                {g.days.length > 0 ? " · 独立答对 " + g.days.join("、") : ""}
              </small>
            </div>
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
                  key={e.task + e.index}
                  onClick={() => receipt(e.task)}
                >
                  <span>
                    {localDay(e.at)} · 第 {e.index + 1} 题
                    <small>
                      {!e.correct
                        ? "首答错误"
                        : e.independent
                          ? "独立答对新题"
                          : e.help
                            ? "提示后答对"
                            : "答对，未计入独立日"}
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
      ))}
    </>
  );
}
