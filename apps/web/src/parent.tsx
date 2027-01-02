import { Evidence } from "./knowledge";
import { Guide } from "./guide";
import { useEffect, useState } from "react";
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
  ChevronDown,
  ChevronRight,
  ChevronUp,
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
import {
  asWorkbenchPaper,
  asWorkbenchTask,
  defaultChineseCourse,
  defaultMathCourse,
  estimatedTaskMinutes,
  isCalcMathCourse,
  isFreeDrill,
  isLinkedPaperSubtask,
  loadBookProgress,
  saveBookProgress,
  type BookProgress,
} from "./workbench-helpers";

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
  const savedProgress = loadBookProgress(child);
  const defaultSubject =
    initial?.subject ||
    (list.some((c) => c.subject === "数学")
      ? "数学"
      : (list[0]?.subject ?? "数学"));
  const initialUnitId =
    initial?.id ||
    (defaultSubject === "数学"
      ? savedProgress.mathUnitId
      : savedProgress.chineseUnitId) ||
    "";
  const [subject, setSubject] = useState(defaultSubject);
  const [id, setId] = useState(initialUnitId);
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
  const topic =
    current.find((c) => c.id === id) ||
    (subject === "数学"
      ? defaultMathCourse(current)
      : defaultChineseCourse(current)) ||
    firstLesson(current);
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
                  const nextSubject = e.target.value;
                  setSubject(nextSubject);
                  const latest = loadBookProgress(child);
                  setId(
                    (nextSubject === "数学"
                      ? latest.mathUnitId
                      : latest.chineseUnitId) || "",
                  );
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
  const mathCourses = courses.filter((c) => c.subject === "数学");
  const chineseCourses = courses.filter((c) => c.subject === "语文");

  const bookKey = `${child.id}:${child.grade}:${child.term}`;
  const [bookProgress, setBookProgress] = useState<BookProgress>(() =>
    loadBookProgress(child),
  );
  useEffect(() => {
    setBookProgress(loadBookProgress(child));
  }, [bookKey]);

  function updateBookProgress(patch: Partial<BookProgress>) {
    setBookProgress((prev) => {
      const next = { ...prev, ...patch };
      saveBookProgress(child, next);
      return next;
    });
    setKey(uuid());
  }

  const currentMath =
    mathCourses.find((c) => c.id === bookProgress.mathUnitId) ??
    defaultMathCourse(mathCourses);
  const currentChinese =
    chineseCourses.find((c) => c.id === bookProgress.chineseUnitId) ??
    defaultChineseCourse(chineseCourses);
  const mathIsCalc = isCalcMathCourse(currentMath);
  const chineseCanDictate = Boolean(
    currentChinese && currentChinese.terms.length >= 3,
  );

  // 过滤关联原卷的 kind='paper' && paperId 回传子任务，避免与原卷/巩固卷重复计数
  const visibleTasks = tasks.filter((t) => !isLinkedPaperSubtask(t));
  const recent = visibleTasks.filter((t) => t.day === state.today);
  const assignedToday = recent.filter(
    (t) => !isFreeDrill(t) && t.kind !== "paper",
  );
  const freeDrillsToday = recent.filter((t) => isFreeDrill(t));
  const unfinishedEarlier = visibleTasks.filter(
    (t) =>
      t.day !== state.today &&
      !isFreeDrill(t) &&
      t.kind !== "paper" &&
      !completed(t),
  );
  const activeReceipts = [...recent, ...unfinishedEarlier];
  const hasExistingTasks =
    assignedToday.length > 0 || unfinishedEarlier.length > 0;

  // 原卷与待核对进度（含 t.paperId / t.paperResolved 对接）
  const childPapers = (state.papers ?? [])
    .filter((p) => p.child === child.id)
    .map(asWorkbenchPaper);
  const pendingPapers = childPapers.filter((p) => p.pending > 0);
  const pendingQuestionCount = pendingPapers.reduce((n, p) => n + p.pending, 0);
  const paperById = new Map(childPapers.map((p) => [p.id, p]));
  const paperByTaskId = new Map(
    childPapers.filter((p) => p.taskId).map((p) => [p.taskId!, p]),
  );
  const printTaskById = new Map(
    visibleTasks
      .filter((t) => t.kind === "print")
      .map((t) => [t.id, t]),
  );
  const printTaskByPaperId = new Map(
    visibleTasks
      .filter((t) => t.kind === "print" && asWorkbenchTask(t).paperId)
      .map((t) => [asWorkbenchTask(t).paperId!, t]),
  );

  // 近七天作答记录（包含自由闯关与纸笔批改），用于学情和错题追练（含已订正错题）
  const records = tasks
    .flatMap((t) =>
      t.progress.map((p, i) => ({
        ...p,
        taskId: t.id,
        index: i,
        item: t.items[i],
      })),
    )
    .filter((r) => r.item && Date.now() - r.at < 7 * 86400000)
    .sort((a, b) => b.at - a.at);

  const pendingWrong = records.find(
    (r) =>
      !r.correct &&
      !r.correction &&
      courses.some((u) => u.id === r.item.unit),
  );
  const correctedWrong = records.find(
    (r) =>
      !r.correct &&
      Boolean(r.correction) &&
      courses.some((u) => u.id === r.item.unit),
  );
  const retryWrong = pendingWrong ?? correctedWrong;
  const retryCourse = courses.find((u) => u.id === retryWrong?.item.unit);

  type ChoiceItem = {
    id: "math" | "chinese" | "mistake" | "interactive_drill";
    kind: "oral" | "sync" | "dictation" | "mistake" | "challenge" | "interactive_drill";
    label: string;
    caption: string;
    course?: Course;
    min: number;
    icon: typeof Calculator;
    color: "blue" | "purple" | "sage" | "teal";
    original?: string;
  };

  const choices: ChoiceItem[] = [];
  if (currentMath) {
    choices.push({
      id: "math",
      kind: mathIsCalc ? "oral" : "sync",
      label: mathIsCalc ? labels.oral : "数学同步练习",
      caption: mathIsCalc
        ? currentMath.title
        : `${currentMath.title} · 非计算课，按同步练习发送`,
      course: currentMath,
      min: 3,
      icon: Calculator,
      color: "blue",
    });
  }
  if (currentChinese) {
    choices.push({
      id: "chinese",
      kind: chineseCanDictate ? "dictation" : "sync",
      label: chineseCanDictate ? labels.dictation : "语文同步练习",
      caption: currentChinese.title,
      course: currentChinese,
      min: 4,
      icon: Headphones,
      color: "purple",
    });
  }
  if (retryWrong && retryCourse) {
    choices.push({
      id: "mistake",
      kind: "mistake",
      label: pendingWrong ? labels.mistake : "已订正追练",
      caption: `${retryCourse.title} · ${pendingWrong ? "待订正错题巩固" : "已订正错题巩固"}`,
      course: retryCourse,
      min: 5,
      icon: BookOpenCheck,
      color: "sage",
      original: retryWrong.item.stem,
    });
  } else if (currentChinese) {
    choices.push({
      id: "mistake",
      kind: "challenge",
      label: labels.challenge,
      caption: currentChinese.title,
      course: currentChinese,
      min: 5,
      icon: BookOpenCheck,
      color: "sage",
    });
  }
  choices.push({
    id: "interactive_drill",
    kind: "interactive_drill",
    label: labels.interactive_drill,
    caption: "",
    course: currentMath,
    min: 5,
    icon: Puzzle,
    color: "teal",
  });

  // 已发屏幕时长 vs 新增预估时长（不含纸质卷、自由闯关、学生自选）
  const sentMinutes = assignedToday
    .filter((t) => t.kind !== "print" && !t.self)
    .reduce((sum, t) => sum + estimatedTaskMinutes(t), 0);
  const hasPrintToday = assignedToday.some((t) => t.kind === "print");

  const [dispatchOpen, setDispatchOpen] = useState(
    () => !hasExistingTasks || courses.length === 0 || guideVersion > 0,
  );
  useEffect(() => {
    if (guideVersion > 0) setDispatchOpen(true);
  }, [guideVersion]);

  const [picked, setPicked] = useState<string[]>(() =>
    courses.length > 0 && !hasExistingTasks
      ? choices.slice(0, 1).map((c) => c.id)
      : [],
  );
  const [plugin, setPlugin] = useState<DrillType>("math.calc_choice");
  const [mode, setMode] = useState<GameMode | "">("");
  const selected = choices.filter((c) => picked.includes(c.id));
  const addedMinutes = selected.reduce((n, c) => n + c.min, 0);
  const projectedMinutes = sentMinutes + addedMinutes;
  const overLimit = addedMinutes > 0 && projectedMinutes > child.minutes;

  const [sending, setSending] = useState(false);
  const [key, setKey] = useState(uuid);
  const [message, setMessage] = useState("");

  function isSentToday(c: ChoiceItem): boolean {
    if (c.kind === "interactive_drill") {
      return assignedToday.some(
        (t) => t.kind === "interactive_drill" && !isFreeDrill(t),
      );
    }
    if (c.kind === "sync") {
      return assignedToday.some(
        (t) =>
          t.kind === "sync" &&
          (!c.course || t.items[0]?.unit === c.course.id),
      );
    }
    return assignedToday.some((t) => t.kind === c.kind);
  }

  const hasPlannedBefore = visibleTasks.some(
    (t) => t.kind !== "paper" && !isFreeDrill(t),
  );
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
                  ? (currentMath?.id ?? plugin)
                  : (currentChinese?.id ?? plugin),
              count: 4,
              mode: "bank" as const,
            }
          : {
              kind: c.kind,
              unit: c.course?.id ?? "math.calc_choice",
              count: 3,
              mode: "bank" as const,
              original: c.kind === "mistake" ? c.original : undefined,
            },
      );
      await send("plan", { child: child.id, key, items });
      setPicked([]);
      setDispatchOpen(false);
      setKey(uuid());
      finish("已发送给" + child.name + "。");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setSending(false);
    }
  }

  const doneAssignedToday = assignedToday.filter(completed).length;

  const dispatchCard = (
    <section
      className={
        "sheet stack checklist checklist-card" +
        (!dispatchOpen ? " is-collapsed" : "")
      }
      aria-label="今日派单"
    >
      <div className="dispatch-header">
        <div className="dispatch-title-group">
          <h2>
            <ClipboardCheck />
            {hasExistingTasks ? "今日派单" : "今日伴学清单"}
          </h2>
          <div className="duration-pills">
            {sentMinutes > 0 && (
              <span className="pill">已发 {sentMinutes} 分</span>
            )}
            {hasPrintToday && (
              <span className="task-badge paper">含纸卷</span>
            )}
            {dispatchOpen ? (
              <span
                className={"pill " + (overLimit ? "over-limit" : "amber")}
              >
                {sentMinutes > 0
                  ? `新增 +${addedMinutes} 分`
                  : `预估 ${addedMinutes} 分`}
              </span>
            ) : (
              <span className="muted dispatch-limit-hint">
                护眼 {child.minutes} 分
              </span>
            )}
          </div>
        </div>
        <button
          type="button"
          className={dispatchOpen ? "soft compact-btn" : "primary honey compact-btn"}
          aria-expanded={dispatchOpen}
          onClick={() => setDispatchOpen((v) => !v)}
        >
          {dispatchOpen ? (
            <>
              <ChevronUp size={17} />
              收起
            </>
          ) : (
            <>
              <ChevronDown size={17} />
              {hasExistingTasks ? "展开派单" : "安排练习"}
            </>
          )}
        </button>
      </div>

      {dispatchOpen && (
        <>
          {isFirstPlan && (
            <Guide child={child.id} step="plan">
              第一次可以先选一项，约 3 分钟。
            </Guide>
          )}
          {!courses.length ? (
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
          ) : (
            <div className="progress-selector" aria-label="当前教材进度">
              {mathCourses.length > 0 && (
                <label>
                  <span>数学当前进度</span>
                  <select
                    value={currentMath?.id ?? ""}
                    disabled={sending}
                    onChange={(e) =>
                      updateBookProgress({ mathUnitId: e.target.value })
                    }
                  >
                    {mathCourses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {lessonLabel(c)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {chineseCourses.length > 0 && (
                <label>
                  <span>语文当前进度</span>
                  <select
                    value={currentChinese?.id ?? ""}
                    disabled={sending}
                    onChange={(e) =>
                      updateBookProgress({ chineseUnitId: e.target.value })
                    }
                  >
                    {chineseCourses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {lessonLabel(c)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          )}

          <div>
            {choices.map((c) => (
              <label
                className={"pick " + (picked.includes(c.id) ? "picked" : "")}
                key={c.id}
              >
                <input
                  type="checkbox"
                  checked={picked.includes(c.id)}
                  disabled={sending}
                  onChange={() => {
                    setPicked((prev) =>
                      prev.includes(c.id)
                        ? prev.filter((k) => k !== c.id)
                        : [...prev, c.id],
                    );
                    setKey(uuid());
                  }}
                />
                <span className={"mini " + c.color}>
                  <c.icon />
                </span>
                <span>
                  <span className="pick-title">
                    {c.label}
                    {isSentToday(c) && (
                      <span className="task-badge sent">今日已发</span>
                    )}
                  </span>
                  <small>
                    {c.kind === "interactive_drill"
                      ? drillNames[plugin]
                      : c.caption}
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

          {overLimit && (
            <div className="limit-message" role="alert">
              {sentMinutes > 0
                ? `今日已发 ${sentMinutes} 分钟，加上新增 ${addedMinutes} 分钟共约 ${projectedMinutes} 分钟，超过 ${child.minutes} 分钟护眼时长，建议减少一项或改打 A4 巩固卷。`
                : `新增预估 ${addedMinutes} 分钟，已超过 ${child.minutes} 分钟护眼时长，建议减少一项或改打 A4 纸质巩固卷。`}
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
              自选课次
            </button>
            <button
              type="button"
              className="link"
              onClick={() => open("print")}
            >
              <Printer />
              生成 A4 巩固卷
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
                ? `下发 ${selected.length} 项（新增约 ${addedMinutes} 分）`
                : `勾选后下发给${child.name}`}
          </button>
        </>
      )}
    </section>
  );

  const receiptsCard = (
    <section className="sheet stack receipts-card" aria-label="今日回执">
      <div className="line">
        <h2>
          <Clock3 />
          今日回执
        </h2>
        <span className="muted receipt-counter">
          {assignedToday.length > 0
            ? `派单 ${doneAssignedToday} / ${assignedToday.length}`
            : "暂无派单"}
          {freeDrillsToday.length > 0 && ` · 自由闯关 ${freeDrillsToday.length}`}
        </span>
      </div>
      {!activeReceipts.length && (
        <p className="muted">今天还没有练习记录。</p>
      )}
      {activeReceipts.map((t) => {
        const wt = asWorkbenchTask(t);
        const isPrint = t.kind === "print";
        const free = isFreeDrill(t);
        const pendingWrongCount = t.progress.filter(needsCorrection).length;
        const linkedPaper =
          (wt.paperId ? paperById.get(wt.paperId) : undefined) ??
          (isPrint ? paperByTaskId.get(t.id) : undefined);
        const continuePaperId = wt.paperId ?? linkedPaper?.id;
        const paperResolved =
          wt.paperResolved ??
          linkedPaper?.archived ??
          (linkedPaper
            ? Math.max(0, linkedPaper.total - linkedPaper.pending)
            : undefined);
        const paperTotal = linkedPaper?.total ?? t.items.length;
        const paperCode = linkedPaper?.paperCode ?? linkedPaper?.code;
        const canContinuePaper = Boolean(
          isPrint &&
            continuePaperId &&
            (linkedPaper
              ? linkedPaper.pending > 0
              : t.paperStatus === "partial"),
        );

        const statusText = isPrint
          ? t.paperStatus === "graded" || completed(t)
            ? "已批改"
            : canContinuePaper && paperResolved !== undefined
              ? `已核对 ${paperResolved}/${paperTotal}`
              : t.paperStatus === "partial"
                ? "核对中"
                : t.paperStatus === "printed"
                  ? "已生码 · 待回传"
                  : "待打印"
          : t.written && !t.progress.length
            ? t.written===t.items.length ? "核对听写" : "已写 "+t.written+"/"+t.items.length
          : completed(t)
            ? "已完成"
            : (t.solvedCount ?? t.progress.length) + " / " + t.items.length;

        return (
          <div className="receipt-item" key={t.id}>
            <button
              className="list-row"
              onClick={() => open("receipt:" + t.id)}
            >
              <span>
                <span className="pick-title">
                  {t.title}
                  {free && <span className="task-badge free">自由闯关</span>}
                  {t.day !== state.today && !completed(t) && (
                    <span className="task-badge crossday">{t.day}</span>
                  )}
                </span>
                <small>
                  {free
                    ? "自由闯关 · 仅计入学情与回执"
                    : isPrint
                      ? paperCode
                        ? `纸质巩固卷 · 卷号 ${paperCode}`
                        : "纸质巩固卷"
                      : labels[t.kind]}
                  {t.started && !completed(t) && " · 进行中"}
                  {pendingWrongCount > 0 && ` · ${pendingWrongCount} 题待订正`}
                </small>
              </span>
              <b>{statusText}</b>
              <ChevronRight />
            </button>
            {canContinuePaper && continuePaperId && (
              <button
                type="button"
                className="todo-action receipt-continue"
                onClick={() => open("photo:" + continuePaperId)}
              >
                继续核对
                <ChevronRight size={15} />
              </button>
            )}
          </div>
        );
      })}
    </section>
  );

  return (
    <div
      className={
        "parent-workbench home" + (hasExistingTasks ? " has-tasks" : "")
      }
    >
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
                  {pendingPapers.length} 份卷 · {pendingQuestionCount} 题待核对
                </span>
              </div>
            </div>
            <div className="stack" style={{ gap: "10px" }}>
              {pendingPapers.map((p) => {
                const linkedPrint =
                  printTaskByPaperId.get(p.id) ??
                  (p.taskId ? printTaskById.get(p.taskId) : undefined);
                const resolved =
                  linkedPrint &&
                  asWorkbenchTask(linkedPrint).paperResolved !== undefined
                    ? asWorkbenchTask(linkedPrint).paperResolved!
                    : (p.archived ?? Math.max(0, p.total - p.pending));
                const totalCount = Math.max(p.total, resolved + p.pending);
                const heading = linkedPrint?.title || p.title || "作业原卷";
                const codeText = p.paperCode || p.code;
                return (
                  <button
                    key={p.id}
                    className="todo-item"
                    onClick={() => open("photo:" + p.id)}
                  >
                    <span>
                      <b>
                        {heading}
                        {codeText ? ` · 卷号 ${codeText}` : ""}
                      </b>
                      <small>
                        已核对 {resolved} / {totalCount} 题 · 剩 {p.pending}{" "}
                        题待核对
                        {p.missing && p.missing.length > 0
                          ? `（第 ${p.missing.join("、")} 题可补录或补拍）`
                          : ""}
                        {" · "}
                        {new Date(p.created).toLocaleDateString("zh-CN")}
                      </small>
                    </span>
                    <span className="todo-action">
                      {resolved > 0 ? "继续核对" : "去核对"}
                      <ChevronRight size={16} />
                    </span>
                  </button>
                );
              })}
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
                  : pendingWrong
                    ? "暂无待核对原卷 · 有近期待订正错题可安排追练"
                    : correctedWrong
                      ? "暂无待核对原卷 · 已订正错题也可巩固追练"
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
                护眼 {child.minutes} 分
              </button>
            </div>
          </div>
        )}
      </section>

      <div className="workbench-primary stack">
        {hasExistingTasks ? (
          <>
            {receiptsCard}
            {dispatchCard}
          </>
        ) : (
          dispatchCard
        )}
      </div>

      <div className="workbench-secondary stack">
        {!hasExistingTasks && receiptsCard}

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
            <p className="ai-note compact-note" role="status">
              原始题库、打印巩固卷与试卷擦除可直接使用，整页批改和作文支持手动核对。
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
            {pendingWrong
              ? "待订正错题：" + pendingWrong.item.stem
              : correctedWrong
                ? "已订正错题：" + correctedWrong.item.stem
                : records.length
                  ? "最近七天的练习全部一次答对，暂无需要追练的题目。"
                  : "完成第一组练习后，这里会显示孩子的作答情况。"}
          </p>
          {retryWrong && retryCourse && (
            <button
              className="soft"
              onClick={() =>
                open("follow:" + retryWrong.taskId + ":" + retryWrong.index)
              }
            >
              {pendingWrong ? "核对错因并安排追练" : "已订正 · 安排同类追练"}
            </button>
          )}
        </section>
      </div>
    </div>
  );
}
