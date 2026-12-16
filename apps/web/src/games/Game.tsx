import { useState, useEffect, useRef } from "react";
import {
  gameNames,
  gameMode,
  drillType,
  drillNames,
  type GameMode,
  type DrillType,
} from "@zhiya/shared";
import {
  ArrowLeft,
  RefreshCw,
  Volume2,
  VolumeX,
  Check,
  Star,
  Target,
} from "lucide-react";
import {
  cache,
  batchDrill,
  submitDrill,
  generateDrill,
  type Task,
} from "../api";
import { muted, enableSound, play, toggleMute } from "./sound";
import { Stage } from "./Stage";
import { MatchPairs, type Board, type Feedback } from "./MatchPairs";
type GameProps = { task?: Task; exit: () => void };
export function Drills({ type, ...props }: GameProps & { type: string }) {
  const plugin = drillType.safeParse(type);
  if (!plugin.success)
    return (
      <section className="child stack">
        <p role="alert">这个闯关题型暂不可用。</p>
        <button className="soft" onClick={props.exit}>
          <ArrowLeft />
          回清单
        </button>
      </section>
    );
  return <Game plugin={plugin.data} {...props} />;
}

function refreshProgress() {
  void cache.invalidateQueries({ queryKey: ["receipts"] });
  void cache.invalidateQueries({ queryKey: ["family"] });
}

function Game({ plugin, task, exit }: GameProps & { plugin: DrillType }) {
  const pending = useRef<ReturnType<typeof submitDrill> | null>(null);
  const [mode, setMode] = useState<GameMode>(
    () =>
      task?.gameMode ??
      gameMode.safeParse(localStorage.getItem("zhiya-game")).data ??
      "dino_bridge",
  );
  const [silent, mute] = useState(muted);
  const [board, show] = useState<Board>();
  const [feedback, mark] = useState<Feedback>();
  const [tip, setTip] = useState("");
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [run, start] = useState<{
    seed: number;
    assignment?: Task;
    redo?: string[];
  }>(() => ({ seed: Math.floor(Math.random() * 100000), assignment: task }));
  const [finished, finish] = useState(false);
  const [stars, award] = useState(0);
  const [reload, again] = useState(0);
  const matched = board?.items.filter((item) => item.matched).length ?? 0;
  const total = board?.items.length ?? 4;
  const missed = board?.items.filter((q) => q.missedId) ?? [];
  const index = board?.items.findIndex((q) => !q.matched) ?? 0;
  const active = feedback?.index ?? index;
  const question = board?.items[active];
  const pairs = mode === "match_pairs";
  const locked = busy || !!feedback;
  // 切换轮次或离开时再同步，离开时仍在提交则等服务端写完。
  useEffect(
    () => () => {
      if (pending.current)
        void pending.current.then(refreshProgress, refreshProgress);
      else refreshProgress();
    },
    [run],
  );
  useEffect(() => {
    let live = true;
    async function load() {
      if (run.redo) {
        const items = await Promise.all(
          run.redo.map(async (id) => {
            const item = await generateDrill(plugin, run.seed, id);
            return { ...item, matched: undefined, missedId: undefined };
          }),
        );
        return { items, answers: [] };
      }
      return batchDrill(plugin, run.seed, run.assignment);
    }
    load()
      .then((data) => {
        if (live) {
          show(data);
          award(data.items.filter((i) => i.matched).length);
        }
      })
      .catch((e) => {
        if (live) fail(e.message);
      });
    return () => {
      live = false;
    };
  }, [run, reload, plugin]);
  useEffect(() => {
    if (!feedback) return;
    if (!feedback.correct && !pairs) return;
    const timer = setTimeout(
      () => {
        mark(undefined);
        if (matched === total) {
          finish(true);
          play("finish");
        } else if (feedback.correct) setTip("");
      },
      feedback.correct ? 450 : 600,
    );
    return () => clearTimeout(timer);
  }, [feedback, pairs, matched, total]);
  async function answer(i: number, value: string) {
    if (!board || locked) return;
    enableSound();
    const item = board.items[i];
    wait(true);
    fail("");
    setTip("");
    try {
      pending.current = submitDrill(item.id, value);
      const result = await pending.current;
      const updated = { ...item };
      if (result.correct) updated.matched = value;
      else {
        updated.missedId ??= item.id;
        if (result.game?.retryId) updated.id = result.game.retryId;
        else updated.id = (await generateDrill(plugin, run.seed, item.id)).id;
      }
      show({
        ...board,
        items: board.items.map((q, j) => (i === j ? updated : q)),
      });
      mark({
        index: i,
        answer: value,
        correct: result.correct,
        solution: result.answer,
      });
      setTip(result.briefTip);
      award(result.game?.stars ?? 0);
      play(
        !result.correct
          ? "wrong"
          : pairs || mode === "lego_tower"
            ? "place"
            : "right",
      );
    } catch (e) {
      fail((e as Error).message);
    } finally {
      pending.current = null;
      wait(false);
    }
  }
  function restart(redo?: string[]) {
    if (redo && pairs) setMode("dino_bridge");
    show(undefined);
    mark(undefined);
    setTip("");
    fail("");
    finish(false);
    award(0);
    start({ seed: run.seed + 17, redo });
  }
  return (
    <section className="child stack game">
      <div className="line game-head">
        <button className="soft" onClick={exit}>
          <ArrowLeft />
          回清单
        </button>
        <h2>{drillNames[plugin]}</h2>
        <button
          className="soft"
          aria-label="静音"
          title={silent ? "开启音效" : "静音"}
          aria-pressed={silent}
          onClick={() => mute(toggleMute())}
        >
          {silent ? <VolumeX /> : <Volume2 />}
        </button>
      </div>
      {!finished && (
        <div className="segments modes" aria-label="闯关玩法">
          {gameMode.options.map((m) => (
            <button
              key={m}
              disabled={
                busy ||
                !!feedback?.correct ||
                (m === "match_pairs" && !!run.redo)
              }
              aria-pressed={mode === m}
              onClick={() => {
                mark(undefined);
                setTip("");
                setMode(m);
                localStorage.setItem("zhiya-game", m);
              }}
            >
              {gameNames[m]}
            </button>
          ))}
        </div>
      )}
      {board && (
        <>
          {(mode !== "bubble_pop" || finished) && (
            <Stage
              mode={mode}
              total={total}
              value={matched}
              wrong={!!feedback && !feedback.correct}
            />
          )}
          {finished ? (
            <div className="settlement stack">
              <h2 role="status">
                <Star />
                本轮完成 ·{" "}
                {mode === "bubble_pop"
                  ? "泡泡全破啦！"
                  : mode === "lego_tower"
                    ? "积木塔完工了！"
                    : "顺利到岸！"}
              </h2>
              <p>
                首答正确 {total - missed.length} / {total} 题
                {!run.redo && " · 获得 " + stars + " 颗星"}
              </p>
              <div className="row">
                {!!missed.length && (
                  <button
                    className="primary"
                    onClick={() => restart(missed.map((q) => q.missedId!))}
                  >
                    <RefreshCw />
                    一键重做本轮错题
                  </button>
                )}
                <button className="soft" onClick={() => restart()}>
                  <RefreshCw />
                  再来一轮
                </button>
              </div>
            </div>
          ) : (
            <div className="round stack">
              <div className="line">
                <h2 className="stem">
                  {pairs ? (
                    <span
                      role="status"
                      className={
                        tip && !feedback?.correct
                          ? "pair-prompt pair-hint"
                          : "pair-prompt"
                      }
                    >
                      {tip || "找出对应的一对"}
                    </span>
                  ) : (
                    question?.stem
                  )}
                </h2>
                <span className="pill amber">
                  <Star />
                  {matched} / {total}
                </span>
              </div>
              {pairs ? (
                <MatchPairs
                  board={board}
                  feedback={feedback}
                  disabled={locked}
                  submit={answer}
                />
              ) : (
                question && (
                  <div
                    className={
                      "options" + (mode === "bubble_pop" ? " bubbles" : "")
                    }
                  >
                    {question.options.map((o) => {
                      const selected = feedback?.answer === o;
                      const right =
                        feedback &&
                        (feedback.correct ? selected : o === feedback.solution);
                      return (
                        <button
                          key={o}
                          disabled={locked}
                          aria-pressed={selected}
                          className={right ? "right" : selected ? "wrong" : ""}
                          onClick={() => answer(active, o)}
                        >
                          <span>{o}</span>
                          {right && <Check aria-label="正确项" />}
                        </button>
                      );
                    })}
                  </div>
                )
              )}
              {!pairs && tip && (
                <div
                  className={"line " + (feedback?.correct ? "success" : "tip")}
                  role="status"
                >
                  <span>{tip}</span>
                  {!pairs && feedback && !feedback.correct && (
                    <button
                      className="primary"
                      onClick={() => {
                        mark(undefined);
                        setTip("");
                      }}
                    >
                      再试一次
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {!!missed.length && (
            <section className="round-errors">
              <h2>
                <Target />
                本局错题集 · {missed.length} 题
              </h2>
              {missed.map((q) => (
                <p key={q.missedId}>{q.stem}</p>
              ))}
            </section>
          )}
        </>
      )}
      {!board && !error && <p role="status">正在准备题目…</p>}
      {error && <p role="alert">{error}</p>}
      {error && !board && (
        <button
          className="soft"
          onClick={() => {
            fail("");
            again((v) => v + 1);
          }}
        >
          重新加载
        </button>
      )}
    </section>
  );
}
