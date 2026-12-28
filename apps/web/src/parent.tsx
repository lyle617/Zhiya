import { Evidence } from "./knowledge";
import { Guide } from "./guide";
import { useState } from "react";
import "./workbench.css";
import {
  drillNames,
  gameNames,
  drillType,
  gameMode,
  type DrillType,
  type GameMode,
  grades,
  gradeNames,
  gradeTrack,
} from "@zhiya/shared";
import { type Body, firstLesson, lessonLabel, needsCorrection } from "./api";
import {
  Camera,
  Check,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  Clock3,
  Eraser,
  Headphones,
  FilePenLine,
  Pencil,
  Printer,
  Send,
  SlidersHorizontal,
  Calculator,
  BookOpenCheck,
  ChartNoAxesCombined,
  Puzzle,
  ShieldCheck,
  UserRound,
  Sparkles,
  Wrench,
} from "lucide-react";
import {
  uuid,
  type Action,
  type Profile,
  type State,
  type Course,
  type Task,
  completed,
  labels,
  gradeName,
  useView,
} from "./api";

const tools = [
  {
    label: "整页批改",
    caption: "拍照核对作业",
    icon: Camera,
    color: "red",
    id: "photo",
  },
  {
    label: "试卷擦除",
    caption: "去手写印重练",
    icon: Eraser,
    color: "blue",
    id: "erase",
  },
  {
    label: "作文精批",
    caption: "局部点拨批注",
    icon: FilePenLine,
    color: "purple",
    id: "essay",
  },
  {
    label: "打印巩固卷",
    caption: "生成 A4 纸卷",
    icon: Printer,
    color: "teal",
    id: "print",
  },
];

function emptyBankHint(child: Profile) {
  return (
    gradeName(child) +
    "暂无同步题库。可先选互动闯关，或用试卷擦除准备纸笔练习。"
  );
}
const themes = [
  "🧱 乐高积木",
  "🦖 恐龙世界",
  "🚀 太空探索",
  "⚽ 足球比赛",
  "🐱 小猫日记",
];
export function Settings({
  tasks,
  profile,
  save,
}: {
  profile?: Profile;
  tasks?: Task[];
  save: (p: Body<"profile">) => void;
}) {
  const [name, setName] = useState(profile?.name || "");
  const [grade, setGrade] = useState(profile?.grade || 2);
  const [term, setTerm] = useState<"上" | "下">(profile?.term || "上");
  const [minutes, setMinutes] = useState<10 | 15 | 20>(profile?.minutes || 15);
  const original = profile?.interests.split("、") ?? [];
  const [tags, setTags] = useState(original.filter((x) => themes.includes(x)));
  const [custom, setCustom] = useState(
    original.filter((x) => !themes.includes(x)).join("、"),
  );
  const interests = [...tags, custom.trim()].filter(Boolean).join("、");
  return (
    <div className={tasks ? "columns profile-layout" : ""}>
      <form
        className={tasks ? "sheet stack" : "stack"}
        onSubmit={(e) => {
          e.preventDefault();
          save({ id: profile?.id, name, grade, term, minutes, interests });
        }}
      >
        <h2>
          <UserRound size={20} />
          {profile ? "孩子画像" : "添加孩子"}
        </h2>
        <label>
          昵称
          <input
            maxLength={12}
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            年级
            <select value={grade} onChange={(e) => setGrade(+e.target.value)}>
              {grades.map((n) => (
                <option key={n} value={n}>
                  {gradeNames[n - 1]}年级 · {gradeTrack(n)}
                </option>
              ))}
            </select>
          </label>
          <label>
            册次
            <select
              value={term}
              onChange={(e) => setTerm(e.target.value as "上" | "下")}
            >
              <option value="上">上册</option>
              <option value="下">下册</option>
            </select>
          </label>
        </div>
        <p className="muted">语文、数学 · 人教版</p>
        <fieldset>
          <legend>兴趣主题</legend>
          <div className="row interests">
            {themes.map((tag) => (
              <button
                type="button"
                key={tag}
                className="soft"
                aria-pressed={tags.includes(tag)}
                onClick={() =>
                  setTags(
                    tags.includes(tag)
                      ? tags.filter((t) => t !== tag)
                      : [...tags, tag],
                  )
                }
              >
                {tag}
                {tags.includes(tag) && <Check size={16} />}
              </button>
            ))}
          </div>
          <label>
            自定义兴趣与讲解偏好
            <input
              value={custom}
              maxLength={60}
              placeholder="例如，喜欢用画图来理解问题"
              onChange={(e) => setCustom(e.target.value)}
            />
          </label>
        </fieldset>
        {interests.length > 60 && (
          <p role="alert">兴趣和偏好合计最多 60 个字符，请精简后再保存。</p>
        )}
        <fieldset>
          <legend>每次屏幕时长</legend>
          <div className="row">
            {([10, 15, 20] as const).map((n) => (
              <button
                type="button"
                className="soft"
                aria-pressed={n === minutes}
                key={n}
                onClick={() => setMinutes(n)}
              >
                {n} 分钟
              </button>
            ))}
          </div>
        </fieldset>
        <button
          className="primary"
          disabled={!name.trim() || interests.length > 60}
        >
          <Check />
          保存档案
        </button>
      </form>
      {tasks && profile && (
        <div className="stack">
          <Evidence key={profile.id} child={profile.id}>
            <h2>
              <Sparkles />
              伴学画像预览
            </h2>
            <h1>
              {name || "孩子"} · {gradeNames[grade - 1]}年级{term}册
            </h1>
            <div className="row">
              <span className="pill">{gradeTrack(grade)}</span>
              <span className="pill">
                <ShieldCheck size={16} />
                护眼 {minutes} 分钟
              </span>
            </div>
          </Evidence>
        </div>
      )}
    </div>
  );
}

type Args = {
  child: Profile;
  state: State;
  tasks: Task[];
  send: Action;
  open: (id: string) => void;
  finish: (message: string) => void;
};
export function arrange(data: State, p: Profile) {
  return data.courses.filter((c) => c.grade === p.grade && c.term === p.term);
}
export function LessonForm({
  child,
  state,
  send,
  finish,
  onPrinted,
  kind,
  initial,
  original,
  source,
}: {
  child: Profile;
  state: State;
  send: Action;
  finish: (s: string) => void;
  onPrinted?: (id: string) => void;
  kind: Body<"plan">["items"][number]["kind"];
  initial?: Course;
  original?: string;
  source?: { task: string; index: number; first: Task["progress"][number] };
}) {
  const { navigate } = useView();
  const list = arrange(state, child);
  const defaultSubject =
    initial?.subject ||
    (list.some((c) => c.subject === "数学")
      ? "数学"
      : (list[0]?.subject ?? "数学"));
  const [subject, setSubject] = useState(defaultSubject);
  const [id, setId] = useState(initial?.id || "");
  const [mode, setMode] = useState<"ai" | "bank">(
    source && state.ai ? "ai" : "bank",
  );
  const [analyzing, setAnalyzing] = useState(false);
  const [suggestion, suggest] = useState<{ cause: string; question: string }>();
  const [scene, setScene] = useState(kind);
  const [count, setCount] = useState(3);
  const [cause, setCause] = useState("");
  const [pending, setPending] = useState(false);
  const [ref, setRef] = useState(original || "");
  const [key, setKey] = useState(uuid);
  const current = list.filter((c) => c.subject === subject);
  const topic = current.find((c) => c.id === id) || firstLesson(current);
  const [problem, setProblem] = useState("");
  const bankHint = emptyBankHint(child);
  const isPrint = scene === "print";
  return (
    <form
      className="stack"
      onChange={() => setKey(uuid())}
      onSubmit={async (e) => {
        e.preventDefault();
        if (!topic) return;
        setPending(true);
        setProblem("");
        try {
          const result = await send("plan", {
            child: child.id,
            key,
            items: [
              {
                unit: topic.id,
                kind: scene,
                mode,
                count,
                original: ref,
                cause,
              },
            ],
          });
          const printedId =
            result && "taskIds" in result ? result.taskIds?.[0] : undefined;
          if (isPrint && printedId && onPrinted) {
            onPrinted(printedId);
          } else {
            finish(
              isPrint
                ? "试卷已生成，点开任务即可打印。"
                : "已发给" + child.name + "。",
            );
          }
        } catch (e) {
          setProblem((e as Error).message);
        } finally {
          setPending(false);
        }
      }}
    >
      <h2>
        {source
          ? "核对错因与立即追练"
          : isPrint
            ? "生成 A4 打印巩固卷"
            : "自选练习 · 立即发送"}
      </h2>
      {!list.length ? (
        <div className="empty-bank stack" role="status">
          <div>
            <strong>当前册次暂无内置课本题库</strong>
            <p>{bankHint}</p>
          </div>
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => {
                finish("");
                navigate("profile");
              }}
            >
              <Pencil size={17} />
              去修改年级册次
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3">
            <label>
              学科
              <select
                value={subject}
                disabled={!!source}
                onChange={(e) => {
                  setSubject(e.target.value);
                  setId("");
                }}
              >
                <option>数学</option>
                <option>语文</option>
              </select>
            </label>
            <label>
              题量
              <select value={count} onChange={(e) => setCount(+e.target.value)}>
                {[3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} 题
                  </option>
                ))}
              </select>
            </label>
          </div>
          {current.length ? (
            <label>
              课文或知识点
              <select
                disabled={!!source}
                value={topic?.id}
                onChange={(e) => setId(e.target.value)}
              >
                {current.map((c) => (
                  <option key={c.id} value={c.id}>
                    {lessonLabel(c)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="empty-bank" role="status">
              <p>
                {gradeName(child)}暂无{subject}课次，可切换另一学科或调整册次。
              </p>
              <button
                type="button"
                className="link"
                onClick={() => {
                  finish("");
                  navigate("profile");
                }}
              >
                <Pencil size={16} />
                修改年级册次
              </button>
            </div>
          )}
          {topic?.reviewYear && (
            <small className="muted">
              人教版 · {topic.reviewYear} 年审核 ·{" "}
              {topic.subject === "数学" ? "本单元起始页" : "课本"}第{" "}
              {topic.page} 页
            </small>
          )}
        </>
      )}
      <label>
        练习场景
        <select
          disabled={!!source}
          value={scene}
          onChange={(e) => setScene(e.target.value as typeof scene)}
        >
          {["sync", "mistake", "transfer", "weak", "unit", "print"].map((k) => (
            <option key={k} value={k}>
              {k === "print" ? "A4 打印巩固卷（纸笔完成）" : labels[k]}
            </option>
          ))}
        </select>
      </label>
      {["mistake", "transfer", "weak"].includes(scene) && (
        <>
          <label>
            原题
            <textarea
              maxLength={300}
              required={scene === "mistake"}
              readOnly={!!source}
              value={ref}
              onChange={(e) => setRef(e.target.value)}
            />
          </label>
          {source && (
            <>
              <p>
                首答 {source.first.value}{" "}
                {source.first.correction &&
                  " · 订正 " + source.first.correction.value}
              </p>
              {state.features.tutor ? (
                <button
                  className="soft"
                  type="button"
                  disabled={pending || analyzing}
                  onClick={async () => {
                    setAnalyzing(true);
                    setProblem("");
                    try {
                      suggest(
                        await send("diagnose", {
                          task: source.task,
                          index: source.index,
                        }),
                      );
                    } catch (e) {
                      setProblem((e as Error).message);
                    } finally {
                      setAnalyzing(false);
                    }
                  }}
                >
                  <Sparkles />
                  {analyzing ? "正在核对…" : "AI 分析可能错因"}
                </button>
              ) : (
                <p className="ai-note" role="status">
                  当前未配置 AI
                  错因分析，可直接对照首答手动填写错因，并用原始题库安排同类追练。
                </p>
              )}
              {suggestion && (
                <div className="tip stack">
                  <p>待核对 · {suggestion.cause}</p>
                  <p>问问孩子「{suggestion.question}」</p>
                  {suggestion.cause !== "尚不确定" && (
                    <button
                      className="soft"
                      type="button"
                      disabled={pending || cause === suggestion.cause}
                      onClick={() => {
                        setCause(suggestion.cause);
                        setKey(uuid());
                      }}
                    >
                      <Check />
                      确认并填入错因
                    </button>
                  )}
                </div>
              )}
            </>
          )}
          <label>
            已确认错因
            <input
              maxLength={300}
              placeholder="例如：进位漏加 1、看错运算符号"
              value={cause}
              onChange={(e) => setCause(e.target.value)}
            />
          </label>
        </>
      )}
      <div className="stack" style={{ gap: "8px" }}>
        <div className="grid grid-cols-2 gap-2">
          {(["bank", "ai"] as const).map((m) => (
            <button
              key={m}
              type="button"
              className="soft"
              aria-pressed={m === mode}
              disabled={m === "ai" && !state.ai}
              onClick={() => {
                setMode(m);
                setKey(uuid());
              }}
            >
              {m === "ai" ? "AI 出题" : "原始题库"}
            </button>
          ))}
        </div>
        {!state.ai && (
          <p className="ai-note" role="status">
            当前未开启 AI 出题，已使用内置精选「原始题库」直接组题。
            <button
              type="button"
              className="link"
              onClick={() => {
                finish("");
                navigate("ops");
              }}
            >
              去运维台查看
            </button>
          </p>
        )}
      </div>
      <p className={"form-note" + (isPrint ? " paper-note" : "")}>
        {isPrint
          ? "生成带卷号的 A4 试卷，纸上作答后可拍照回传。"
          : `确认后，这组练习将直接发到${child.name}的今日清单。`}
      </p>
      {problem && <p role="alert">{problem}</p>}
      <button className="primary" disabled={pending || analyzing || !topic}>
        {isPrint ? <Printer /> : <Send />}
        {pending
          ? isPrint
            ? "正在生成打印卷…"
            : "正在出题并发送…"
          : isPrint
            ? "生成巩固卷并打开打印预览"
            : "立即发给" + child.name}
      </button>
    </form>
  );
}
export function Parent({ child, state, tasks, send, open, finish }: Args) {
  const { navigate } = useView();
  const guideVersion = useView((v) => v.guideVersion);
  const courses = arrange(state, child);
  const math = courses.find((c) => c.subject === "数学");
  const chinese = courses.find(
    (c) => c.subject === "语文" && c.terms.length >= 3,
  );
  const practice = firstLesson(courses.filter((c) => c.subject === "语文"));
  const recent = tasks.filter((t) => t.day === state.today);
  const unfinishedEarlier = tasks.filter(
    (t) => t.day !== state.today && !completed(t),
  );
  const activeReceipts = [...recent, ...unfinishedEarlier];
  const pendingPapers = (state.papers ?? []).filter(
    (p) => p.child === child.id && p.pending > 0,
  );
  const pendingQuestionCount = pendingPapers.reduce((n, p) => n + p.pending, 0);
  const records = tasks
    .flatMap((t) => t.progress.map((p, i) => ({ ...p, item: t.items[i] })))
    .filter((r) => Date.now() - r.at < 7 * 86400000);
  const wrong = records.find(
    (r) =>
      !r.correct && !r.correction && courses.some((u) => u.id === r.item.unit),
  );
  const missed = courses.find((u) => u.id === wrong?.item.unit);
  const choices = (
    [
      { kind: "oral", course: math, min: 3, icon: Calculator, color: "blue" },
      {
        kind: chinese ? "dictation" : "sync",
        course: chinese || practice,
        min: 4,
        icon: Headphones,
        color: "purple",
      },
      {
        kind: missed ? "mistake" : "challenge",
        course: missed || practice,
        min: 5,
        icon: BookOpenCheck,
        color: "sage",
      },
      {
        kind: "interactive_drill",
        course: math,
        min: 5,
        icon: Puzzle,
        color: "teal",
      },
    ] as const
  ).filter((item) => item.course || item.kind === "interactive_drill");
  const hasActiveScreenTasks = tasks.some(
    (t) =>
      t.kind !== "print" &&
      t.kind !== "paper" &&
      (t.day === state.today || !completed(t)),
  );
  const [picked, setPicked] = useState<string[]>(() =>
    courses.length > 0 && !hasActiveScreenTasks
      ? choices.slice(0, 1).map((c) => c.kind)
      : [],
  );
  const [plugin, setPlugin] = useState<DrillType>("math.calc_choice");
  const [mode, setMode] = useState<GameMode | "">("");
  const selected = choices.filter((c) => picked.includes(c.kind));
  const total = selected.reduce((n, c) => n + c.min, 0);
  const [sending, setSending] = useState(false);
  const [key, setKey] = useState(uuid);
  const [message, setMessage] = useState("");
  const sentTodayKinds = new Set(recent.map((t) => t.kind));
  const hasPlannedBefore = tasks.some((t) => t.kind !== "paper");
  const isFirstPlan =
    (!hasPlannedBefore && !state.correctCount) || guideVersion > 0;
  const bankHint = emptyBankHint(child);
  const missingSomeAi =
    !state.ai || !state.features.vision || !state.features.essay;

  async function dispatch() {
    setSending(true);
    setMessage("");
    try {
      const items = selected.map((c) =>
        c.kind === "interactive_drill"
          ? {
              kind: c.kind,
              pluginType: plugin,
              gameMode: mode || undefined,
              unit:
                plugin === "math.calc_choice"
                  ? (math?.id ?? plugin)
                  : (chinese?.id ?? practice?.id ?? plugin),
              count: 4,
              mode: "bank" as const,
            }
          : {
              kind: c.kind,
              unit: c.course?.id ?? "math.calc_choice",
              count: 3,
              mode: "bank" as const,
              original: c.kind === "mistake" ? wrong?.item.stem : undefined,
            },
      );
      await send("plan", { child: child.id, key, items });
      setPicked([]);
      setKey(uuid());
      finish("已发送给" + child.name + "。");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="parent-workbench home">
      <section
        className={
          "sheet stack todo-card " +
          (pendingPapers.length ? "has-pending" : "todo-calm")
        }
        aria-label="今日待办"
      >
        {pendingPapers.length ? (
          <>
            <div className="line">
              <h2>
                <CircleAlert />
                今日待办
              </h2>
              <div className="row">
                <span className="pill amber">
                  {pendingQuestionCount} 题待核对
                </span>
                <button className="pill" onClick={() => open("edit")}>
                  <ShieldCheck size={16} />
                  护眼 {child.minutes} 分钟
                </button>
              </div>
            </div>
            <div className="stack" style={{ gap: "10px" }}>
              {pendingPapers.map((p) => (
                <button
                  key={p.id}
                  className="todo-item"
                  onClick={() => open("photo:" + p.id)}
                >
                  <span>
                    <b>作业原卷 · 共 {p.total} 题</b>
                    <small>
                      {new Date(p.created).toLocaleDateString("zh-CN")} ·{" "}
                      {p.pending} 题待家长核对确认
                    </small>
                  </span>
                  <span className="todo-action">
                    去核对
                    <ChevronRight size={16} />
                  </span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <div className="todo-calm-row">
            <div className="todo-calm-main">
              <h2>
                <ClipboardCheck />
                今日待办
              </h2>
              <span className="muted">
                {!courses.length
                  ? `${gradeName(child)}内置题库暂未收录，建议先调整册次`
                  : wrong && missed
                    ? "暂无待核对原卷 · 有近期错题可安排同类追练"
                    : "暂无待核对作业原卷"}
              </span>
            </div>
            <div className="row">
              <button className="link" onClick={() => open("photo")}>
                <Camera size={17} />
                拍照批改
              </button>
              <button className="pill" onClick={() => open("edit")}>
                <ShieldCheck size={16} />
                护眼 {child.minutes} 分钟
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="sheet stack checklist checklist-card">
        <div className="line">
          <h2>
            <ClipboardCheck />
            今日伴学清单
          </h2>
          <span
            className={
              "pill " + (total > child.minutes ? "over-limit" : "amber")
            }
          >
            预计 {total} 分钟
          </span>
        </div>
        {isFirstPlan && (
          <Guide child={child.id} step="plan">
            第一次可以先选一项，约 3 分钟。
          </Guide>
        )}
        {!courses.length && (
          <div className="empty-bank stack" role="status">
            <div>
              <strong>{gradeName(child)}暂无内置课本题库</strong>
              <p>{bankHint}</p>
            </div>
            <div className="row">
              <button
                type="button"
                className="primary"
                onClick={() => open("edit")}
              >
                <Pencil size={17} />
                核对年级和册次
              </button>
              <button
                type="button"
                className="soft"
                onClick={() => open("photo")}
              >
                <Camera size={17} />
                拍现有作业批改
              </button>
            </div>
          </div>
        )}
        {hasActiveScreenTasks && !picked.length && (
          <p className="muted">
            {unfinishedEarlier.length
              ? `还有 ${unfinishedEarlier.length} 项往日练习可以继续。`
              : `今天已安排 ${recent.length} 项任务。可勾选更多练习。`}
          </p>
        )}
        <div>
          {choices.map((c) => (
            <label
              className={"pick " + (picked.includes(c.kind) ? "picked" : "")}
              key={c.kind}
            >
              <input
                type="checkbox"
                checked={picked.includes(c.kind)}
                disabled={sending}
                onChange={() => {
                  setPicked((prev) =>
                    prev.includes(c.kind)
                      ? prev.filter((k) => k !== c.kind)
                      : [...prev, c.kind],
                  );
                  setKey(uuid());
                }}
              />
              <span className={"mini " + c.color}>
                <c.icon />
              </span>
              <span>
                <span className="pick-title">
                  {labels[c.kind]}
                  {sentTodayKinds.has(c.kind) && (
                    <span className="task-badge sent">今日已发</span>
                  )}
                </span>
                <small>
                  {c.kind === "interactive_drill"
                    ? drillNames[plugin]
                    : c.course?.title}
                </small>
              </span>
              <small>{c.min} 分</small>
            </label>
          ))}
        </div>
        {picked.includes("interactive_drill") && (
          <fieldset
            className="game-picker"
            disabled={sending}
            onChange={() => setKey(uuid())}
          >
            <label>
              闯关题型
              <select
                value={plugin}
                onChange={(e) => setPlugin(drillType.parse(e.target.value))}
              >
                {drillType.options.map((type) => (
                  <option key={type} value={type}>
                    {drillNames[type]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              推荐玩法
              <select
                value={mode}
                onChange={(e) =>
                  setMode(e.target.value ? gameMode.parse(e.target.value) : "")
                }
              >
                <option value="">按兴趣推荐</option>
                {gameMode.options.map((m) => (
                  <option key={m} value={m}>
                    {gameNames[m]}
                  </option>
                ))}
              </select>
            </label>
          </fieldset>
        )}
        {total > child.minutes && (
          <div className="limit-message" role="alert">
            已超过 {child.minutes} 分钟护眼时长，建议减少一项或改打 A4
            纸质巩固卷。
            <button
              type="button"
              className="link"
              onClick={() => open("print")}
            >
              <Printer size={17} />
              生成 A4 打印巩固卷
            </button>
          </div>
        )}
        <div className="checklist-actions">
          <button type="button" className="link" onClick={() => open("sync")}>
            <SlidersHorizontal />
            自选课次并发送
          </button>
          <button type="button" className="link" onClick={() => open("print")}>
            <Printer />
            生成 A4 打印巩固卷
          </button>
        </div>
        {message && <p role="alert">{message}</p>}
        <button
          disabled={!selected.length || sending}
          className="primary honey"
          onClick={dispatch}
        >
          <Send />
          {sending
            ? "正在下发…"
            : selected.length
              ? `下发 ${selected.length} 项给${child.name}`
              : `勾选后下发给${child.name}`}
        </button>
      </section>

      <section className="sheet stack receipts-card">
        <div className="line">
          <h2>
            <Clock3 />
            今日回执
          </h2>
          <span className="muted">
            {recent.filter(completed).length} / {recent.length}
          </span>
        </div>
        {!activeReceipts.length && (
          <p className="muted">今天还没有下发任务。</p>
        )}
        {activeReceipts.map((t) => {
          const isPrint = t.kind === "print";
          const pendingWrong = t.progress.filter(needsCorrection).length;
          return (
            <button
              key={t.id}
              className="list-row"
              onClick={() => open("receipt:" + t.id)}
            >
              <span>
                {t.title}
                <small>
                  {t.day !== state.today && `${t.day} 未完成 · `}
                  {isPrint ? "纸质巩固卷" : labels[t.kind]}
                  {t.started && " · 已开始"}
                  {pendingWrong > 0 && ` · ${pendingWrong} 题待订正`}
                </small>
              </span>
              <b>
                {isPrint
                  ? t.paperStatus === "graded" || completed(t)
                    ? "已批改"
                    : t.paperStatus === "partial"
                      ? "部分核对"
                      : t.paperStatus === "printed"
                        ? "已生码 · 待回传"
                        : "待打印"
                  : completed(t)
                    ? "已完成"
                    : (t.solvedCount ?? t.progress.length) +
                      " / " +
                      t.items.length}
              </b>
              <ChevronRight />
            </button>
          );
        })}
      </section>

      <section className="sheet stack toolbox-card">
        <div className="line">
          <h2>
            <Wrench />
            常用工具
          </h2>
        </div>
        <div className="tool-grid">
          {tools.map((t) => (
            <button key={t.id} onClick={() => open(t.id)}>
              <span className={"tile " + t.color}>
                <t.icon />
              </span>
              <span>
                {t.label}
                <small>{t.caption}</small>
              </span>
            </button>
          ))}
        </div>
        {missingSomeAi && (
          <p className="ai-note" role="status">
            部分 AI
            服务未配置：原始题库、打印巩固卷与试卷擦除可直接使用，整页批改和作文也支持手动录入核对。
            <button
              type="button"
              className="link"
              onClick={() => navigate("ops")}
            >
              查看 AI 配置
            </button>
          </p>
        )}
      </section>

      <section className="sheet stack insights-card">
        <div className="line">
          <h2>
            <ChartNoAxesCombined />
            近期学情
          </h2>
          <button className="link" onClick={() => navigate("growth")}>
            近七天详情
            <ChevronRight />
          </button>
        </div>
        <div className="metrics">
          {[
            [records.length, "已作答"],
            [records.filter((a) => a.correct).length, "答对"],
            [
              records.filter((a) => !a.correct && !a.correction).length,
              "待订正",
            ],
          ].map(([n, label]) => (
            <div key={label}>
              <strong>{n}</strong>
              <small>{label}</small>
            </div>
          ))}
        </div>
        <p className="brief">
          {wrong
            ? "最近错题：" + wrong.item.stem
            : records.length
              ? "最近七天的练习已完成，暂无待订正的题目。"
              : "完成第一组练习后，这里会显示孩子的作答情况。"}
        </p>
        {wrong && missed && (
          <button
            className="soft"
            onClick={() => open("retry:" + wrong.item.unit)}
          >
            安排同类练习
          </button>
        )}
      </section>
    </div>
  );
}
