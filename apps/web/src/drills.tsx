import { useEffect, useState, useRef } from "react";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  RefreshCw,
  Target,
  Calculator,
  BookOpen,
  Languages,
  Undo2,
  Trash2,
  PencilLine,
} from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  listPlugins,
  generateDrill,
  submitDrill,
  useView,
  type State,
} from "./api";

const skins = ["清爽进度", "🦖 恐龙过河", "🧱 乐高拼塔"];
export function Track({ value, total }: { value: number; total: number }) {
  const [skin, pick] = useState(
    () => localStorage.getItem("zhiya-skin") || skins[0],
  );
  return (
    <div className="track">
      <div className="segments" aria-label="进度皮肤">
        {skins.map((label) => (
          <button
            key={label}
            aria-pressed={skin === label}
            onClick={() => {
              pick(label);
              localStorage.setItem("zhiya-skin", label);
            }}
          >
            {label}
          </button>
        ))}
      </div>
      {skin === skins[0] ? (
        <progress aria-label="本轮进度" value={value} max={total} />
      ) : (
        <div
          role="progressbar"
          aria-label="本轮进度"
          aria-valuemin={0}
          aria-valuenow={value}
          aria-valuemax={total}
          className={skin === skins[1] ? "river" : "blocks"}
        >
          {Array.from({ length: total }, (_, i) => (
            <span key={i} className={i < value ? "lit" : ""}>
              {skin === skins[1] && i === Math.min(total - 1, value) ? (
                "🦖"
              ) : i < value ? (
                <Check size={16} />
              ) : null}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
const names: Record<string, string> = {
  "cn.word_to_pinyin": "看词语选拼音",
  "cn.pinyin_to_word": "看拼音选词语",
  "math.calc_choice": "计算题选答案",
};
export function DrillLinks() {
  const { navigate } = useView();
  const plugins = useQuery({
    queryKey: ["plugins"],
    queryFn: listPlugins,
    staleTime: Infinity,
  });
  return (
    <section className="stack">
      <h2>
        <Target />
        互动闯关
      </h2>
      {plugins.isError && (
        <button className="soft" onClick={() => plugins.refetch()}>
          重新加载题型
        </button>
      )}
      <div className="drill-links">
        {plugins.data
          ?.filter((p) => names[p.type])
          .map((p) => {
            const Icon =
              p.subject === "数学"
                ? Calculator
                : p.type === "cn.word_to_pinyin"
                  ? Languages
                  : BookOpen;
            return (
              <button
                key={p.type}
                className={
                  "activity " +
                  (p.subject === "数学"
                    ? "blue"
                    : p.type === "cn.word_to_pinyin"
                      ? "purple"
                      : "teal")
                }
                onClick={() => navigate("drill:" + p.type)}
              >
                <Icon />
                {names[p.type]}
                <ChevronRight size={18} />
              </button>
            );
          })}
      </div>
    </section>
  );
}

type Round = Awaited<ReturnType<typeof generateDrill>>;
type Result = { selected: string; correct: boolean };
export function Drills({
  type,
  lessons,
  exit,
}: {
  type: string;
  lessons: State["chinese"];
  exit: () => void;
}) {
  const [seed, reset] = useState(() => Math.floor(Math.random() * 100000));
  const [index, move] = useState(0);
  const [round, show] = useState<Round>();
  const [feedback, setFeedback] = useState<Result>();
  const [missed, save] = useState<Round[]>([]);
  const [retry, redo] = useState<Round[]>([]);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [attempt, again] = useState(0);
  const total = retry.length || 4;
  const complete = index >= total;
  useEffect(() => {
    if (complete) return;
    let active = true;
    show(undefined);
    fail("");
    const pool = lessons.filter((u) => u.words >= 3);
    const unit = pool.length
      ? pool[(seed + index) % pool.length].id
      : undefined;
    generateDrill(type, seed + index, retry[index]?.id, unit)
      .then((q) => {
        if (active) show(q);
      })
      .catch((e) => {
        if (active) fail(e.message);
      });
    return () => {
      active = false;
    };
  }, [seed, index, type, retry, attempt, complete]);
  function next() {
    show(undefined);
    setFeedback(undefined);
    move((i) => i + 1);
  }
  useEffect(() => {
    if (feedback?.correct) {
      const timer = setTimeout(next, 450);
      return () => clearTimeout(timer);
    }
  }, [feedback]);
  async function submit(answer: string) {
    if (!round || busy || feedback) return;
    wait(true);
    fail("");
    try {
      const result = await submitDrill(round.id, answer);
      setFeedback({ correct: result.correct, selected: answer });
      if (!result.correct) save((list) => [...list, round]);
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function start(items: Round[]) {
    redo(items);
    save([]);
    move(0);
    setFeedback(undefined);
    show(undefined);
    reset((n) => n + 4);
  }
  return (
    <section className="child stack">
      <div className="line">
        <button className="soft" onClick={exit}>
          <ArrowLeft />
          回清单
        </button>
        <h2>{names[type]}</h2>
        <b>
          {Math.min(index + 1, total)} / {total}
        </b>
      </div>
      <Track total={total} value={index + Number(!!feedback)} />
      <div className="study stack round">
        {complete ? (
          <>
            <h2 role="status">
              <Check />
              本轮完成 · 答对 {total - missed.length} 题
            </h2>
            <button className="soft" onClick={() => start([])}>
              <RefreshCw />
              再来一轮
            </button>
          </>
        ) : round ? (
          <>
            <p className="stem">{round.stem}</p>
            <div className="options">
              {round.options.map((o) => {
                const selected = feedback?.selected === o;
                if (feedback && !feedback.correct && !selected) return null;
                return (
                  <button
                    key={o}
                    disabled={busy || !!feedback}
                    aria-pressed={selected}
                    className={
                      selected ? (feedback.correct ? "right" : "wrong") : ""
                    }
                    onClick={() => submit(o)}
                  >
                    {selected && feedback.correct && <Check />}
                    {o}
                  </button>
                );
              })}
            </div>
            {feedback && (
              <p className={feedback.correct ? "success" : "tip"} role="status">
                {feedback.correct
                  ? "答对了！"
                  : type === "math.calc_choice"
                    ? "再看运算符号，想一想先算哪一步。"
                    : "慢慢读一遍，留意声母、韵母和声调。"}
              </p>
            )}
            {feedback && !feedback.correct && (
              <button className="primary" onClick={next}>
                {index + 1 === total ? "完成本轮" : "下一题"}
                <ChevronRight />
              </button>
            )}
          </>
        ) : (
          !error && <p role="status">正在准备题目…</p>
        )}
        {error && (
          <>
            <p role="alert">{error}</p>
            {!round && (
              <button className="soft" onClick={() => again((n) => n + 1)}>
                重新加载
              </button>
            )}
          </>
        )}
      </div>
      <section className="sheet stack">
        <h2>
          <Target />
          本局错题集 · {missed.length} 题
        </h2>
        {missed.map((q) => (
          <p key={q.id}>{q.stem}</p>
        ))}
        {!!missed.length && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => start(missed)}
          >
            <RefreshCw />
            一键重做本轮错题
          </button>
        )}
      </section>
    </section>
  );
}

export function Scratch() {
  const board = useRef<HTMLCanvasElement>(null);
  const history = useRef<ImageData[]>([]);
  const pointer = useRef<number | null>(null);
  function pen(e: React.PointerEvent<HTMLCanvasElement>, start: boolean) {
    const canvas = e.currentTarget;
    if (!e.isPrimary || (start && pointer.current !== null)) return;
    if (start) {
      pointer.current = e.pointerId;
      canvas.setPointerCapture(e.pointerId);
    }
    if (
      pointer.current !== e.pointerId ||
      !canvas.hasPointerCapture(e.pointerId)
    )
      return;
    const bounds = canvas.getBoundingClientRect();
    const ctx = canvas.getContext("2d")!;
    const x = ((e.clientX - bounds.left) * canvas.width) / bounds.width;
    const y = ((e.clientY - bounds.top) * canvas.height) / bounds.height;
    if (start) {
      if (history.current.length === 12) history.current.shift();
      history.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
      ctx.lineCap = "round";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#253d58";
      ctx.beginPath();
      ctx.moveTo(x, y);
    }
    ctx.lineTo(x + 0.01, y);
    ctx.stroke();
  }
  return (
    <details className="scratch">
      <summary>
        <PencilLine size={19} />
        方格草稿纸
      </summary>
      <canvas
        ref={board}
        className="scratch-grid"
        width="800"
        height="440"
        aria-label="竖式草稿纸"
        onPointerDown={(e) => pen(e, true)}
        onPointerMove={(e) => pen(e, false)}
        onLostPointerCapture={() => (pointer.current = null)}
      />
      <div className="row">
        <button
          className="link"
          onClick={() => {
            const previous = history.current.pop();
            if (previous)
              board.current!.getContext("2d")!.putImageData(previous, 0, 0);
          }}
        >
          <Undo2 />
          撤销
        </button>
        <button
          className="link"
          onClick={() => {
            board.current!.getContext("2d")!.clearRect(0, 0, 800, 440);
            history.current = [];
          }}
        >
          <Trash2 />
          清空
        </button>
      </div>
    </details>
  );
}
