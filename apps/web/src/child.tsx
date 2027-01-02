import { Coach } from "./coach";
import { useVoiceInput } from "./voice";
import { spokenAnswer } from "./spoken-answer";
import { Guide } from "./guide";
import { Track, DrillLinks, Scratch } from "./drills";
import { useState, useEffect, useRef } from "react";
import "./workbench.css";
import {
  BookOpen,
  Headphones,
  CheckCircle2,
  Lightbulb,
  Volume2,
  Square,
  LoaderCircle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ArrowLeft,
  Play,
  Printer,
  Mic,
  Star,
  Calculator,
  Clock3,
  Target,
  Puzzle,
  Gamepad2,
} from "lucide-react";
import {
  type Task,
  type State,
  client,
  type Profile,
  type Action,
  labels,
  completed,
  gradeName,
  needsCorrection,
  firstLesson,
  lessonLabel,
  localDay,
  useView,
} from "./api";
import { isFreeDrill, isLinkedPaperSubtask } from "./workbench-helpers";

function formatDuration(seconds: number) {
  if (seconds < 60) return Math.max(1, seconds) + " 秒";
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return s ? `${m} 分 ${s} 秒` : `${m} 分钟`;
}

function mergeAttempt(
  server?: Task["progress"][number],
  local?: Task["progress"][number],
) {
  if (!server) return local;
  if (!local) return server;
  if (server.correction) return server;
  if (local.correction) return { ...server, correction: local.correction };
  return server;
}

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
  const [id, pick] = useState(firstLesson(options)?.id);
  const selectedId = options.some((u) => u.id === id)
    ? id
    : firstLesson(options)?.id;
  const lesson = options.find((u) => u.id === selectedId);
  const [topic, choose] = useState("");
  const current = lesson?.types.find((t) => t === topic) ?? lesson?.types[0];
  return (
    <div className="stack">
      <h2>
        {dictation ? <Headphones /> : <BookOpen />}
        {dictation ? "生字听写（自选）" : "语文专项（自选）"}
      </h2>
      {lesson && selectedId ? (
        <>
          <label>
            本册课文
            <select value={selectedId} onChange={(e) => pick(e.target.value)}>
              {options.map((u) => (
                <option key={u.id} value={u.id}>
                  {lessonLabel(u)}
                  {u.page ? " · 第 " + u.page + " 页" : ""}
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
            onClick={() => {
              begin(selectedId, dictation ? undefined : current);
            }}
          >
            <Play />
            {dictation ? "开始自选听写" : "开始自选专项"}
          </button>
        </>
      ) : (
        <p className="muted">
          当前册次暂无可用的{dictation ? "听写词表" : "语文专项"}
          ，可请家长确认年级册次。
        </p>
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

function CropPreview({ childId, file }: { childId: string; file: string }) {
  const [open, toggle] = useState(false);
  const [src, setSrc] = useState("");
  const [error, fail] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true,
      url = "";
    fail(false);
    client.uploads[":childId"][":file"]
      .$get({ param: { childId, file } })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const blob = await r.blob();
        if (live) {
          url = URL.createObjectURL(blob);
          setSrc(url);
        }
      })
      .catch(() => {
        if (live) fail(true);
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [open, childId, file]);
  return (
    <details
      className="crop-preview"
      onToggle={(e) => {
        toggle(e.currentTarget.open);
        if (!e.currentTarget.open) setSrc("");
      }}
    >
      <summary>查看原卷错题图</summary>
      {open &&
        (error ? (
          <p role="alert">切片暂时无法读取。</p>
        ) : src ? (
          <img alt="原卷错题切片" src={src} />
        ) : (
          <p role="status">正在加载…</p>
        ))}
    </details>
  );
}

export function Study({
  earlyReader,
  task,
  send,
  exit,
  correctionIndex,
  continuous,
  tutor,
  cloudAsr,
  onCorrected,
}: {
  earlyReader: boolean;
  task: Task;
  send: Action;
  exit: () => void;
  correctionIndex?: number;
  continuous: boolean;
  tutor: boolean;
  cloudAsr: boolean;
  onCorrected: () => void;
}) {
  const isPaperOnly = task.kind === "print" && correctionIndex === undefined;
  const selfTask = task.self;
  const [localAttempts, setLocalAttempts] = useState<
    Record<number, Task["progress"][number]>
  >({});
  const [localAnswers, setLocalAnswers] = useState<
    Record<number, { answer?: string; explanation?: string }>
  >({});
  const [localHint, setLocalHint] = useState<{
    key: string;
    guide: NonNullable<Task["items"][number]["guide"]>;
  }>();
  const [index, setIndex] = useState(
    correctionIndex ?? Math.min(task.progress.length, task.items.length - 1),
  );
  const [summary, setSummary] = useState(
    () =>
      !isPaperOnly &&
      correctionIndex === undefined &&
      task.progress.length >= task.items.length,
  );
  const [fromSummary, setFromSummary] = useState(false);
  const [sessionSeconds, setSessionSeconds] = useState(0);

  const attempts = task.items.map((_, i) =>
    mergeAttempt(task.progress[i], localAttempts[i]),
  );
  const answeredCount = attempts.filter(Boolean).length;
  const allAnswered = answeredCount >= task.items.length;
  const unlockedIndex = Math.min(answeredCount, task.items.length - 1);

  const item = task.items[index] ?? task.items[0];
  const [retry, setRetry] = useState(correctionIndex !== undefined);
  const first = attempts[index];
  const correcting = retry && !first?.correction;
  const key = task.id + "-" + index + (correcting ? "-correction" : "");
  const [value, setValue] = useState(() => localStorage.getItem(key) || "");

  useEffect(() => {
    setValue(localStorage.getItem(key) || "");
  }, [key]);

  const hintKey = task.id + ":" + index;
  const serverGuide = item?.guide;
  const cachedGuide = localHint?.key === hintKey ? localHint.guide : undefined;
  const hint =
    cachedGuide && (!serverGuide || cachedGuide.level >= serverGuide.level)
      ? cachedGuide
      : serverGuide;

  const [asking, setAsking] = useState(false);
  const [scratch, setScratch] = useState<{ key: string; image: string }>();
  const [inspectBusy, setInspectBusy] = useState(false);
  const [localQuestion, setLocalQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [repeat, repeats] = useState(2);
  const [gap, setGap] = useState(3);
  const [auto, toggleAuto] = useState(
    () => localStorage.getItem("zhiya-auto") === "yes",
  );
  const playback = useRef<AbortController | null>(null);
  const [speaking, setSpeaking] = useState<"read" | "hint" | null>(null);
  const [loading, setLoading] = useState(false);
  const [spokenKey, setSpokenKey] = useState("");
  const math =
    item?.subject === "数学" ||
    task.kind === "oral" ||
    item?.unit.startsWith("cnm");
  const voice = useVoiceInput({
    cloudAsr,
    hint: math
      ? "小学数学口答，数字、加数、减数、乘法、除法。"
      : "小学语文，学生口答一个词或短句。",
    onResult(text) {
      const answer = spokenAnswer(text, math);
      if (!answer || answer.length > 80) {
        setError("没听清，再说一遍吧。");
        return;
      }
      fill(answer);
      setSpokenKey(key);
    },
  });
  const recording = voice.listening || voice.busy;
  useEffect(() => {
    voice.cancel();
    setSpokenKey("");
    return () => window.speechSynthesis?.cancel();
  }, [key, summary]);

  function stop() {
    playback.current?.abort();
    playback.current = null;
    setSpeaking(null);
    setLoading(false);
  }

  useEffect(() => stop, [index, summary, first?.at, first?.correction?.at]);

  useEffect(() => {
    function onVisibility() {
      if (document.hidden) stop();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  useEffect(() => {
    if (isPaperOnly || summary) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setSessionSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isPaperOnly, summary]);

  function leaveStudy() {
    stop();
    exit();
  }
  async function requestHint() {
    if (!item) return;
    setAsking(true);
    try {
      const guide = await send("hint", {
        task: task.id,
        index,
        level: (hint?.level ?? 0) + 1,
      });
      if (guide && typeof guide === "object" && "hint" in guide) {
        setLocalHint({ key: hintKey, guide });
      }
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAsking(false);
    }
  }

  async function play(kind: "read" | "hint") {
    if (!item) return;
    stop();
    if (speaking === kind) return;
    const controller = new AbortController();
    playback.current = controller;
    const { signal } = controller;
    setSpeaking(kind);
    setLoading(true);
    setError("");
    let left = kind === "read" && item.dictation ? repeat : 1;
    let timer: number | undefined;
    let audio: HTMLAudioElement | undefined;
    let fallbackText: string | undefined;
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
      if (item.dictation && !fallbackText && !item.answer) {
        failed();
        return;
      }
      const text =
        fallbackText ??
        (kind === "hint"
          ? hint!.hint
          : item.dictation
            ? item.answer!
            : item.stem);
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
      const response = await client.speech.$post(
        { json: { task: task.id, index, kind } },
        { init: { signal } },
      );
      if (
        response.status === 200 &&
        response.headers.get("Content-Type")?.startsWith("audio/")
      ) {
        const blob = await response.blob();
        if (signal.aborted) return;
        url = URL.createObjectURL(blob);
        audio = new Audio(url);
        audio.onended = ended;
      } else if (
        response.status === 200 &&
        response.headers.get("Content-Type")?.includes("application/json")
      ) {
        const data = await response.json();
        if (
          data &&
          typeof data === "object" &&
          "fallbackText" in data &&
          typeof data.fallbackText === "string"
        )
          fallbackText = data.fallbackText;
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

  useEffect(() => {
    if (!summary && !isPaperOnly && auto && item?.dictation && !first) {
      const timer = setTimeout(() => void play("read"), 200);
      return () => clearTimeout(timer);
    }
  }, [auto, index, first?.at, summary, isPaperOnly]);

  async function submit(selection = value) {
    if (isPaperOnly || recording || busy || asking || !selection.trim()) return;
    stop();
    setBusy(true);
    try {
      const answer = await send(correcting ? "correct" : "answer", {
        task: task.id,
        index,
        value: selection,
      });
      if ("correct" in answer && !answer.correct) {
        setError("再想一想，换个答案试试。");
        return;
      }
      localStorage.removeItem(key);
      if ("reply" in answer) {
        setLocalAttempts((prev) => ({ ...prev, [index]: answer.reply }));
        if (answer.answer || answer.explanation) {
          setLocalAnswers((prev) => ({
            ...prev,
            [index]: {
              answer: answer.answer,
              explanation: answer.explanation,
            },
          }));
        }
      } else if (correcting) {
        const base =
          first ??
          ({
            value: selection,
            correct: false,
            help: !!hint,
            at: Date.now(),
          } satisfies Task["progress"][number]);
        const updated = {
          ...base,
          correction: { value: selection, at: Date.now() },
        };
        setLocalAttempts((prev) => ({ ...prev, [index]: updated }));
        setRetry(false);
      }
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function goQuestion(target: number, startCorrection = false) {
    stop();
    setSummary(false);
    setIndex(target);
    setRetry(startCorrection);
    setError("");
  }

  function openSummary() {
    stop();
    setRetry(false);
    setFromSummary(false);
    setError("");
    setSummary(true);
  }

  function next() {
    if (correctionIndex !== undefined) {
      leaveStudy();
      return;
    }
    if (fromSummary) {
      const nextPending = task.items.findIndex(
        (_, i) => i !== index && needsCorrection(attempts[i]),
      );
      if (nextPending >= 0) {
        goQuestion(nextPending, true);
      } else {
        openSummary();
      }
      return;
    }
    if (index >= task.items.length - 1 || allAnswered) {
      openSummary();
      return;
    }
    const nextUnread = attempts.findIndex((a, i) => i > index && !a);
    goQuestion(nextUnread >= 0 ? nextUnread : index + 1, false);
  }

  const done = correcting ? undefined : first;
  const justAnsweredRight = Boolean(
    item?.options &&
    !correcting &&
    localAttempts[index]?.correct &&
    !task.progress[index]?.correction,
  );
  const autoAdvance = Boolean(
    justAnsweredRight && !fromSummary && correctionIndex === undefined,
  );

  useEffect(() => {
    if (busy || summary) return;
    if (!autoAdvance && !(continuous && done?.correction)) return;
    const timer = setTimeout(() => {
      if (continuous) onCorrected();
      else next();
    }, 450);
    return () => clearTimeout(timer);
  }, [busy, summary, index, autoAdvance, continuous, done?.correction?.at]);

  if (isPaperOnly) {
    return (
      <section className="study stack study-summary">
        <div className="status-banner paper" role="status">
          <Printer size={26} />
          <div>
            <strong>{task.title} · 待纸面完成</strong>
            <p>
              这是一份 A4 纸质巩固卷（共 {task.items.length}{" "}
              题），不允许在屏幕上在线作答。请在打印好的纸卷上完成后交给家长拍照核对。
            </p>
          </div>
        </div>
        <button className="primary" onClick={leaveStudy}>
          <ArrowLeft />
          回今日清单
        </button>
      </section>
    );
  }

  const todayKey = localDay(Date.now());
  const firstRightCount = attempts.filter((a) => a?.correct).length;
  const correctedCount = attempts.filter(
    (a) => a && !a.correct && !!a.correction,
  ).length;
  const pendingItems = task.items.flatMap((q, i) =>
    needsCorrection(attempts[i])
      ? [{ index: i, item: q, attempt: attempts[i]! }]
      : [],
  );
  const hasCrossDay =
    task.day !== todayKey ||
    attempts.some((a) => a && localDay(a.at) !== todayKey);

  if (summary) {
    const passedItems = task.items.flatMap((q, i) =>
      needsCorrection(attempts[i])
        ? []
        : [{ index: i, item: q, attempt: attempts[i] }],
    );

    const renderSummaryRow = (
      q: Task["items"][number],
      i: number,
      a: Task["progress"][number] | undefined,
    ) => {
      const waiting = needsCorrection(a);
      const solved = Boolean(a?.correct || a?.correction);
      const wordText =
        q.dictation && solved
          ? `（${a?.correction?.value || q.answer || a?.value || ""}）`
          : "";
      return (
        <div className="summary-row" key={i}>
          <div>
            <b>
              第 {i + 1} 题 · {q.stem}
              {wordText}
            </b>
            {q.cropFile && (
              <CropPreview
                key={`summary-${task.id}-${i}`}
                childId={task.child}
                file={q.cropFile}
              />
            )}
            {a && (
              <small>
                {a.correct
                  ? `首答「${a.value}」· 正确${a.help ? "（用过提示）" : ""}`
                  : a.correction
                    ? `首答「${a.value}」→ 订正「${a.correction.value}」`
                    : `首答「${a.value}」· 待订正`}
                {localDay(a.at) !== todayKey && ` · ${localDay(a.at)}`}
              </small>
            )}
          </div>
          {waiting ? (
            <button
              className="primary summary-fix-btn"
              onClick={() => {
                setFromSummary(true);
                goQuestion(i, true);
              }}
            >
              <Target size={18} />
              去订正
            </button>
          ) : (
            <span className="task-badge done">
              {a?.correct ? "首答对" : "已订正"}
            </span>
          )}
        </div>
      );
    };

    return (
      <section className="study stack study-summary">
        <div className="line">
          <button className="soft" onClick={leaveStudy}>
            <ArrowLeft />
            回今日清单
          </button>
          <span className="row">
            {selfTask && <span className="task-badge self">自选</span>}
            {hasCrossDay && <span className="task-badge crossday">跨天</span>}
            <span className="muted">
              <Clock3
                size={15}
                style={{ display: "inline", verticalAlign: "-2px" }}
              />{" "}
              {formatDuration(sessionSeconds)}
            </span>
          </span>
        </div>

        <div
          className={
            "summary-hero stack" + (pendingItems.length ? " has-pending" : "")
          }
          role="status"
        >
          <div className="line">
            <h2>
              {pendingItems.length ? <Target /> : <CheckCircle2 />}
              {task.title}
            </h2>
            <span
              className={
                "task-badge " + (pendingItems.length ? "pending" : "done")
              }
            >
              {pendingItems.length
                ? `待订正 ${pendingItems.length} 题`
                : "本组完成"}
            </span>
          </div>
          <div className="summary-stat-chips" aria-label="作答统计汇总">
            <span>
              首答对 <b>{firstRightCount}</b> / {task.items.length}
            </span>
            {correctedCount > 0 && (
              <span className="stat-corrected">
                已订正 <b>{correctedCount}</b>
              </span>
            )}
            {pendingItems.length > 0 && (
              <span className="stat-pending">
                待订正 <b>{pendingItems.length}</b>
              </span>
            )}
          </div>
          <div className="summary-actions">
            {pendingItems.length > 0 ? (
              <>
                <button
                  className="primary"
                  onClick={() => {
                    setFromSummary(true);
                    goQuestion(pendingItems[0].index, true);
                  }}
                >
                  <Target />
                  立即订正（{pendingItems.length} 题）
                </button>
                <button className="soft" onClick={leaveStudy}>
                  先回今日清单
                </button>
              </>
            ) : (
              <button className="primary" onClick={leaveStudy}>
                <CheckCircle2 />
                返回今日清单
              </button>
            )}
          </div>
        </div>

        {pendingItems.length > 0 && (
          <div className="summary-list" aria-label="待订正原题">
            <h3 className="summary-subhead">待订正原题</h3>
            {pendingItems.map(({ item: q, index: i, attempt }) =>
              renderSummaryRow(q, i, attempt),
            )}
          </div>
        )}

        {(pendingItems.length === 0
          ? task.items.length > 0
          : passedItems.length > 0) && (
          <details
            className="summary-details"
            open={pendingItems.length === 0 && correctedCount > 0}
          >
            <summary>
              {pendingItems.length > 0
                ? `查看已通过原题（${passedItems.length} 题）`
                : `查看本组原题（共 ${task.items.length} 题${
                    correctedCount > 0 ? `，含 ${correctedCount} 题订正` : ""
                  }）`}
            </summary>
            <div className="summary-list" aria-label="本组原题明细">
              {pendingItems.length > 0
                ? passedItems.map(({ item: q, index: i, attempt }) =>
                    renderSummaryRow(q, i, attempt),
                  )
                : task.items.map((q, i) => renderSummaryRow(q, i, attempts[i]))}
            </div>
          </details>
        )}
      </section>
    );
  }

  const shownValue = done?.correction?.value || done?.value || value;
  const answerText = localAnswers[index]?.answer || item.answer;
  const explanationText = localAnswers[index]?.explanation || item.explanation;
  const showWrongGuide = needsCorrection(done) || correcting;
  const showDictationGuide = !showWrongGuide && !done && !!item.dictation;
  const showFirstGuide =
    !showWrongGuide &&
    !done &&
    !item.dictation &&
    index === 0 &&
    correctionIndex === undefined;

  return (
    <section className={"study stack " + (math ? "math-study" : "")}>
      <div className="line">
        <button
          className="soft"
          onClick={fromSummary ? openSummary : leaveStudy}
        >
          <ArrowLeft />
          {fromSummary
            ? "回本组小结"
            : correctionIndex !== undefined
              ? "回错题再练"
              : "回清单"}
        </button>
        <div className="row">
          {selfTask && <span className="task-badge self">自选</span>}
          {task.day !== todayKey && (
            <span className="task-badge crossday">上次续做 · {task.day}</span>
          )}
          <span>
            第 {index + 1} / {task.items.length} 题
          </span>
        </div>
      </div>

      {earlyReader ? (
        <progress
          aria-label="答题进度"
          value={answeredCount}
          max={task.items.length}
        />
      ) : (
        <Track value={answeredCount} total={task.items.length} />
      )}

      {correctionIndex === undefined && task.items.length > 1 && (
        <div className="question-steps" role="navigation" aria-label="题目进度">
          {task.items.map((_, i) => {
            const a = attempts[i];
            const locked = i > unlockedIndex;
            const wrong = needsCorrection(a);
            const solved = Boolean(a?.correct || a?.correction);
            return (
              <button
                key={i}
                type="button"
                disabled={locked || busy}
                aria-current={i === index ? "step" : undefined}
                className={wrong ? "step-wrong" : solved ? "step-done" : ""}
                onClick={() => {
                  setFromSummary(false);
                  goQuestion(i, false);
                }}
              >
                {i + 1}
                {wrong ? " · 待订正" : solved ? " ✓" : ""}
              </button>
            );
          })}
          {allAnswered && (
            <button type="button" className="soft" onClick={openSummary}>
              完成小结
            </button>
          )}
        </div>
      )}

      {showWrongGuide && (
        <Guide child={task.child} step="wrong">
          想一想哪一步算错了，也可以请小芽帮忙。
        </Guide>
      )}
      {showDictationGuide && (
        <Guide child={task.child} step="dictation">
          先点「听一听」播放字词，听不清可以重听或调慢间隔，写好后再提交。
        </Guide>
      )}
      {showFirstGuide && (
        <Guide child={task.child} step="firstQuestion">
          点「读题」听一听。遇到难题可以问小芽。
        </Guide>
      )}

      <div className="study-panels">
        <div className="prompt-area stack">
          <h2>{task.title}</h2>
          <div className={item.dictation ? "broadcast stack" : "stack"}>
            <p className="stem">{item.stem}</p>
            {item.cropFile && (
              <CropPreview
                key={key}
                childId={task.child}
                file={item.cropFile}
              />
            )}
            {correcting && (
              <p className="muted">
                上次填了「{first?.value}」，换个思路再试一次吧。
              </p>
            )}
            <div className="row">
              <button
                className="soft"
                disabled={recording}
                onClick={() => play("read")}
              >
                {speaking === "read" ? (
                  loading ? (
                    <LoaderCircle className="animate-spin" />
                  ) : (
                    <Square />
                  )
                ) : (
                  <Volume2 />
                )}
                {speaking === "read"
                  ? "停止朗读"
                  : item.dictation
                    ? "听一听"
                    : "读题"}
              </button>
            </div>
          </div>
          {item.dictation && (!done || needsCorrection(done)) && (
            <div className="dictation-controls row">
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
              <button
                className="soft"
                aria-pressed={auto}
                onClick={() => {
                  stop();
                  toggleAuto(!auto);
                  localStorage.setItem("zhiya-auto", auto ? "no" : "yes");
                }}
              >
                自动朗读 · {auto ? "开" : "关"}
              </button>
            </div>
          )}
          {math && (
            <Scratch
              key={index}
              defaultOpen={
                !earlyReader && window.matchMedia("(min-width: 768px)").matches
              }
              inspectBusy={inspectBusy}
              onInspect={
                tutor && (!done || needsCorrection(done)) && !item.dictation
                  ? (image) => {
                      setLocalQuestion("");
                      setScratch({ key, image });
                    }
                  : undefined
              }
            />
          )}
        </div>
        <div className="answer-area stack">
          {item.options ? (
            <div
              className={
                "options" + (needsCorrection(done) ? " unanswered" : "")
              }
            >
              {item.options.map((o) => {
                const wasFirstWrong = correcting && first?.value === o;
                return (
                  <button
                    key={o}
                    className={
                      done && shownValue === o
                        ? needsCorrection(done)
                          ? "wrong"
                          : "right"
                        : wasFirstWrong
                          ? "wrong"
                          : ""
                    }
                    disabled={!!done || busy || asking}
                    aria-pressed={shownValue === o}
                    onClick={() => {
                      fill(o);
                      if (!correcting) void submit(o);
                    }}
                  >
                    {done && shownValue === o && !needsCorrection(done) && (
                      <CheckCircle2 />
                    )}
                    {o}
                  </button>
                );
              })}
            </div>
          ) : (
            <input
              aria-label="我的答案"
              placeholder={
                correcting ? "在这里填写订正后的答案" : "在这里填答案"
              }
              value={shownValue}
              maxLength={80}
              disabled={!!done || recording}
              onChange={(e) => {
                setSpokenKey("");
                fill(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing)
                  void submit();
              }}
            />
          )}
          {earlyReader && !item.options && !item.dictation && !done && (
            <div className="stack oral-answer">
              {!voice.unavailableReason && (
                <div className="row">
                  <button
                    type="button"
                    className={voice.listening ? "primary" : "soft"}
                    disabled={busy || voice.busy || asking}
                    onClick={() => {
                      if (voice.listening) return voice.stop();
                      stop();
                      setError("");
                      void voice.start();
                    }}
                  >
                    {voice.listening ? (
                      <Square />
                    ) : voice.busy ? (
                      <LoaderCircle className="animate-spin" />
                    ) : (
                      <Mic />
                    )}
                    {voice.listening
                      ? "说好了"
                      : voice.busy
                        ? "等一下…"
                        : spokenKey === key
                          ? "再说一次"
                          : "说答案"}
                  </button>
                  {recording && (
                    <button
                      type="button"
                      className="soft"
                      onClick={voice.cancel}
                    >
                      取消
                    </button>
                  )}
                  {!recording &&
                    spokenKey === key &&
                    window.speechSynthesis && (
                      <button
                        type="button"
                        className="soft"
                        onClick={() => {
                          stop();
                          speechSynthesis.cancel();
                          const readback = new SpeechSynthesisUtterance(value);
                          readback.lang = "zh-CN";
                          readback.rate = 0.8;
                          speechSynthesis.speak(readback);
                        }}
                      >
                        <Volume2 />
                        听答案
                      </button>
                    )}
                </div>
              )}
              {voice.listening && <p role="status">我在听，慢慢说。</p>}
              {!recording && spokenKey === key && (
                <p role="status">我听到的是「{value}」，对吗？</p>
              )}
              {(voice.error || voice.unavailableReason) && (
                <p role="alert">暂时听不清，试试写下来吧。</p>
              )}
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {done ? (
            <>
              <p
                role="status"
                className={done.correct || done.correction ? "success" : "tip"}
              >
                {done.correction
                  ? `订正好了！（首答「${done.value}」→ 订正「${done.correction.value}」）`
                  : done.correct
                    ? "答对了！"
                    : item.dictation
                      ? `刚才写了「${done.value}」，再听一遍想想字形吧。`
                      : math
                        ? /[＋+－×÷*/-]/.test(item.stem)
                          ? `刚才填了「${done.value}」，再看看运算符号，从哪一步算起呢？`
                          : `刚才填了「${done.value}」。再读一遍，题目要你求什么？`
                        : `刚才选了「${done.value}」，把词放回原句再读一遍吧。`}
              </p>
              {needsCorrection(done) && (
                <button
                  className="primary"
                  onClick={() => {
                    setError("");
                    setRetry(true);
                  }}
                >
                  <Target />
                  订正这道题
                </button>
              )}
              {(done.correct || done.correction) &&
                (answerText || explanationText) && (
                  <details>
                    <summary>对照答案</summary>
                    {answerText}　{explanationText}
                  </details>
                )}
              {!autoAdvance && !continuous && (
                <button
                  className={needsCorrection(done) ? "soft" : "primary"}
                  onClick={next}
                >
                  {correctionIndex !== undefined
                    ? "回到错题再练"
                    : fromSummary
                      ? pendingItems.some((p) => p.index !== index)
                        ? "继续订正下一道错题"
                        : "返回完成小结"
                      : index + 1 >= task.items.length || allAnswered
                        ? needsCorrection(done)
                          ? "先看完成小结"
                          : "查看完成小结"
                        : needsCorrection(done)
                          ? "先做下一题"
                          : "下一题"}
                  <ChevronRight />
                </button>
              )}
            </>
          ) : (
            (!item.options || correcting) && (
              <div className="row">
                <button
                  className="primary"
                  style={{ flex: 1 }}
                  disabled={!value.trim() || busy || asking || recording}
                  onClick={() => void submit()}
                >
                  {correcting ? "提交订正" : "我答好了"}
                  <ChevronRight />
                </button>
                {correcting && correctionIndex === undefined && (
                  <button
                    type="button"
                    className="soft"
                    disabled={busy}
                    onClick={() => {
                      setRetry(false);
                      setError("");
                      if (fromSummary) openSummary();
                    }}
                  >
                    {fromSummary ? "回小结" : "稍后订正"}
                  </button>
                )}
              </div>
            )
          )}
          {!item.dictation && (!done || needsCorrection(done)) && (
            <section className="coach">
              <h2>
                <Lightbulb size={19} />
                小芽伴学老师
              </h2>
              {tutor && localQuestion !== key ? (
                <Coach
                  key={key}
                  cloudAsr={cloudAsr}
                  subject={math ? "数学" : item.subject}
                  scratch={scratch?.key === key ? scratch.image : undefined}
                  onConsume={() => setScratch(undefined)}
                  onBusy={setInspectBusy}
                  task={task.id}
                  index={index}
                  onLocal={() => {
                    setLocalQuestion(key);
                    if (!hint) void requestHint();
                  }}
                />
              ) : (
                <div className="local-hints">
                  {tutor && (
                    <button
                      className="link"
                      onClick={() => setLocalQuestion("")}
                    >
                      <Lightbulb />
                      切回小芽 AI 老师
                    </button>
                  )}
                  {(!hint ||
                    hint.level === 1 ||
                    (hint.level === 2 && item.canExample)) && (
                    <button
                      className="soft"
                      disabled={busy || asking}
                      onClick={requestHint}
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
                  {hint && (
                    <div className="tip line" role="status">
                      <p>{hint.hint}</p>
                      <button
                        className="soft"
                        aria-label={
                          speaking === "hint" ? "停止读提示" : "读提示"
                        }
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
                  {hint?.ones && <TenFrame key={key} ones={hint.ones} />}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </section>
  );
}

export function ChildHome({
  islands,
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
  islands: State["islands"];
  open: (id: string) => void;
  elapsed: number;
  start: (s: string) => void;
  pending: number;
  due: number;
}) {
  const { navigate } = useView();
  const [showAllTasks, setShowAllTasks] = useState(false);
  const [mapExpanded, setMapExpanded] = useState(false);
  const myTasks = tasks.filter((t) => t.child === child.id);
  // 自由闯关记录仅用于学情与回执，不作为孩子端待完成派单
  const visible = myTasks.filter(
    (t) => (t.day === today || !completed(t)) && !isFreeDrill(t),
  );
  const paperTasks = visible.filter((t) => t.kind === "print");
  const paperToWrite = paperTasks.filter(
    (task) => task.paperStatus !== "partial" && !completed(task),
  );
  const gradedPaperTasks = visible.filter(
    (t) =>
      t.kind === "paper" &&
      (!isLinkedPaperSubtask(t) || t.progress.some(needsCorrection)),
  );
  const waiting = visible.filter(
    (t) => t.written === t.items.length && !t.progress.length,
  );
  const screenTasks = visible.filter(
    (t) => t.kind !== "print" && t.kind !== "paper" && !waiting.includes(t),
  );

  const hasProgress = (t: Task) =>
    Boolean(
      t.started ||
      t.written ||
      t.solvedCount ||
      t.progress.length ||
      localStorage.getItem(t.id + "-0"),
    );

  // 待办优先排序：进行中/往日未完 -> 未开始派单 -> 未开始自选 -> 已做完但待订正 -> 已全部完成
  const taskRank = (t: Task) => {
    const isDone = completed(t);
    if (!isDone) {
      const active = hasProgress(t) || t.day !== today;
      if (active && !t.self) return 0;
      if (active && t.self) return 1;
      if (!t.self) return 2;
      return 3;
    }
    return t.progress.some(needsCorrection) ? 4 : 5;
  };
  const sortedScreenTasks = [...screenTasks].sort(
    (a, b) => taskRank(a) - taskRank(b) || a.created - b.created,
  );
  const unfinishedScreen = sortedScreenTasks.filter((t) => !completed(t));
  const spotlight = unfinishedScreen[0];
  const resume =
    spotlight && (hasProgress(spotlight) || spotlight.day !== today)
      ? spotlight
      : undefined;
  // 去重首项：已在顶部主卡片展示的 spotlight 不再在下方列表重复出现
  const remainingScreenTasks = spotlight
    ? sortedScreenTasks.filter((t) => t.id !== spotlight.id)
    : sortedScreenTasks;
  const doneScreenCount = screenTasks.filter(completed).length;

  const usedMin = Math.floor(elapsed / 60);
  const remainSec = Math.max(0, child.minutes * 60 - elapsed);
  const nearLimit = remainSec > 0 && remainSec <= 180;

  function launchSelf(kind: "oral" | "dictation" | "challenge") {
    start(kind);
  }

  const displayedScreenTasks = showAllTasks
    ? remainingScreenTasks
    : remainingScreenTasks.slice(0, 4);
  const hasUnfinishedChecklist = unfinishedScreen.length > 0;
  const showGameMap = !hasUnfinishedChecklist || mapExpanded;

  return (
    <div className="child stack">
      <div className="line">
        <div>
          <h1>你好，{child.name}！</h1>
          <p className="muted">
            {gradeName(child)} · 今日已用 {usedMin} / {child.minutes} 分钟
            {nearLimit &&
              ` · 还有约 ${Math.max(1, Math.ceil(remainSec / 60))} 分钟护眼休息`}
          </p>
        </div>
        <span
          className={"pill time-pill " + (nearLimit ? "near-limit" : "amber")}
        >
          <Star />
          累计 {child.starsCount} 颗星
        </span>
      </div>

      <Guide child={child.id} step="childHome">
        {resume
          ? "上次做到一半，接着做吧！"
          : spotlight
            ? "我们一起做第一题吧！"
            : pending
              ? "先把错题改一改吧！"
              : waiting.length
                ? "听写交好啦，等家长看一看。"
                : "想练一练吗？可以自己选一项。"}
      </Guide>

      <section className="sheet stack checklist" aria-label="今日伴学清单">
        <div className="line">
          <h2>
            <BookOpen />
            今日伴学清单
          </h2>
          <b>
            {screenTasks.length
              ? `${doneScreenCount} / ${screenTasks.length}`
              : paperTasks.length
                ? `纸卷 ${paperTasks.length} 份`
                : waiting.length
                  ? "等家长核对"
                  : pending
                    ? "待订正"
                    : "暂无任务"}
          </b>
        </div>

        {screenTasks.length > 0 && (
          <progress
            aria-label="今日屏幕练习进度"
            value={doneScreenCount}
            max={screenTasks.length}
          />
        )}

        {waiting.map((t) => (
          <p key={t.id} className="tip">
            {t.title} · 已写好，等家长核对
          </p>
        ))}
        {spotlight ? (
          <div className="child-spotlight stack">
            <div>
              <div className="row">
                <span className="task-badge pending">
                  {resume
                    ? spotlight.day !== today
                      ? `继续上次（${spotlight.day}）`
                      : "继续练习"
                    : "第一项练习"}
                </span>
                {spotlight.self && (
                  <span className="task-badge self">自选</span>
                )}
              </div>
              <h3>{spotlight.title}</h3>
              <p className="muted">
                {labels[spotlight.kind]} ·{" "}
                {hasProgress(spotlight)
                  ? `已完成 ${spotlight.solvedCount ?? (spotlight.written || spotlight.progress.length)} / ${spotlight.items.length} 题`
                  : `共 ${spotlight.items.length} 题`}
              </p>
            </div>
            <button
              className="primary honey"
              onClick={() => open(spotlight.id)}
            >
              <Play />
              {resume
                ? "接着做 · " + spotlight.title
                : "开始第一项 · " + spotlight.title}
            </button>
          </div>
        ) : screenTasks.length > 0 ? (
          <div className="status-banner done" role="status">
            <CheckCircle2 size={26} />
            <div>
              <strong>今天的屏幕练习全部完成啦！</strong>
              <p>
                {pending > 0
                  ? `还有 ${pending} 道错题待订正，订正完记得看看远处休息眼睛。`
                  : paperToWrite.length
                    ? `还有 ${paperToWrite.length} 份练习要写在纸上。`
                    : "已经完成今天的练习，去喝口水、看看远处休息一下吧。"}
              </p>
            </div>
          </div>
        ) : paperToWrite.length > 0 ? (
          <div className="status-banner paper" role="status">
            <Printer size={26} />
            <div>
              <strong>今天有 {paperToWrite.length} 份练习要写在纸上</strong>
              <p>
                纸质巩固卷不在屏幕上作答，请在打印好的纸卷上写完后交给家长拍照核对。
              </p>
            </div>
          </div>
        ) : waiting.length ||
          paperTasks.length ||
          gradedPaperTasks.length ? null : (
          <div className="status-banner" role="status">
            <BookOpen size={24} />
            <div>
              <strong>今天还没有家长安排的练习</strong>
              <p>
                可以先休息一下，或者在下方「自选本册练习」里挑一项自己练 3
                分钟。
              </p>
            </div>
          </div>
        )}

        {remainingScreenTasks.length > 0 && spotlight && (
          <p className="muted list-subhead">
            {unfinishedScreen.length > 1
              ? `接下来还有 ${unfinishedScreen.length - 1} 项待完成`
              : "已完成项"}
          </p>
        )}

        {displayedScreenTasks.map((t) => {
          const isDone = completed(t);
          const wrongIdx = t.progress.findIndex(needsCorrection);
          const wrongCount = t.progress.filter(needsCorrection).length;
          const self = t.self;
          const solved = t.solvedCount ?? t.progress.length;
          return (
            <button
              className="child-row"
              key={t.id}
              disabled={isDone && wrongIdx < 0}
              onClick={() =>
                isDone && wrongIdx >= 0
                  ? navigate(`correct:${t.id}:${wrongIdx}`)
                  : open(t.id)
              }
            >
              {isDone && wrongIdx < 0 ? (
                <CheckCircle2 />
              ) : wrongIdx >= 0 && isDone ? (
                <Target />
              ) : t.kind === "dictation" ? (
                <Headphones />
              ) : (
                <BookOpen />
              )}
              <span>
                <span className="pick-title">
                  {t.title}
                  {self && <span className="task-badge self">自选</span>}
                  {t.day !== today && !isDone && (
                    <span className="task-badge crossday">{t.day} 续做</span>
                  )}
                </span>
                <small>
                  {labels[t.kind]} · {solved}/{t.items.length} 题
                  {wrongCount > 0 && ` · ${wrongCount} 题待订正`}
                </small>
              </span>
              <b>
                {isDone
                  ? wrongIdx >= 0
                    ? "去订正"
                    : "已完成"
                  : hasProgress(t)
                    ? "继续"
                    : "去完成"}
              </b>
            </button>
          );
        })}

        {remainingScreenTasks.length > 4 && (
          <button
            type="button"
            className="link"
            onClick={() => setShowAllTasks((v) => !v)}
          >
            {showAllTasks
              ? "收起部分任务"
              : `查看其余 ${remainingScreenTasks.length - 4} 项任务`}
          </button>
        )}

        {paperTasks.map((t) => {
          const paperDone = completed(t);
          const paperLabel = paperDone
            ? "纸卷已核对"
            : t.paperStatus === "partial"
              ? "家长核对中"
              : "待纸面完成";
          return (
            <div
              className="paper-task-row"
              key={t.id}
              role="note"
              aria-label={`${t.title}，纸质巩固卷，${paperLabel}`}
            >
              <Printer />
              <span>
                <b>{t.title}</b>
                <small>
                  纸质巩固卷 · 共 {t.items.length} 题
                  {t.day !== today && ` · ${t.day}`} ·{" "}
                  {paperDone
                    ? "家长已完成纸卷核对"
                    : t.paperStatus === "partial"
                      ? "已回传原卷，等待家长核对剩余题目"
                      : "请在打印纸面完成，不支持在线作答"}
                </small>
              </span>
              <span className={"task-badge " + (paperDone ? "done" : "paper")}>
                {paperLabel}
              </span>
            </div>
          );
        })}

        {gradedPaperTasks.map((t) => {
          const wrongIdx = t.progress.findIndex(needsCorrection);
          const wrongCount = t.progress.filter(needsCorrection).length;
          return wrongIdx >= 0 ? (
            <button
              className="child-row"
              key={t.id}
              onClick={() => navigate(`correct:${t.id}:${wrongIdx}`)}
            >
              <Target />
              <span>
                {t.title}
                <small>纸面批改记录 · {wrongCount} 道错题可在线订正</small>
              </span>
              <b>去订正</b>
            </button>
          ) : (
            <div className="paper-task-row" key={t.id} role="note">
              <CheckCircle2 />
              <span>
                <b>{t.title}</b>
                <small>纸面批改记录 · 共 {t.items.length} 题均已通过</small>
              </span>
              <span className="task-badge done">已核对</span>
            </div>
          );
        })}

        {(pending > 0 || due > 0) && (
          <div className="followup-strip">
            {pending > 0 && (
              <button className="followup-btn" onClick={() => start("mistake")}>
                <Target />
                <span>
                  <b>错题订正</b>
                  <small>{pending} 道题待订正</small>
                </span>
                <ChevronRight />
              </button>
            )}
            {due > 0 && (
              <button className="followup-btn" onClick={() => start("growth")}>
                <Star />
                <span>
                  <b>今日到期复习</b>
                  <small>可巩固 {due} 项知识点</small>
                </span>
                <ChevronRight />
              </button>
            )}
          </div>
        )}
      </section>

      {showGameMap ? (
        <div className="stack game-map-wrap">
          {hasUnfinishedChecklist && (
            <div className="line game-map-bar">
              <span className="muted">
                还有 {unfinishedScreen.length} 项待办未完成，闯关完记得回清单哦
              </span>
              <button
                type="button"
                className="soft compact-btn"
                onClick={() => setMapExpanded(false)}
              >
                <ChevronUp size={17} />
                收起地图
              </button>
            </div>
          )}
          <DrillLinks
            childId={child.id}
            stars={child.starsCount}
            islands={islands}
          />
        </div>
      ) : (
        <section className="sheet game-map-teaser" aria-label="互动闯关地图">
          <div className="game-map-teaser-main">
            <span className="mini teal">
              <Gamepad2 />
            </span>
            <div>
              <h2>互动闯关地图</h2>
              <p className="muted">
                先完成上方 {unfinishedScreen.length} 项待办，也可以点开自由闯关
              </p>
            </div>
          </div>
          <button
            type="button"
            className="soft compact-btn"
            aria-expanded={false}
            onClick={() => setMapExpanded(true)}
          >
            <ChevronDown size={17} />
            展开地图
          </button>
        </section>
      )}
      <section className="sheet stack self-section" aria-label="自选本册练习">
        <div className="line">
          <h2>
            <Puzzle />
            自选本册练习
          </h2>
          <span className="pill">自由加练</span>
        </div>
        <p className="muted">
          {spotlight
            ? "建议先完成上方今日伴学清单；完成后可按兴趣自由选练。"
            : "自选练习区别于家长派单，选一项约 3 分钟。"}
        </p>
        <div className="self-grid">
          {(
            [
              ["oral", "口算热身", "本册计算 3 题", Calculator, "blue"],
              ["dictation", "听写小助手", "自选课文听写", Headphones, "purple"],
              ["challenge", "语文专项", "字词句与阅读", BookOpen, "sage"],
            ] as const
          ).map(([kind, title, caption, Icon, color]) => (
            <button
              key={kind}
              className={"self-card " + color}
              onClick={() => launchSelf(kind)}
            >
              <Icon />
              <span>
                {title}
                <small>{caption}</small>
              </span>
            </button>
          ))}
        </div>
        <details className="more-self">
          <summary>古诗抽背 · 错题回顾</summary>
          <div className="more-self-body stack">
            <div className="followup-strip">
              <button className="followup-btn" onClick={() => start("poems")}>
                <BookOpen />
                <span>
                  <b>古诗抽背</b>
                  <small>语音背诵 · 诗句接龙</small>
                </span>
                <ChevronRight />
              </button>
              <button className="followup-btn" onClick={() => start("mistake")}>
                <Target />
                <span>
                  <b>错题再练</b>
                  <small>
                    {pending ? `${pending} 道题待订正` : "回顾订正过的题"}
                  </small>
                </span>
                <ChevronRight />
              </button>
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
