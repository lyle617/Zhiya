import { useState, useEffect, useRef } from "react";
import {
  BookOpen,
  Headphones,
  CheckCircle2,
  Lightbulb,
  Volume2,
  Square,
  LoaderCircle,
  ChevronRight,
  ArrowLeft,
  Play,
  Star,
  Calculator,
  Target,
  Puzzle,
} from "lucide-react";
import {
  type Task,
  type State,
  type Profile,
  type Action,
  labels,
  completed,
  gradeName,
  needsCorrection,
} from "./api";

export function Chinese({
  lessons,
  dictation,
  begin,
}: {
  lessons: State["chinese"];
  dictation: boolean;
  begin: (unit: string, type?: string) => void;
}) {
  const options = lessons.filter((u) =>
    dictation ? u.words >= 3 : u.types.length,
  );
  const [id, pick] = useState(options[0]?.id);
  const lesson = options.find((u) => u.id === id);
  const [topic, choose] = useState("");
  const current = lesson?.types.find((t) => t === topic) ?? lesson?.types[0];
  return (
    <div className="stack">
      <h2>
        {dictation ? <Headphones /> : <BookOpen />}
        {dictation ? "生字听写" : "语文专项"}
      </h2>
      {lesson ? (
        <>
          <label>
            本册课文
            <select value={id} onChange={(e) => pick(e.target.value)}>
              {options.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.section} · {u.title}
                </option>
              ))}
            </select>
          </label>
          {!dictation && (
            <div className="row">
              {lesson.types.map((t) => (
                <button
                  key={t}
                  className="soft"
                  aria-pressed={t === current}
                  onClick={() => choose(t)}
                >
                  {t}
                </button>
              ))}
            </div>
          )}
          <button
            className="primary"
            onClick={() => begin(id, dictation ? undefined : current)}
          >
            <Play />
            {dictation ? "开始听写" : "开始专项练习"}
          </button>
        </>
      ) : (
        <p>本册暂无可用内容。</p>
      )}
    </div>
  );
}
function TenFrame({ ones: [left, right] }: { ones: [number, number] }) {
  const [choice, select] = useState("");
  const enough = left + right >= 10;
  return (
    <div className="stack">
      <div className="row">
        {["够", "不够", "摆一摆"].map((label) => (
          <button
            className="soft"
            key={label}
            aria-pressed={choice === label}
            onClick={() => select(label)}
          >
            {label}
          </button>
        ))}
      </div>
      {choice === "摆一摆" ? (
        <div
          className="row"
          role="img"
          aria-label={left + " 个绿点和 " + right + " 个蓝点，每框十格"}
        >
          {[0, 10].map((start) => (
            <div
              key={start}
              className="grid grid-cols-5 gap-1 p-1 border rounded-lg"
            >
              {Array.from({ length: 10 }, (_, i) => (
                <span
                  key={i}
                  className={
                    "size-4 rounded-full " +
                    (start + i < left
                      ? "bg-emerald-700"
                      : start + i < left + right
                        ? "bg-blue-500"
                        : "bg-white")
                  }
                />
              ))}
            </div>
          ))}
        </div>
      ) : (
        choice && (
          <p role="status">
            {(choice === "够") === enough
              ? enough
                ? "对！十位上还要加几？"
                : "对！再看看十位吧。"
              : "用「摆一摆」看看，第一框能填满吗？"}
          </p>
        )
      )}
    </div>
  );
}
export function Study({
  task,
  send,
  exit,
  correctionIndex,
}: {
  task: Task;
  send: Action;
  exit: () => void;
  correctionIndex?: number;
}) {
  const [index, setIndex] = useState(
    correctionIndex ?? Math.min(task.progress.length, task.items.length - 1),
  );
  const item = task.items[index];
  const [retry, setRetry] = useState(correctionIndex !== undefined);
  const first = task.progress[index];
  const correcting = retry && !first?.correction;
  const key = task.id + "-" + index + (correcting ? "-correction" : "");
  const [value, setValue] = useState(() => localStorage.getItem(key) || "");
  const hint = item.guide;
  const [asking, setAsking] = useState(false);
  const [reply, setReply] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [repeat, repeats] = useState(2);
  const [gap, setGap] = useState(3);
  const playback = useRef<AbortController | null>(null);
  const [speaking, setSpeaking] = useState<"read" | "hint" | null>(null);
  const [loading, setLoading] = useState(false);
  function stop() {
    playback.current?.abort();
    playback.current = null;
    setSpeaking(null);
    setLoading(false);
  }
  useEffect(() => stop, [index, first?.at, first?.correction?.at]);
  async function play(kind: "read" | "hint") {
    stop();
    if (speaking === kind) return;
    const controller = new AbortController();
    playback.current = controller;
    const { signal } = controller;
    setSpeaking(kind);
    setLoading(true);
    setError("");
    let left = kind === "read" && item.voice ? repeat : 1;
    let timer: number | undefined;
    let audio: HTMLAudioElement | undefined;
    let url: string | undefined;
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        audio?.pause();
        if (url) URL.revokeObjectURL(url);
        window.speechSynthesis?.cancel();
      },
      { once: true },
    );
    function ended() {
      if (signal.aborted) return;
      if (--left > 0) timer = window.setTimeout(read, gap * 1000);
      else stop();
    }
    function failed() {
      if (signal.aborted) return;
      stop();
      setError("暂时无法朗读，请再试一次。");
    }
    function local() {
      if (signal.aborted) return;
      if (!window.speechSynthesis) return failed();
      const text = kind === "hint" ? hint!.hint : item.voice || item.stem;
      const voice = new SpeechSynthesisUtterance(
        text
          .replaceAll("×", "乘以")
          .replaceAll("÷", "除以")
          .replaceAll("□", "多少"),
      );
      voice.lang = "zh-CN";
      voice.rate = 0.85;
      voice.onend = ended;
      voice.onerror = failed;
      speechSynthesis.speak(voice);
    }
    function read() {
      if (signal.aborted) return;
      if (!audio) return local();
      audio.play().catch(() => {
        audio = undefined;
        local();
      });
    }
    try {
      const response = await fetch("/api/speech", {
        method: "POST",
        signal,
        headers: { "X-Zhiya": "1", "Content-Type": "application/json" },
        body: JSON.stringify({ task: task.id, index, kind }),
      });
      if (
        response.status === 200 &&
        response.headers.get("Content-Type")?.startsWith("audio/")
      ) {
        const blob = await response.blob();
        if (signal.aborted) return;
        url = URL.createObjectURL(blob);
        audio = new Audio(url);
        audio.onended = ended;
      } else if (response.status >= 400 && response.status < 500)
        return failed();
    } catch {
      if (signal.aborted) return;
    }
    if (signal.aborted) return;
    setLoading(false);
    read();
  }
  function fill(next: string) {
    setValue(next);
    localStorage.setItem(key, next);
  }
  async function submit() {
    if (busy || asking || !value.trim()) return;
    stop();
    setBusy(true);
    try {
      const answer = await send(correcting ? "correct" : "answer", {
        task: task.id,
        index,
        value,
      });
      if (correcting && !answer.correct) {
        setError("再想一想，换个答案试试。");
        return;
      }
      localStorage.removeItem(key);
      setReply(correcting ? null : answer);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function next() {
    if (correctionIndex !== undefined || index === task.items.length - 1) {
      exit();
      return;
    }
    setIndex(index + 1);
    setValue("");
    setReply(null);
    setRetry(false);
    setError("");
  }
  const done = correcting ? undefined : first || reply?.reply;
  const shownValue = done?.correction?.value || done?.value || value;
  return (
    <section className="study stack">
      <div className="line">
        <button className="soft" onClick={exit}>
          <ArrowLeft />
          {correctionIndex !== undefined ? "回错题再练" : "回清单"}
        </button>
        <span>
          {index + 1} / {task.items.length}
        </span>
      </div>
      {correctionIndex === undefined && (
        <progress value={index + Number(!!done)} max={task.items.length} />
      )}
      <h2>{task.title}</h2>
      <p className="stem">{item.stem}</p>
      {correcting && (
        <p className="muted">上次填了「{first?.value}」，再试一次吧。</p>
      )}
      <div className="row">
        <button className="soft" onClick={() => play("read")}>
          {speaking === "read" ? (
            loading ? (
              <LoaderCircle className="animate-spin" />
            ) : (
              <Square />
            )
          ) : (
            <Volume2 />
          )}
          {speaking === "read" ? "停止朗读" : item.voice ? "听一听" : "读题"}
        </button>
        {!done &&
          !item.voice &&
          (!hint ||
            hint.level === 1 ||
            (hint.level === 2 && item.canExample)) && (
            <button
              className="soft"
              disabled={busy || asking}
              onClick={async () => {
                setAsking(true);
                try {
                  await send("hint", {
                    task: task.id,
                    index,
                    level: (hint?.level ?? 0) + 1,
                  });
                  setError("");
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setAsking(false);
                }
              }}
            >
              <Lightbulb />
              {asking
                ? "想一想…"
                : !hint
                  ? "给个提示"
                  : hint.level === 1
                    ? "再帮一步"
                    : "换个例子"}
            </button>
          )}
      </div>
      {item.voice && !done && (
        <div className="grid grid-cols-2 gap-3">
          <label>
            每词朗读
            <select
              value={repeat}
              onChange={(e) => {
                stop();
                repeats(+e.target.value);
              }}
            >
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n} 遍
                </option>
              ))}
            </select>
          </label>
          <label>
            朗读间隔
            <select
              value={gap}
              onChange={(e) => {
                stop();
                setGap(+e.target.value);
              }}
            >
              {[2, 3, 5, 8].map((n) => (
                <option key={n} value={n}>
                  {n} 秒
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {hint && !done && (
        <div className="tip line" role="status">
          <p>{hint.hint}</p>
          <button
            className="soft"
            aria-label={speaking === "hint" ? "停止读提示" : "读提示"}
            onClick={() => play("hint")}
          >
            {speaking === "hint" ? (
              loading ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Square />
              )
            ) : (
              <Volume2 />
            )}
          </button>
        </div>
      )}
      {hint?.ones && !done && <TenFrame key={key} ones={hint.ones} />}
      {item.options ? (
        <div className="options">
          {item.options.map((o) => (
            <button
              key={o}
              disabled={!!done}
              aria-pressed={shownValue === o}
              onClick={() => fill(o)}
            >
              {o}
            </button>
          ))}
        </div>
      ) : (
        <input
          aria-label="我的答案"
          placeholder="在这里填答案"
          value={shownValue}
          maxLength={80}
          disabled={!!done}
          onChange={(e) => fill(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) submit();
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {done ? (
        <>
          <p className={done.correct || done.correction ? "success" : "tip"}>
            {done.correction
              ? "订正好了！"
              : done.correct
                ? "答对了！"
                : "再看看这一步。"}
          </p>
          {needsCorrection(done) && (
            <button
              className="soft"
              onClick={() => {
                setValue(localStorage.getItem(key + "-correction") || "");
                setRetry(true);
              }}
            >
              <Target />
              订正这道题
            </button>
          )}
          <details>
            <summary>对照答案</summary>
            {reply?.answer || item.answer}　
            {reply?.explanation || item.explanation}
          </details>
          <button className="primary" onClick={next}>
            {correctionIndex !== undefined
              ? "回到错题再练"
              : index + 1 === task.items.length
                ? "完成练习"
                : "下一题"}
            <ChevronRight />
          </button>
        </>
      ) : (
        <button
          className="primary"
          disabled={!value.trim() || busy || asking}
          onClick={submit}
        >
          {correcting ? "提交订正" : "我答好了"}
          <ChevronRight />
        </button>
      )}
    </section>
  );
}

export function ChildHome({
  child,
  tasks,
  today,
  open,
  elapsed,
  start,
  pending,
  due,
}: {
  child: Profile;
  tasks: Task[];
  today: string;
  open: (id: string) => void;
  elapsed: number;
  start: (s: string) => void;
  pending: number;
  due: number;
}) {
  const visible = tasks.filter((t) => t.day === today || !completed(t));
  const resume = visible.find((t) => t.progress.length && !completed(t));
  const done = visible.filter(completed).length;
  return (
    <div className="child stack">
      <div className="line">
        <div>
          <h1>你好，{child.name}！</h1>
          <p className="muted">
            {gradeName(child)} · 已用 {Math.floor(elapsed / 60)} /{" "}
            {child.minutes} 分钟
          </p>
        </div>
        <span className="pill amber">
          <Star />
          答对{" "}
          {tasks.flatMap((t) => t.progress).filter((a) => a.correct).length} 题
        </span>
      </div>
      <div className="sheet stack">
        <div className="line">
          <h2>今日伴学清单</h2>
          <b>
            {done} / {visible.length}
          </b>
        </div>
        <progress value={done} max={visible.length || 1} />
        {resume && (
          <button className="primary" onClick={() => open(resume.id)}>
            <Play />
            接着上次 · {resume.title}
          </button>
        )}
        {!visible.length && <p>今天还没有任务。先休息一下吧。</p>}
        {visible.map((t) => (
          <button
            className="child-row"
            key={t.id}
            disabled={completed(t)}
            onClick={() => open(t.id)}
          >
            {completed(t) ? (
              <CheckCircle2 />
            ) : t.kind === "dictation" ? (
              <Headphones />
            ) : (
              <BookOpen />
            )}
            <span>
              {t.title}
              <small>
                {labels[t.kind]} · {t.progress.length}/{t.items.length} 题
              </small>
            </span>
            <b>{completed(t) ? "已完成" : "去完成"}</b>
          </button>
        ))}
      </div>
      {due > 0 && (
        <button className="child-row" onClick={() => start("growth")}>
          <Star />
          <span>今天可以复习 {due} 项</span>去看看
          <ChevronRight />
        </button>
      )}
      <div className="grid grid-cols-2 gap-4">
        {(
          [
            [
              "mistake",
              "错题再练",
              pending ? pending + " 道题等你订正" : "看看订正过的题",
              Target,
              "red",
            ],
            ["dictation", "听写小助手", "听一听，写一写", Headphones, "purple"],
            ["oral", "口算热身", "练习本册计算", Calculator, "blue"],
            ["challenge", "语文专项", "拼音、字词和阅读", Puzzle, "sage"],
          ] as const
        ).map(([kind, title, caption, Icon, color]) => (
          <button
            key={kind}
            className={"activity " + color}
            onClick={() => start(kind)}
          >
            <Icon />
            <span>
              {title}
              <small>{caption}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
