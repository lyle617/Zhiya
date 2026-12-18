import { useVoiceInput } from "./voice";
import { useEffect, useRef, useState } from "react";
import { MessagesSquare, Send, Lightbulb, Mic, Square } from "lucide-react";
import { client, cache, uuid } from "./api";
let suspend: (() => Promise<void>) | undefined;
export async function suspendActive() {
  try {
    await suspend?.();
  } catch {
    /* 上次完整提示已在服务端保存 */
  }
}
export function Coach({
  task,
  index,
  onLocal,
  cloudAsr,
  subject,
  scratch,
  onConsume,
  onBusy,
}: {
  cloudAsr: boolean;
  subject?: string;
  scratch?: string;
  onConsume: () => void;
  onBusy: (busy: boolean) => void;
  task: string;
  index: number;
  onLocal: () => void;
}) {
  const [sid, setSid] = useState("");
  const [messages, update] = useState<{ role: string; text: string }[]>([]);
  const log = useRef<HTMLDivElement>(null);
  const [busy, wait] = useState(false);
  const message = messages.findLast((m) => m.role === "assistant")?.text;
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, busy]);
  const [question, ask] = useState("");
  const [editing, edit] = useState(false);
  const voice = useVoiceInput({
    cloudAsr,
    hint:
      subject === "数学"
        ? "小学数学：数位、个位、十位、进位、退位、竖式、乘法口诀、余数。"
        : subject === "语文"
          ? "小学语文：拼音、声母、韵母、声调、偏旁、笔顺、形近字。"
          : undefined,
    onResult: (text) => {
      edit(true);
      ask(text.slice(0, 300));
    },
  });
  const [error, fail] = useState("");
  const [extra, added] = useState(false);
  const current = useRef<{
    runId: string;
    controller: AbortController;
    rendered: string;
  } | null>(null);
  const endpoint = client.tutor.sessions[":sid"];
  useEffect(() => {
    let live = true;
    client.tutor.sessions
      .$post({ json: { task, index } })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (live) {
          setSid(data.sid);
          update(data.messages);
          added(!!data.anchor.extra);
        }
      })
      .catch(() => {
        if (live) fail("辅导连接暂时不可用。");
      });
    return () => {
      live = false;
    };
  }, [task, index]);
  async function stop(action: "interrupt" | "suspend") {
    const run = current.current;
    current.current = null;
    wait(false);
    if (!sid) return;
    try {
      const response = await endpoint[action].$post({
        param: { sid },
        json: { runId: run?.runId, rendered: run?.rendered },
      });
      if (!response.ok) throw Error();
    } finally {
      run?.controller.abort();
    }
  }
  useEffect(() => {
    if (!sid) return;
    suspend = () => stop("suspend");
    return () => {
      suspend = undefined;
      void stop("suspend").catch(() => {});
    };
  }, [sid]);
  useEffect(() => {
    onBusy(busy);
    return () => onBusy(false);
  }, [busy, onBusy]);
  useEffect(() => {
    if (!scratch || !sid || busy || current.current) return;
    onConsume();
    void begin("请看看我的竖式，哪一步需要检查？", false, scratch);
  }, [scratch, sid, busy]);
  async function begin(prompt: string, stuck = false, scratchImage?: string) {
    voice.cancel();
    if (!sid || current.current) return;
    const run = {
      runId: uuid(),
      controller: new AbortController(),
      rendered: "",
    };
    current.current = run;
    wait(true);
    edit(false);
    ask("");
    update((old) => [
      ...old.slice(-6),
      { role: "user", text: scratchImage ? "已发送草稿给小芽看" : prompt },
      { role: "assistant", text: "" },
    ]);
    fail("");
    try {
      const response = await endpoint.stream.$post(
        {
          param: { sid },
          json: { prompt, runId: run.runId, stuck, scratchImage },
        },
        { init: { signal: run.controller.signal } },
      );
      if (!response.ok || !response.body) throw Error();
      const reader = response.body
        .pipeThrough(new TextDecoderStream())
        .getReader();
      let finished = false;
      let buffer = "";
      while (current.current === run) {
        const { done, value } = await reader.read();
        if (done || current.current !== run) break;
        buffer += value;
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";
        for (const frame of parts) {
          const line = frame.split("\n").find((s) => s.startsWith("data:"));
          if (!line) continue;
          const data = JSON.parse(line.slice(5));
          if (data.runId !== run.runId) continue;
          if (frame.includes("event: delta")) {
            run.rendered += data.text;
            const text = run.rendered;
            update((old) => [...old.slice(0, -1), { role: "assistant", text }]);
          }
          if (frame.includes("event: failed")) {
            fail(data.text || "这次没讲完，请重试。");
            return;
          }
          if (frame.includes("event: done")) finished = true;
          if (frame.includes("event: done") && data.text) {
            added(true);
            void cache.invalidateQueries({ queryKey: ["family"] });
          }
        }
      }
      if (!finished && current.current === run) throw Error();
    } catch {
      if (current.current === run) fail("这次没讲完，请重试。");
    } finally {
      if (current.current === run) {
        current.current = null;
        wait(false);
      }
    }
  }
  return (
    <div>
      <div className="row">
        <button
          className="soft"
          disabled={!sid || busy}
          onClick={() =>
            begin(
              message ? "这一步我还不明白，请换一种提示。" : "请引导我读题。",
              !!message,
            )
          }
        >
          <MessagesSquare />
          {message ? "我还没懂" : "一起想一想"}
        </button>
        <button
          className="link"
          disabled={!sid}
          onClick={async () => {
            try {
              await stop("interrupt");
              edit(true);
            } catch {
              fail("追问连接暂时不可用。");
            }
          }}
        >
          ✋ 打断并追问
        </button>
      </div>
      <div className="conversation" ref={log} role="log" aria-label="本题对话">
        {messages.map((m, i) =>
          m.text ? (
            <p className={"bubble " + m.role} key={i}>
              {m.text}
            </p>
          ) : null,
        )}
        {busy && !messages.at(-1)?.text && <p role="status">小芽正在思考…</p>}
      </div>
      <button
        type="button"
        className="soft voice-button"
        disabled={!!voice.unavailableReason || voice.busy || busy || !sid}
        onClick={() => (voice.listening ? voice.stop() : voice.start())}
      >
        {voice.listening ? <Square /> : <Mic />}
        {voice.listening
          ? "结束说话"
          : voice.busy
            ? "正在处理…"
            : "点击开始说话"}
      </button>
      {voice.unavailableReason && (
        <p className="muted" role="status">
          {voice.unavailableReason}
        </p>
      )}
      {voice.error && <p role="alert">{voice.error}</p>}
      {editing && (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void begin(question.trim());
          }}
        >
          <input
            aria-label="追问"
            maxLength={300}
            placeholder="哪一步没想明白？"
            value={question}
            onChange={(e) => ask(e.target.value)}
          />
          <button
            className="primary"
            disabled={!question.trim() || voice.listening || voice.busy}
          >
            <Send />
            发送追问
          </button>
        </form>
      )}
      {extra && <small>巩固题已加入今日清单</small>}
      {error && <p role="alert">{error}</p>}
      <button className={error ? "soft" : "link"} onClick={onLocal}>
        <Lightbulb size={18} />
        {error ? "改用本地分步提示" : "本地分步提示"}
      </button>
    </div>
  );
}
