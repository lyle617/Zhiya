import { useState, useEffect, useRef, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  BookOpen,
  Shuffle,
  Mic,
  Square,
  Volume2,
  Star,
  RefreshCw,
} from "lucide-react";
import { cache, client, uuid } from "./api";
import { useVoiceInput } from "./voice";

async function listPoems() {
  const r = await client.poems.$get({ query: {} });
  if (!r.ok) throw Error("诗库暂时打不开，请稍后再试。");
  return (await r.json()).poems;
}
type Poem = Awaited<ReturnType<typeof listPoems>>[number];
const chars = (line: string) =>
  Array.from(line.replace(/[^\p{Script=Han}]/gu, ""));
export function Poems({
  child,
  cloudAsr,
  exit,
}: {
  child: string;
  cloudAsr: boolean;
  exit: () => void;
}) {
  const {
    data: list,
    isLoading,
    error,
  } = useQuery({ queryKey: ["poems", child], queryFn: listPoems });
  const [index, choose] = useState<number>();
  const poem = index === undefined ? undefined : list?.[index];
  if (poem && list)
    return (
      <Practice
        key={poem.id}
        poem={poem}
        cloudAsr={cloudAsr}
        back={() => choose(undefined)}
      />
    );
  return (
    <section className="child stack">
      <div className="line">
        <button className="soft" onClick={exit}>
          <ArrowLeft />
          回清单
        </button>
        <h1>古诗抽背</h1>
        <button
          className="primary"
          disabled={!list?.length}
          onClick={() => choose(Math.floor(Math.random() * list!.length))}
        >
          <Shuffle />
          抽一首
        </button>
      </div>
      {isLoading && <p role="status">正在打开诗库…</p>}
      {error && <p role="alert">{error.message}</p>}
      <div className="poem-list">
        {list?.map((p, i) => (
          <button className="child-row" key={p.id} onClick={() => choose(i)}>
            <BookOpen />
            <span>
              {p.title}
              <small>
                {p.grade} 年级{p.term}册 · {p.author}
              </small>
            </span>
            {p.latest && <b>最高 {Math.round(p.bestAccuracy * 100)}%</b>}
          </button>
        ))}
      </div>
    </section>
  );
}

function Practice({
  poem,
  cloudAsr,
  back,
}: {
  poem: Poem;
  cloudAsr: boolean;
  back: () => void;
}) {
  const [voiceMode, switchMode] = useState(true);
  const [spoken, append] = useState("");
  const [hits, mark] = useState<number[]>([]);
  const [revealed, reveal] = useState<number[]>([]);
  const [index, advance] = useState(0);
  const [wrong, miss] = useState("");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [score, finish] = useState<{
    starsEarned: number;
    accuracy: number;
    passed: boolean;
  }>();
  const missedLines = useRef(new Set<number>());
  const [id, newId] = useState(uuid);
  const hints = useRef(0);
  const [started, start] = useState(false);
  const [pending, setPending] = useState<number>();
  const voice = useVoiceInput({
    cloudAsr,
    hint: "古诗《" + poem.title + "》",
    onResult: (text) => void check((spoken + text).slice(0, 2000)),
  });
  const useVoice = voiceMode && !voice.unavailableReason;
  const lines = useMemo(() => poem.lines.map(chars), [poem]);
  const flat = lines.flat();
  const missing = flat.findIndex((_, i) => hits[i] !== i);
  const lineIndex = lines.findIndex(
    (_, i) => lines.slice(0, i + 1).flat().length > missing,
  );
  const options = useMemo(() => {
    const choices = [...new Set(poem.lines)];
    for (const other of [
      "明月松间照，",
      "独坐幽篁里，",
      "山中相送罢，",
      "清泉石上流。",
    ])
      if (choices.length < 4 && !choices.includes(other)) choices.push(other);
    const target = poem.lines[index];
    const pool = choices.filter((s) => s !== target);
    const rest: string[] = [];
    while (rest.length < 3 && pool.length) {
      rest.push(...pool.splice(Math.floor(Math.random() * pool.length), 1));
    }
    rest.splice(Math.floor(Math.random() * 4), 0, target);
    return rest;
  }, [index, poem]);
  const cancelAudio = useRef<() => void>(() => {});
  useEffect(() => () => cancelAudio.current(), []);
  async function demo() {
    cancelAudio.current();
    let live = true;
    cancelAudio.current = () => {
      live = false;
    };
    try {
      const r = await client.poems.speech.$post({ json: { poemId: poem.id } });
      if (!live || !r.ok) throw Error();
      if (r.headers.get("content-type")?.startsWith("audio/")) {
        const blob = await r.blob();
        if (!live) return;
        const url = URL.createObjectURL(blob),
          audio = new Audio(url);
        const release = () => {
          audio.pause();
          URL.revokeObjectURL(url);
        };
        cancelAudio.current = release;
        audio.onended = release;
        await audio.play();
      } else {
        const data = await r.json();
        if (
          !live ||
          !data ||
          typeof data !== "object" ||
          !("fallbackText" in data) ||
          !window.speechSynthesis
        )
          throw Error();
        const utterance = new SpeechSynthesisUtterance(
          String(data.fallbackText),
        );
        utterance.lang = "zh-CN";
        utterance.rate = 0.8;
        cancelAudio.current = () => speechSynthesis.cancel();
        speechSynthesis.speak(utterance);
      }
    } catch {
      if (live) fail("暂时无法朗读，请稍后再试。");
    }
  }
  function reset(mode: boolean) {
    voice.cancel();
    cancelAudio.current();
    switchMode(mode);
    start(false);
    mark([]);
    append("");
    advance(0);
    reveal([]);
    miss("");
    fail("");
    finish(undefined);
    setPending(undefined);
    hints.current = 0;
    missedLines.current.clear();
    newId(uuid());
  }
  useEffect(() => {
    if (
      !useVoice ||
      !started ||
      voice.listening ||
      voice.busy ||
      voice.error ||
      busy ||
      score ||
      pending !== undefined ||
      missing < 0 ||
      revealed.includes(missing)
    )
      return;
    const timer = setTimeout(() => {
      hints.current++;
      const first = lines.slice(0, lineIndex).flat().length;
      reveal((old) => [...new Set([...old, first, missing])]);
    }, 3000);
    return () => clearTimeout(timer);
  }, [
    useVoice,
    started,
    voice.listening,
    voice.busy,
    voice.error,
    busy,
    score,
    pending,
    missing,
    hits.length,
    lineIndex,
    lines,
    revealed,
  ]);
  async function complete(accuracy: number, words?: string) {
    setPending(accuracy);
    wait(true);
    fail("");
    try {
      const response = await client.poems.complete.$post({
        json: {
          id,
          poemId: poem.id,
          mode: useVoice ? "voice" : "choice",
          accuracy,
          spoken: words,
          hintsUsed: hints.current,
        },
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      if (!("starsEarned" in result)) throw Error();
      finish({
        accuracy,
        starsEarned: result.starsEarned,
        passed: result.passed,
      });
      void cache.invalidateQueries({ queryKey: ["poems"] });
      void cache.invalidateQueries({ queryKey: ["receipts"] });
      void cache.invalidateQueries({ queryKey: ["family"] });
    } catch {
      fail("保存失败，请重试。");
    } finally {
      wait(false);
    }
  }
  async function check(words: string) {
    wait(true);
    fail("");
    try {
      const response = await client.poems.check.$post({
        json: { poemId: poem.id, spoken: words },
      });
      if (!response.ok) throw Error();
      const result = await response.json();
      mark(result.matchedIndices);
      append(words);
      if (result.passed) await complete(result.accuracy, words);
    } catch {
      fail("这段没能核对，请再读一次。");
    } finally {
      wait(false);
    }
  }
  function select(value: string) {
    if (busy) return;
    if (value !== poem.lines[index]) {
      missedLines.current.add(index);
      miss(value);
      return;
    }
    miss("");
    if (index === lines.length - 1)
      void complete((lines.length - missedLines.current.size) / lines.length);
    else advance(index + 1);
  }
  let offset = 0;
  return (
    <section className="child stack poem-practice">
      <div className="line">
        <button className="soft" onClick={back}>
          <ArrowLeft />
          选诗
        </button>
        <button
          className="soft"
          onClick={demo}
          disabled={voice.listening || voice.busy}
        >
          <Volume2 />
          听示范朗读
        </button>
      </div>
      {!score && (
        <div className="segments">
          <button
            disabled={busy || !!voice.unavailableReason}
            aria-pressed={!!useVoice}
            onClick={() => reset(true)}
          >
            <Mic />
            语音背诵
          </button>
          <button
            disabled={busy}
            aria-pressed={!useVoice}
            onClick={() => reset(false)}
          >
            <BookOpen />
            诗句接龙
          </button>
        </div>
      )}
      {!score && voice.unavailableReason && (
        <p className="tip" role="status">
          {voice.unavailableReason} 已切换到诗句接龙。
        </p>
      )}
      <div className="verse">
        <h1>{poem.title}</h1>
        <p className="muted">
          {poem.dynasty} · {poem.author}
        </p>
        {lines.map((line, i) => (
          <p
            key={i}
            className={!useVoice && index === i && !score ? "verse-active" : ""}
          >
            {line.map((ch) => {
              const n = offset++;
              const correct = useVoice
                ? hits.includes(n)
                : i < index || !!score;
              const hinted = useVoice && revealed.includes(n);
              return (
                <span
                  key={n}
                  className={correct ? "matched" : hinted ? "revealed" : ""}
                >
                  {correct || hinted || score ? ch : "·"}
                </span>
              );
            })}
          </p>
        ))}
      </div>
      {score ? (
        <div className="settlement stack" role="status">
          <h2>
            <Star />
            背诵完成 · {Math.round(score.accuracy * 100)}%
          </h2>
          <p>
            {score.starsEarned
              ? "获得 " + score.starsEarned + " 颗星"
              : score.passed
                ? "今天已获得这首诗的星星"
                : "再练一遍刚才没接上的诗句吧！"}
          </p>
          <div className="row">
            <button className="primary" onClick={back}>
              再选一首
            </button>
            <button className="soft" onClick={() => reset(!!useVoice)}>
              <RefreshCw />
              再背一次
            </button>
          </div>
        </div>
      ) : pending !== undefined ? (
        <button
          className="primary"
          disabled={busy}
          onClick={() => complete(pending, useVoice ? spoken : undefined)}
        >
          {busy ? "保存中…" : "重试保存"}
        </button>
      ) : useVoice ? (
        <>
          <button
            className="primary"
            disabled={busy || voice.busy}
            onClick={() => {
              if (voice.listening) voice.stop();
              else {
                cancelAudio.current();
                start(true);
                void voice.start();
              }
            }}
          >
            {voice.listening ? <Square /> : <Mic />}
            {voice.listening
              ? "结束这一段"
              : busy || voice.busy
                ? "正在核对…"
                : spoken
                  ? "继续背诵"
                  : "开始背诵"}
          </button>
          {voice.error && <p role="alert">{voice.error}</p>}
        </>
      ) : (
        <>
          <h2>接第 {index + 1} 句</h2>
          <div className="options verse-options">
            {options.map((o) => (
              <button
                key={o}
                disabled={busy}
                aria-pressed={wrong === o}
                className={wrong === o ? "wrong" : ""}
                onClick={() => select(o)}
              >
                {o}
              </button>
            ))}
          </div>
          {wrong && (
            <p className="tip" role="status">
              想想上一句的画面，再选一次。
            </p>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
