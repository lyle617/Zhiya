import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Keyboard,
  LoaderCircle,
  PencilLine,
  RefreshCw,
  RotateCcw,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { client, needsCorrection, type Task } from "./api";
import "./PaperDictation.css";

type DictationTask = Task & { written?: number };

type DictateStatus = {
  task: string;
  total: number;
  written: number;
  completed: number;
  waitingReview: boolean;
  status: "pending" | "writing" | "ready" | "checked" | "keyboard";
  items?: {
    index: number;
    stem: string;
    word: string;
    checked: Task["progress"][number] | null;
  }[];
};

type ReviewDraft = {
  choice: "right" | "wrong" | null;
  value: string;
};

const QUICK_WRONG_LABELS = ["未写", "字形有误", "拼音代替"] as const;

async function fetchDictateStatus(taskId: string): Promise<DictateStatus> {
  const response = await fetch(
    `/api/dictate?task=${encodeURIComponent(taskId)}`,
    {
      method: "GET",
      headers: { "X-Zhiya": "1" },
    },
  );
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Error(
      typeof json.error === "string" ? json.error : "读取听写进度失败。",
    );
  }
  return json as DictateStatus;
}

async function markDictateWritten(
  taskId: string,
  index: number,
): Promise<DictateStatus> {
  const response = await fetch("/api/dictate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Zhiya": "1",
    },
    body: JSON.stringify({ task: taskId, index }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Error(
      typeof json.error === "string" ? json.error : "记录纸面听写进度失败。",
    );
  }
  return json as DictateStatus;
}

async function submitDictationCheck(
  taskId: string,
  results: { correct: boolean; value?: string }[],
) {
  const response = await fetch("/api/checkDictation", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Zhiya": "1",
    },
    body: JSON.stringify({ task: taskId, results }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw Error(
      typeof json.error === "string" ? json.error : "提交听写核对失败。",
    );
  }
  return json as { ok: true; idempotent?: boolean; progress: Task["progress"] };
}

export function PaperDictation({
  task,
  exit,
  keyboard,
  onChange,
}: {
  task: Task;
  exit: () => void;
  keyboard: () => void;
  onChange: () => Promise<void>;
}) {
  const dictationTask = task as DictationTask;
  const total = task.items.length;
  const propWritten = Math.max(0, Math.min(total, dictationTask.written ?? 0));

  const [serverWritten, setServerWritten] = useState(propWritten);
  const [syncing, setSyncing] = useState(false);
  const written = Math.max(propWritten, serverWritten);
  const [index, setIndex] = useState(() =>
    total > 0 ? Math.min(propWritten, total - 1) : 0,
  );
  const [heardSet, setHeardSet] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [repeat, setRepeat] = useState(2);
  const [gap, setGap] = useState(3);
  const [auto, setAuto] = useState(
    () => localStorage.getItem("zhiya-auto") === "yes",
  );
  const [speakingIndex, setSpeakingIndex] = useState<number | null>(null);
  const [loadingAudio, setLoadingAudio] = useState(false);
  const playback = useRef<AbortController | null>(null);

  const completedCount = task.progress.length;
  const isChecked = total > 0 && completedCount >= total;
  const isKeyboardInProgress = completedCount > 0 && completedCount < total;
  const waitingReview = total > 0 && written >= total && completedCount === 0;
  const currentIndex = total > 0 ? Math.min(index, total - 1) : 0;
  const item = task.items[currentIndex];

  function stopAudio() {
    playback.current?.abort();
    playback.current = null;
    setSpeakingIndex(null);
    setLoadingAudio(false);
  }

  async function refreshStatus() {
    if (task.kind !== "dictation") return;
    setSyncing(true);
    try {
      const info = await fetchDictateStatus(task.id);
      setServerWritten(info.written);
      if (info.written < total) {
        setIndex((prev) => (prev < info.written ? prev : info.written));
      }
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  }

  useEffect(() => {
    setServerWritten(propWritten);
    setIndex(total > 0 ? Math.min(propWritten, total - 1) : 0);
    setHeardSet({});
    setError("");
    if (task.kind === "dictation" && task.progress.length === 0) {
      void fetchDictateStatus(task.id)
        .then((info) => {
          setServerWritten(info.written);
          setIndex(total > 0 ? Math.min(info.written, total - 1) : 0);
        })
        .catch(() => {
          /* 初始同步失败时保留本地 task.written，稍后可手动刷新 */
        });
    }
  }, [task.id]);

  useEffect(() => {
    if (propWritten > serverWritten) {
      setServerWritten(propWritten);
    }
  }, [propWritten, serverWritten]);

  useEffect(() => stopAudio, [currentIndex, waitingReview, isChecked]);

  useEffect(() => {
    function onVisibility() {
      if (document.hidden) stopAudio();
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stopAudio();
    };
  }, []);

  async function playWord(targetIndex: number) {
    if (!task.items[targetIndex]) return;
    const wasSame = speakingIndex === targetIndex;
    stopAudio();
    if (wasSame) return;

    const controller = new AbortController();
    playback.current = controller;
    const { signal } = controller;
    setSpeakingIndex(targetIndex);
    setLoadingAudio(true);
    setError("");

    let left = repeat;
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
      else stopAudio();
    }

    function failed() {
      if (signal.aborted) return;
      stopAudio();
      setError("暂时无法朗读，请再试一次。");
    }

    function local() {
      if (signal.aborted) return;
      if (!window.speechSynthesis || !fallbackText) return failed();
      const utterance = new SpeechSynthesisUtterance(fallbackText);
      utterance.lang = "zh-CN";
      utterance.rate = 0.85;
      utterance.onend = ended;
      utterance.onerror = failed;
      window.speechSynthesis.speak(utterance);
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
        { json: { task: task.id, index: targetIndex, kind: "read" } },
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
        ) {
          fallbackText = data.fallbackText;
        }
      } else {
        return failed();
      }
    } catch {
      if (signal.aborted) return;
      return failed();
    }

    if (signal.aborted) return;
    setLoadingAudio(false);
    setHeardSet((prev) => ({ ...prev, [targetIndex]: true }));
    read();
  }

  useEffect(() => {
    if (
      !auto ||
      waitingReview ||
      isChecked ||
      isKeyboardInProgress ||
      currentIndex !== written ||
      !item
    ) {
      return;
    }
    const timer = window.setTimeout(() => void playWord(currentIndex), 250);
    return () => clearTimeout(timer);
  }, [
    auto,
    currentIndex,
    written,
    waitingReview,
    isChecked,
    isKeyboardInProgress,
  ]);

  async function markWritten() {
    if (busy || currentIndex !== written || currentIndex >= total) return;
    stopAudio();
    setBusy(true);
    setError("");
    try {
      const info = await markDictateWritten(task.id, currentIndex);
      setServerWritten(info.written);
      if (info.written < total) {
        setIndex(info.written);
      }
      await onChange();
    } catch (e) {
      setError((e as Error).message);
      await onChange().catch(() => {});
      await refreshStatus().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  function handleExit() {
    stopAudio();
    exit();
  }

  function handleKeyboard() {
    stopAudio();
    keyboard();
  }

  if (task.kind !== "dictation" || total === 0) {
    return (
      <section className="study stack paper-dictation">
        <p role="status">当前任务不支持纸笔听写模式。</p>
        <div className="row">
          <button className="primary" onClick={handleKeyboard}>
            <Keyboard />
            切到常规练习
          </button>
          <button className="soft" onClick={handleExit}>
            <ArrowLeft />
            回清单
          </button>
        </div>
      </section>
    );
  }

  if (isChecked) {
    const rightCount = task.progress.filter((p) => p.correct).length;
    const pendingFix = task.progress.filter((p) => needsCorrection(p)).length;
    return (
      <section className="study stack paper-dictation">
        <div className="line">
          <button className="soft" onClick={handleExit}>
            <ArrowLeft />
            回清单
          </button>
          <span className="task-badge done">家长已核对</span>
        </div>
        <div className="paper-dictation-waiting stack" role="status">
          <h2>
            <CheckCircle2 />
            {task.title} · 听写已核对完成
          </h2>
          <p>
            本次共 {total} 个字词，写对 {rightCount} 个
            {pendingFix > 0
              ? `，还有 ${pendingFix} 个错字可以去订正。`
              : "，全部写对，太棒啦！"}
          </p>
        </div>
        <div className="row">
          {pendingFix > 0 && (
            <button className="primary" onClick={handleKeyboard}>
              <PencilLine />
              查看明细并订正
            </button>
          )}
          <button
            className={pendingFix > 0 ? "soft" : "primary"}
            onClick={handleExit}
          >
            回今日清单
          </button>
        </div>
      </section>
    );
  }

  if (isKeyboardInProgress) {
    return (
      <section className="study stack paper-dictation">
        <div className="line">
          <button className="soft" onClick={handleExit}>
            <ArrowLeft />
            回清单
          </button>
          <span className="task-badge pending">键盘听写进行中</span>
        </div>
        <div className="status-banner" role="status">
          <Keyboard size={24} />
          <div>
            <strong>这组听写已在键盘模式开始作答</strong>
            <p>
              已完成 {completedCount}/{total}{" "}
              个字词，请继续在键盘模式完成，避免重复提交。
            </p>
          </div>
        </div>
        <div className="row">
          <button className="primary" onClick={handleKeyboard}>
            <Keyboard />
            继续键盘听写
          </button>
          <button className="soft" onClick={handleExit}>
            回今日清单
          </button>
        </div>
      </section>
    );
  }

  if (waitingReview) {
    return (
      <section className="study stack paper-dictation">
        <div className="line">
          <button className="soft" onClick={handleExit}>
            <ArrowLeft />
            回清单
          </button>
          <span className="task-badge pending">等待家长核对</span>
        </div>

        <progress aria-label="纸面听写进度" value={total} max={total} />

        <div className="paper-dictation-waiting stack" role="status">
          <h2>
            <CheckCircle2 />
            全部写好啦！
          </h2>
          <p>
            《{task.title}》共 {total}{" "}
            个字词已在纸上写完。请把听写本交给爸爸妈妈，在家长端「练习回执」里核对。
          </p>
        </div>

        <div className="paper-dictation-relisten stack">
          <b>交本子前还想再听一遍检查吗？</b>
          <div className="question-steps" role="group" aria-label="重听字词">
            {task.items.map((_, i) => (
              <button
                key={i}
                type="button"
                className="step-done"
                aria-pressed={speakingIndex === i}
                onClick={() => void playWord(i)}
              >
                {speakingIndex === i ? (
                  loadingAudio ? (
                    <LoaderCircle size={16} className="animate-spin" />
                  ) : (
                    <Square size={15} />
                  )
                ) : (
                  <Volume2 size={16} />
                )}
                第 {i + 1} 个
              </button>
            ))}
          </div>
          {error && <p role="alert">{error}</p>}
        </div>

        <div className="row">
          <button className="primary" onClick={handleExit}>
            <CheckCircle2 />
            回今日清单
          </button>
          <button
            type="button"
            className="soft"
            disabled={syncing}
            onClick={async () => {
              await refreshStatus();
              await onChange();
            }}
          >
            <RefreshCw size={18} className={syncing ? "animate-spin" : ""} />
            {syncing ? "正在刷新…" : "刷新核对状态"}
          </button>
        </div>
      </section>
    );
  }

  const isCurrentUnwritten = currentIndex === written;
  const heardCurrent = Boolean(heardSet[currentIndex]);
  const isLastWord = currentIndex === total - 1;

  return (
    <section className="study stack paper-dictation">
      <div className="line">
        <button className="soft" onClick={handleExit}>
          <ArrowLeft />
          回清单
        </button>
        <div className="row">
          {written === 0 ? (
            <button
              type="button"
              className="soft"
              disabled={busy}
              onClick={handleKeyboard}
            >
              <Keyboard size={18} />
              切回键盘模式
            </button>
          ) : (
            <span className="paper-dictation-mode-note">
              已开始纸笔听写（{written}/{total}）
            </span>
          )}
          <span>
            第 {currentIndex + 1} / {total} 个
          </span>
        </div>
      </div>

      <progress aria-label="纸面听写进度" value={written} max={total} />

      {total > 1 && (
        <div className="question-steps" role="navigation" aria-label="听写进度">
          {task.items.map((_, i) => {
            const done = i < written;
            const locked = i > written;
            return (
              <button
                key={i}
                type="button"
                disabled={locked || busy}
                aria-current={i === currentIndex ? "step" : undefined}
                className={done ? "step-done" : ""}
                onClick={() => {
                  stopAudio();
                  setIndex(i);
                  setError("");
                }}
              >
                {i + 1}
                {done ? " ✓" : ""}
              </button>
            );
          })}
        </div>
      )}

      <div className="paper-dictation-stage stack">
        <span className="paper-dictation-badge">
          <PencilLine size={16} />
          纸笔听写 · {task.title}
        </span>
        <p className="paper-dictation-stem">{item.stem}</p>
        <p className="paper-dictation-hint">
          {isCurrentUnwritten
            ? "先点「听一听」，在纸上认真写好，再点「写好了」。"
            : "这个词已经在纸上写好啦，可以重听检查，或回到当前字词继续。"}
        </p>

        <div className="paper-dictation-actions">
          <button
            type="button"
            className="paper-dictation-listen"
            aria-pressed={speakingIndex === currentIndex}
            disabled={busy}
            onClick={() => void playWord(currentIndex)}
          >
            {speakingIndex === currentIndex ? (
              loadingAudio ? (
                <LoaderCircle className="animate-spin" />
              ) : (
                <Square />
              )
            ) : heardCurrent ? (
              <RotateCcw />
            ) : (
              <Volume2 />
            )}
            {speakingIndex === currentIndex
              ? "停止朗读"
              : heardCurrent
                ? "再听一遍"
                : "听一听"}
          </button>

          {isCurrentUnwritten ? (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => void markWritten()}
            >
              <CheckCircle2 />
              {busy
                ? "正在保存…"
                : isLastWord
                  ? "写好了，交家长核对"
                  : "写好了"}
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              disabled={busy}
              onClick={() => {
                stopAudio();
                setIndex(written);
                setError("");
              }}
            >
              继续第 {written + 1} 个
            </button>
          )}
        </div>
      </div>

      <div className="dictation-controls row">
        <label>
          每词朗读
          <select
            value={repeat}
            onChange={(e) => {
              stopAudio();
              setRepeat(+e.target.value);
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
              stopAudio();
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
          type="button"
          className="soft"
          aria-pressed={auto}
          onClick={() => {
            stopAudio();
            const next = !auto;
            setAuto(next);
            localStorage.setItem("zhiya-auto", next ? "yes" : "no");
          }}
        >
          自动朗读 · {auto ? "开" : "关"}
        </button>
      </div>

      {error && <p role="alert">{error}</p>}
    </section>
  );
}

export function DictationReview({
  task,
  onChange,
}: {
  task: Task;
  onChange: () => Promise<void>;
}) {
  const dictationTask = task as DictationTask;
  const total = task.items.length;
  const propWritten = Math.max(0, Math.min(total, dictationTask.written ?? 0));

  const [statusInfo, setStatusInfo] = useState<DictateStatus | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [drafts, setDrafts] = useState<ReviewDraft[]>(() =>
    task.items.map(() => ({ choice: null, value: "" })),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const written = Math.max(propWritten, statusInfo?.written ?? 0);
  const completedCount = task.progress.length;

  async function refresh() {
    if (task.kind !== "dictation") return;
    setSyncing(true);
    try {
      const info = await fetchDictateStatus(task.id);
      setStatusInfo(info);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSyncing(false);
    }
  }

  useEffect(() => {
    setDrafts(task.items.map(() => ({ choice: null, value: "" })));
    setStatusInfo(null);
    setError("");
    setNotice("");
    if (task.kind === "dictation") {
      void fetchDictateStatus(task.id)
        .then(setStatusInfo)
        .catch(() => {});
    }
  }, [task.id, total]);

  if (task.kind !== "dictation" || total === 0) return null;

  if (completedCount > 0) {
    if (written === 0) return null;
    const rightCount = task.progress.filter((p) => p.correct).length;
    return (
      <section className="dictation-review is-done stack" role="status">
        <div className="line">
          <h2>
            <CheckCircle2 />
            纸笔听写已核对
          </h2>
          <span className="task-badge done">
            写对 {rightCount} / {total} 个
          </span>
        </div>
        <p>{notice || "核对结果已记录到错题本与学情，下方可查看逐题明细。"}</p>
      </section>
    );
  }

  if (written < total) {
    return (
      <section className="dictation-review is-calm stack" role="status">
        <div className="line">
          <h2>
            <ClipboardCheck />
            纸笔听写进度
          </h2>
          <button
            type="button"
            className="soft"
            disabled={syncing}
            onClick={async () => {
              await refresh();
              await onChange();
            }}
          >
            <RefreshCw size={16} className={syncing ? "animate-spin" : ""} />
            {syncing ? "刷新中…" : "刷新进度"}
          </button>
        </div>
        <p className="muted">
          {written === 0
            ? "孩子尚未开始纸面听写。孩子在孩子端纸笔听写全部写完后，这里会打开家长核对表。"
            : `孩子正在纸面听写中（已写 ${written} / ${total} 个），全部写完后即可在这里逐词核对。`}
        </p>
        {error && <p role="alert">{error}</p>}
      </section>
    );
  }

  const words = task.items.map(
    (item, i) =>
      item.answer || item.voice || statusInfo?.items?.[i]?.word || "",
  );

  function updateDraft(i: number, patch: Partial<ReviewDraft>) {
    setDrafts((prev) =>
      prev.map((d, idx) => (idx === i ? { ...d, ...patch } : d)),
    );
    setError("");
  }

  function markAllRight() {
    setDrafts(words.map((word) => ({ choice: "right", value: word })));
    setError("");
  }

  const unmarkedCount = drafts.filter((d) => d.choice === null).length;
  const rightCount = drafts.filter((d) => d.choice === "right").length;
  const wrongCount = drafts.filter((d) => d.choice === "wrong").length;

  const invalidWrongIndex = drafts.findIndex((d, i) => {
    if (d.choice !== "wrong") return false;
    const trimmed = d.value.trim();
    return !trimmed || trimmed === words[i].trim();
  });

  const canSubmit = !busy && unmarkedCount === 0 && invalidWrongIndex === -1;

  async function submit() {
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    try {
      const results = drafts.map((d, i) =>
        d.choice === "right"
          ? { correct: true, value: words[i] || undefined }
          : { correct: false, value: d.value.trim() },
      );
      await submitDictationCheck(task.id, results);
      setNotice("核对已保存，错字已同步到错题本与学情。");
      await onChange();
    } catch (e) {
      setError((e as Error).message);
      await onChange().catch(() => {});
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="dictation-review stack" aria-label="纸笔听写家长核对表">
      <div className="line">
        <h2>
          <ClipboardCheck />
          纸笔听写核对表
        </h2>
        <div className="row">
          <span className="task-badge pending">
            孩子已写完 {written}/{total}
          </span>
          <button
            type="button"
            className="soft"
            disabled={busy}
            onClick={markAllRight}
          >
            <Check size={16} />
            全部标为正确
          </button>
        </div>
      </div>

      <p className="muted">
        请对照孩子的听写本逐个核对；写错的字词填写孩子纸上实际写的内容（不会写可点「未写」），提交后自动记入错题本和学情。
      </p>

      <div className="dictation-review-list">
        {task.items.map((item, i) => {
          const draft = drafts[i] ?? { choice: null, value: "" };
          const word = words[i];
          const sameAsStandard =
            draft.choice === "wrong" &&
            draft.value.trim().length > 0 &&
            draft.value.trim() === word.trim();
          return (
            <div
              key={i}
              className={
                "dictation-review-row" +
                (draft.choice === "right"
                  ? " is-right"
                  : draft.choice === "wrong"
                    ? " is-wrong"
                    : "")
              }
            >
              <div className="dictation-review-head">
                <div className="dictation-review-word">
                  <span className="muted">{item.stem}</span>
                  <strong>{word || `第 ${i + 1} 题`}</strong>
                </div>
                <div
                  className="dictation-review-judge"
                  role="group"
                  aria-label={`核对${item.stem}`}
                >
                  <button
                    type="button"
                    className="btn-right"
                    disabled={busy}
                    aria-pressed={draft.choice === "right"}
                    onClick={() =>
                      updateDraft(i, { choice: "right", value: word })
                    }
                  >
                    <Check size={16} />
                    写对了
                  </button>
                  <button
                    type="button"
                    className="btn-wrong"
                    disabled={busy}
                    aria-pressed={draft.choice === "wrong"}
                    onClick={() =>
                      updateDraft(i, {
                        choice: "wrong",
                        value: draft.choice === "wrong" ? draft.value : "",
                      })
                    }
                  >
                    <X size={16} />
                    写错了
                  </button>
                </div>
              </div>

              {draft.choice === "wrong" && (
                <div className="dictation-review-wrong">
                  <label>
                    孩子纸上原答
                    <input
                      maxLength={80}
                      disabled={busy}
                      placeholder="填写孩子写的错字或说明，例如「未写」"
                      value={draft.value}
                      onChange={(e) =>
                        updateDraft(i, { value: e.target.value })
                      }
                    />
                  </label>
                  <div className="dictation-review-chips">
                    {QUICK_WRONG_LABELS.map((label) => (
                      <button
                        key={label}
                        type="button"
                        disabled={busy}
                        onClick={() => updateDraft(i, { value: label })}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  {sameAsStandard && (
                    <p role="alert">
                      标为错误时，请填写孩子实际写的错字或说明，不能与标准字词完全相同。
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {error && <p role="alert">{error}</p>}

      <div className="dictation-review-footer">
        <span className="muted">
          {unmarkedCount > 0
            ? `还有 ${unmarkedCount} 个字词未勾选`
            : invalidWrongIndex >= 0
              ? `请补全第 ${invalidWrongIndex + 1} 个错字的孩子原答`
              : `已核对 ${total} 个：写对 ${rightCount} 个，写错 ${wrongCount} 个`}
        </span>
        <button
          type="button"
          className="primary"
          disabled={!canSubmit}
          onClick={() => void submit()}
        >
          <CheckCircle2 />
          {busy ? "正在提交核对…" : "提交核对并写入学情"}
        </button>
      </div>
    </section>
  );
}
