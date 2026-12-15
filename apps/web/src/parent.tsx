import { useState } from "react";
import { grades, gradeNames, gradeTrack } from "@zhiya/shared";
import type { Body } from "./api";
import {
  Camera,
  Check,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Eraser,
  Headphones,
  FilePenLine,
  Printer,
  Send,
  SlidersHorizontal,
  Calculator,
  BookOpenCheck,
  ChartNoAxesCombined,
  Plus,
  Eye,
  Sparkles,
} from "lucide-react";
import {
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
  { label: "整页批改", icon: Camera, color: "red", id: "photo" },
  { label: "试卷擦除", icon: Eraser, color: "blue", id: "erase" },
  { label: "作文精批", icon: FilePenLine, color: "purple", id: "essay" },
  { label: "打巩固卷", icon: Printer, color: "teal", id: "print" },
];
export function Settings({
  profile,
  save,
}: {
  profile?: Profile;
  save: (p: Body<"profile">) => void;
}) {
  const [name, setName] = useState(profile?.name || "");
  const [grade, setGrade] = useState(profile?.grade || 2);
  const [term, setTerm] = useState<"上" | "下">(profile?.term || "上");
  const [minutes, setMinutes] = useState<10 | 15 | 20>(profile?.minutes || 15);
  const [interests, setInterests] = useState(profile?.interests || "");
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        save({ id: profile?.id, name, grade, term, minutes, interests });
      }}
    >
      <h2>{profile ? "孩子画像" : "添加孩子"}</h2>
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
      <label>
        兴趣和讲解偏好
        <input
          value={interests}
          placeholder="例如：喜欢画图、搭积木"
          maxLength={60}
          onChange={(e) => setInterests(e.target.value)}
        />
      </label>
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
      <button className="primary" disabled={!name.trim()}>
        <Check />
        保存档案
      </button>
    </form>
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
  kind,
  initial,
  original,
  source,
}: {
  child: Profile;
  state: State;
  send: Action;
  finish: (s: string) => void;
  kind: Body<"plan">["items"][number]["kind"];
  initial?: Course;
  original?: string;
  source?: { task: string; index: number; first: Task["progress"][number] };
}) {
  const list = arrange(state, child);
  const [subject, setSubject] = useState(initial?.subject || "数学");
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
  const [key, setKey] = useState(crypto.randomUUID());
  const current = list.filter((c) => c.subject === subject);
  const topic = current.find((c) => c.id === id) || current[0];
  const [problem, setProblem] = useState("");
  return (
    <form
      className="stack"
      onChange={() => setKey(crypto.randomUUID())}
      onSubmit={async (e) => {
        e.preventDefault();
        setPending(true);
        setProblem("");
        try {
          await send("plan", {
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
          finish(
            scene === "print"
              ? "试卷已生成，点开任务即可打印。"
              : "已加入今日清单。",
          );
        } catch (e) {
          setProblem((e as Error).message);
        } finally {
          setPending(false);
        }
      }}
    >
      <h2>
        {source
          ? "核对错因与追练"
          : scene === "print"
            ? "打巩固卷"
            : "安排练习"}
      </h2>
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
      <label>
        课文或知识点
        <select
          disabled={!!source}
          value={topic?.id}
          onChange={(e) => setId(e.target.value)}
        >
          {current.map((c) => (
            <option key={c.id} value={c.id}>
              {c.section} · {c.title}
            </option>
          ))}
        </select>
      </label>
      <label>
        练习场景
        <select
          disabled={!!source}
          value={scene}
          onChange={(e) => setScene(e.target.value as typeof scene)}
        >
          {["sync", "mistake", "transfer", "weak", "unit", "print"].map((k) => (
            <option key={k} value={k}>
              {labels[k]}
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
              {state.ai && (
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
                        setKey(crypto.randomUUID());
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
              value={cause}
              onChange={(e) => setCause(e.target.value)}
            />
          </label>
        </>
      )}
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
              setKey(crypto.randomUUID());
            }}
          >
            {m === "ai" ? "AI 出题" : "原始题库"}
          </button>
        ))}
      </div>
      {problem && <p role="alert">{problem}</p>}
      <button className="primary" disabled={pending || analyzing || !topic}>
        <Send />
        {pending ? "正在出题和核对…" : "加入" + child.name + "的清单"}
      </button>
    </form>
  );
}
export function Parent({ child, state, tasks, send, open, finish }: Args) {
  const { navigate } = useView();
  const courses = arrange(state, child);
  const math =
    courses.find((c) => c.id === "cnm_p039") ||
    courses.find((c) => c.subject === "数学")!;
  const chinese = courses.find(
    (c) => c.subject === "语文" && c.terms.length >= 3,
  );
  const practice = courses.find((c) => c.subject === "语文");
  const recent = tasks.filter((t) => t.day === state.today);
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
    ] as const
  ).filter((item) => item.course);
  const [picked, setPicked] = useState<string[]>(
    choices.slice(0, 2).map((c) => c.kind),
  );
  const selected = choices.filter((c) => picked.includes(c.kind));
  const total = selected.reduce((n, c) => n + c.min, 0);
  const [sending, setSending] = useState(false);
  const [key, setKey] = useState(crypto.randomUUID());
  const [message, setMessage] = useState("");
  async function dispatch() {
    setSending(true);
    setMessage("");
    try {
      const items = selected.map((c) => ({
        kind: c.kind,
        unit: c.course!.id,
        count: 3,
        mode: "bank" as const,
        original: c.kind === "mistake" ? wrong?.item.stem : undefined,
      }));
      await send("plan", { child: child.id, key, items });
      setPicked([]);
      setKey(crypto.randomUUID());
      finish("已发送给" + child.name + "。");
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setSending(false);
    }
  }
  return (
    <div className="stack home">
      <div className="line">
        <h1>{child.name}的今天</h1>
        <button className="pill" onClick={() => open("edit")}>
          <Eye />
          护眼 {child.minutes} 分钟
        </button>
      </div>
      <div className="toolset">
        {tools.map((t) => (
          <button key={t.id} onClick={() => open(t.id)}>
            <span className={"tile " + t.color}>
              <t.icon />
            </span>
            {t.label}
          </button>
        ))}
      </div>
      <div className="columns">
        <div className="stack">
          <div className="sheet stack">
            <div className="line">
              <h2>
                <ClipboardCheck />
                今晚伴学清单
              </h2>
              <span className={total > child.minutes ? "warn" : "muted"}>
                预计 {total} 分钟
              </span>
            </div>
            <div>
              {choices.map((c) => (
                <label className="pick" key={c.kind}>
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
                      setKey(crypto.randomUUID());
                    }}
                  />
                  <span className={"mini " + c.color}>
                    <c.icon />
                  </span>
                  <span>
                    {labels[c.kind]}
                    <small>{c.course!.title}</small>
                  </span>
                  <small>{c.min} 分</small>
                </label>
              ))}
            </div>
            {total > child.minutes && (
              <p className="tip">建议减少一项，或改为纸笔练习。</p>
            )}
            <button className="link" onClick={() => open("sync")}>
              <SlidersHorizontal />
              自选课次与练习方式
            </button>
            {message && <p role="alert">{message}</p>}
            <button
              disabled={!selected.length || sending}
              className="primary"
              onClick={dispatch}
            >
              <Send />
              {sending ? "正在下发…" : "下发给" + child.name}
            </button>
          </div>
        </div>
        <div className="stack">
          <section className="sheet stack">
            <div className="line">
              <h2>
                <ChartNoAxesCombined />
                近七天学情
              </h2>
              <button className="link" onClick={() => navigate("growth")}>
                详情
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
            <p className="muted">
              {wrong
                ? "最近错题：" + wrong.item.stem
                : records.length
                  ? "最近七天完成的题目都答对了。"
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
          <section className="sheet stack">
            <div className="line">
              <h2>
                <Clock3 />
                今日回执
              </h2>
              <span className="muted">
                {recent.filter(completed).length} / {recent.length}
              </span>
            </div>
            {!recent.length && <p className="muted">今天还没有下发任务。</p>}
            {recent.map((t) => (
              <button
                key={t.id}
                className="list-row"
                onClick={() => open("receipt:" + t.id)}
              >
                <span>
                  {t.title}
                  <small>{labels[t.kind]}</small>
                </span>
                <b>
                  {completed(t)
                    ? "已完成"
                    : t.progress.length + " / " + t.items.length}
                </b>
                <ChevronRight />
              </button>
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}
