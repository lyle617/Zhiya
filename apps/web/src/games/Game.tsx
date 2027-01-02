import { useState, useEffect, useRef, type PointerEvent } from "react";
import "../workbench.css";
import {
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
  Gamepad2,
  X,
  Trophy,
  Sparkles,
  Ear,
  Square,
  Hand,
} from "lucide-react";
import {
  cache,
  batchDrill,
  submitDrill,
  generateDrill,
  type Task,
  type State,
  type Profile,
} from "../api";
import { muted, enableSound, play, toggleMute } from "./sound";
import { Playfield } from "./Playfield";
import { RewardBurst } from "./RewardBurst";
import { Buddy } from "./IslandMap";
import { GameShelf, titleOf } from "./GameShelf";
import { Adventures } from "./Adventures";
import { MatchPairs, type Board, type Feedback } from "./MatchPairs";
type GameProps = {
  player: Profile;
  islands: State["islands"];
  task?: Task;
  initialMode?: string;
  exit: () => void;
};
const endings: Record<GameMode, string> = {
  space_launch: "星际探险成功！",
  fishing: "小鱼全上钩啦！",
  memory_flip: "所有卡片都找齐啦！",
  dino_bridge: "小恐龙到岸啦！",
  lego_tower: "彩虹塔完工啦！",
  match_pairs: "好朋友都牵手啦！",
  bubble_pop: "泡泡全破啦！",
};
const directions: Record<GameMode, string> = {
  fishing: "点一下带着答案的小鱼，再点收竿。",
  space_launch: "选好答案星球，再点发射。",
  memory_flip: "先记住卡片的位置，翻过来后，左右各选一张。忘了可以再看一眼。",
  dino_bridge: "点对答案，帮小恐龙跳到下一块石头上。",
  lego_tower: "把答案积木拖到塔上，也可以点一下。",
  bubble_pop: "找出答案，戳破它的泡泡。",
  match_pairs: "左边和右边各点一张，把好朋友连起来。",
};

function Question({
  stem,
  plugin,
  pairs,
}: {
  stem: string;
  plugin: DrillType;
  pairs: boolean;
}) {
  if (pairs)
    return (
      <span className="pair-prompt">
        {plugin === "math.calc_choice" ? "算式找答案" : "拼音和词语配一对"}
      </span>
    );

  const word = stem.match(/^选出「(.+)」的拼音$/);
  const pinyin = stem.match(/^选出 (.+) 对应的字词$/);
  if (word || pinyin) {
    return (
      <>
        <span className="question-task">
          {word ? "选出它的拼音" : "选出对应的词语"}
        </span>
        <strong className="question-focus">{word?.[1] ?? pinyin?.[1]}</strong>
      </>
    );
  }
  if (stem.endsWith("＝□")) {
    return (
      <strong className="question-math">
        {stem
          .slice(0, -1)
          .split(/([+＋−－×÷＝-])/)
          .map((part, i) =>
            i % 2 ? (
              <span className="question-sign" key={i}>
                {part}
              </span>
            ) : (
              part
            ),
          )}
        <span className="question-blank">□</span>
      </strong>
    );
  }
  return <strong className="question-focus">{stem}</strong>;
}

function Listen({ text }: { text: string }) {
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);
  function stop() {
    if (utterance.current) {
      utterance.current.onend = null;
      utterance.current.onerror = null;
      utterance.current = null;
      speechSynthesis.cancel();
    }
  }
  useEffect(() => {
    setReading(false);
    setFailed(false);
    return stop;
  }, [text]);
  if (!window.speechSynthesis) return null;
  return (
    <>
      <button
        className="soft game-listen"
        aria-pressed={reading}
        onClick={() => {
          if (reading) {
            stop();
            setReading(false);
            return;
          }
          const speech = new SpeechSynthesisUtterance(text);
          utterance.current = speech;
          speech.lang = "zh-CN";
          speech.rate = 0.85;
          speech.onend = () => setReading(false);
          speech.onerror = () => {
            setReading(false);
            setFailed(true);
          };
          setReading(true);
          setFailed(false);
          speechSynthesis.speak(speech);
        }}
      >
        {reading ? <Square size={20} /> : <Ear size={21} />}
        {reading ? "停止" : "听一听"}
      </button>
      {failed && <span role="status">暂时读不了</span>}
    </>
  );
}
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

function Game({
  player,
  islands,
  plugin,
  task,
  exit,
  initialMode,
}: GameProps & { plugin: DrillType }) {
  const chooser = useRef<HTMLDialogElement>(null);
  const pending = useRef<ReturnType<typeof submitDrill> | null>(null);
  const [mode, setMode] = useState<GameMode>(
    () =>
      task?.gameMode ??
      gameMode.safeParse(initialMode).data ??
      gameMode.safeParse(localStorage.getItem("zhiya-game")).data ??
      "dino_bridge",
  );
  const [silent, mute] = useState(muted);
  const progress = islands.find((p) => p.subject === plugin && p.mode === mode);
  const [levels, setLevels] = useState(() =>
    Object.fromEntries(
      islands.filter((i) => i.subject === plugin).map((i) => [i.mode, i]),
    ),
  );
  const currentLevel = levels[mode];
  const [nextCount, setNextCount] = useState<number>();
  const [board, show] = useState<Board>();
  const [feedback, mark] = useState<Feedback>();
  const [tip, setTip] = useState("");
  const drag = useRef<
    { x: number; y: number; pointer: number; moving: boolean } | undefined
  >(undefined);
  const skipClick = useRef(false);
  const stack = useRef<HTMLDivElement>(null);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [run, start] = useState<{
    count: number;
    seed: number;
    assignment?: Task;
    redo?: string[];
  }>(() => ({
    seed: Math.floor(Math.random() * 100000),
    assignment: task,
    count: progress?.nextCount ?? 4,
  }));
  const [finished, finish] = useState(false);
  const [stars, award] = useState(0);
  const [reload, again] = useState(0);
  const matched = board?.items.filter((item) => item.matched).length ?? 0;
  const total = board?.items.length ?? 4;
  const missed = board?.items.filter((q) => q.missedId) ?? [];
  const index = board?.items.findIndex((q) => !q.matched) ?? 0;
  const active = feedback?.index ?? index;
  const question = board?.items[active];
  const pairs = mode === "match_pairs" || mode === "memory_flip";
  const adventure = mode === "space_launch" || mode === "fishing";
  const spoken =
    !pairs && plugin === "math.calc_choice"
      ? question?.stem
          .replace(/[+＋]/g, "加")
          .replace(/[－−-]/g, "减")
          .replaceAll("×", "乘以")
          .replaceAll("÷", "除以")
          .replace("＝□", "等于多少？")
          .replace("＝（商和余数）", "商和余数是多少？")
      : drillNames[plugin];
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
      return batchDrill(plugin, run.seed, run.assignment, run.count);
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
    if (!feedback?.correct) return;
    const timer = setTimeout(
      () => {
        mark(undefined);
        if (matched === total) {
          finish(true);
          play("finish");
        } else setTip("");
      },
      adventure ? 1050 : 780,
    );
    return () => clearTimeout(timer);
  }, [feedback, adventure, matched, total]);
  async function answer(i: number, value: string) {
    if (!board || locked || pending.current || board.items[i]?.matched) return;
    enableSound();
    const item = board.items[i];
    wait(true);
    fail("");
    setTip("");
    try {
      pending.current = submitDrill(item.id, value, mode);
      const result = await pending.current;
      if (result.game?.complete) setNextCount(result.game.nextCount);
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
      const arithmetic = item.stem.match(/^(\d+)([+＋−－-])(\d+)＝□$/);
      if (result.errorTag === "math.carry" && arithmetic) {
        setTip(
          /[+＋]/.test(arithmetic[2])
            ? "个位满十，向十位进一。"
            : "个位不够减，向十位借一。",
        );
      } else {
        setTip(result.briefTip);
      }
      award(result.game?.stars ?? 0);
      play(
        !result.correct
          ? "wrong"
          : mode === "fishing"
            ? "splash"
            : mode === "lego_tower"
              ? "knock"
              : mode === "bubble_pop"
                ? "pop"
                : mode === "space_launch"
                  ? "launch"
                  : pairs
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
  function dragBrick(event: PointerEvent<HTMLButtonElement>, option: string) {
    if (mode !== "lego_tower") return;
    const button = event.currentTarget;
    if (event.type === "pointerdown") {
      if (locked || !event.isPrimary || event.button !== 0) return;
      skipClick.current = false;
      button.setPointerCapture(event.pointerId);
      drag.current = {
        x: event.clientX,
        y: event.clientY,
        pointer: event.pointerId,
        moving: false,
      };
      return;
    }
    const start = drag.current;
    if (!start || event.pointerId !== start.pointer) return;
    const x = event.clientX - start.x,
      y = event.clientY - start.y;
    const rect = stack.current!.getBoundingClientRect();
    const over =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (event.type === "pointermove") {
      if (!start.moving && Math.hypot(x, y) < 10) return;
      start.moving = true;
      button.classList.add("is-dragging");
      button.style.translate = x + "px " + y + "px";
      stack.current!.classList.toggle("drop-target", over);
      return;
    }
    drag.current = undefined;
    button.classList.remove("is-dragging");
    button.style.removeProperty("translate");
    stack.current!.classList.remove("drop-target");
    skipClick.current = start.moving;
    if (event.type === "pointerup" && start.moving && over)
      void answer(active, option);
  }
  function restart(redo?: string[], nextMode = mode) {
    if (nextCount)
      setLevels((prev) => ({
        ...prev,
        [mode]: {
          mode,
          subject: plugin,
          clears: (currentLevel?.clears ?? 0) + 1,
          nextCount,
        },
      }));
    const count =
      nextMode === mode && nextCount
        ? nextCount
        : (levels[nextMode]?.nextCount ?? 4);
    setNextCount(undefined);
    if (redo && pairs) setMode("dino_bridge");
    show(undefined);
    mark(undefined);
    setTip("");
    fail("");
    finish(false);
    award(0);
    start({ seed: run.seed + 17, redo, count });
  }
  return (
    <section className="child stack game" data-mode={mode}>
      <div className="line game-head">
        <button className="soft" onClick={exit}>
          <ArrowLeft />
          回清单
        </button>
        <h2>{titleOf(mode)}</h2>
        <button
          className="soft"
          disabled={locked}
          onClick={() => chooser.current?.showModal()}
        >
          <Gamepad2 />
          换玩法
        </button>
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
      <dialog className="game-chooser" ref={chooser} aria-label="换玩法">
        <div className="line">
          <h2>{drillNames[plugin]}</h2>
          <button
            className="soft"
            aria-label="关闭"
            onClick={() => chooser.current?.close()}
          >
            <X />
          </button>
        </div>
        <GameShelf
          current={mode}
          redo={!!run.redo}
          choose={(next) => {
            setMode(next);
            if (finished) restart(undefined, next);
            localStorage.setItem("zhiya-game", next);
            chooser.current?.close();
          }}
        />
      </dialog>
      {board && (
        <>
          <div
            className="star-trail"
            aria-label={`已完成 ${matched} / ${total}`}
          >
            <b>
              {run.redo
                ? "再练"
                : "第 " + ((currentLevel?.clears ?? 0) + 1) + " 关"}
            </b>
            {board.items.map((item, i) => (
              <Star
                key={i}
                className={item.matched ? "lit" : ""}
                fill="currentColor"
                aria-hidden
              />
            ))}
          </div>
          {finished ? (
            <div className="settlement stack">
              <div className="prize-rain" aria-hidden>
                {Array.from({ length: 26 }, (_, i) => (
                  <i
                    key={i}
                    style={{
                      left: ((i * 37) % 100) + "%",
                      animationDelay: (i % 9) * 0.087 + "s",
                      background: ["#ff755f", "#2eb88e", "#6895fa", "#f6bc27"][
                        i % 4
                      ],
                    }}
                  />
                ))}
              </div>
              <div className="island-prize">
                <Buddy id={player.id} stars={player.starsCount} />
                <Trophy className="game-trophy" size={64} fill="#ffcf45" />
              </div>
              <h2 role="status">{endings[mode]}</h2>
              <Listen
                text={
                  endings[mode] +
                  "你完成了" +
                  total +
                  "道题！" +
                  (missed.length
                    ? "再练一次刚才的错题吧。"
                    : "全部一次答对了！")
                }
              />
              <p>
                首答正确 {total - missed.length} / {total} 题
                {!run.redo && " · 获得 " + stars + " 颗星"}
              </p>
              <div className="settlement-actions">
                <button className="primary settlement-back" onClick={exit}>
                  <ArrowLeft />
                  回到今日清单
                </button>
                <div className="row settlement-secondary">
                  {!!missed.length && (
                    <button
                      className="soft"
                      onClick={() => restart(missed.map((q) => q.missedId!))}
                    >
                      <RefreshCw />
                      再练错题
                    </button>
                  )}
                  <button className="soft" onClick={() => restart()}>
                    <RefreshCw />
                    {nextCount ? "下一关 · " + nextCount + " 题" : "再来一轮"}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="round stack">
              {(pairs || mode === "bubble_pop") && (
                <RewardBurst feedback={feedback} />
              )}
              <div className="question-board">
                <h2 className="stem" aria-live="polite" aria-atomic="true">
                  <Question
                    stem={question?.stem ?? ""}
                    plugin={plugin}
                    pairs={pairs}
                  />
                </h2>
                <Listen
                  key={mode + active + !!feedback}
                  text={
                    feedback && !feedback.correct
                      ? tip + "，再试一次。"
                      : directions[mode] + spoken
                  }
                />
              </div>
              {(mode === "dino_bridge" || mode === "lego_tower") && (
                <div ref={stack} className="tower-target">
                  <Playfield
                    key={mode}
                    mode={mode}
                    total={total}
                    value={matched}
                    wrong={!!feedback && !feedback.correct}
                  />
                  {mode === "lego_tower" && !matched && !busy && !feedback && (
                    <Hand
                      aria-hidden
                      className="brick-hand"
                      size={38}
                      fill="#fff8dc"
                    />
                  )}
                </div>
              )}
              {adventure ? (
                <Adventures
                  mode={mode}
                  board={board}
                  feedback={feedback}
                  disabled={locked}
                  submit={answer}
                />
              ) : pairs ? (
                <MatchPairs
                  key={mode}
                  memory={mode === "memory_flip"}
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
                          onPointerDown={(e) => dragBrick(e, o)}
                          onPointerMove={(e) => dragBrick(e, o)}
                          onPointerUp={(e) => dragBrick(e, o)}
                          onPointerCancel={(e) => dragBrick(e, o)}
                          onClick={(e) => {
                            if (
                              mode === "lego_tower" &&
                              e.detail &&
                              skipClick.current
                            )
                              return;
                            void answer(active, o);
                          }}
                        >
                          <span>{o}</span>
                          {right && <Check aria-label="正确项" />}
                          {selected && !right && <X aria-label="再想想" />}
                        </button>
                      );
                    })}
                  </div>
                )
              )}
              {feedback?.correct && (
                <div className="game-cheer" role="status" key={matched}>
                  <Sparkles />
                  {matched === total
                    ? "成功啦！"
                    : board.items[feedback.index].missedId
                      ? "这次对啦！"
                      : "答对啦！"}
                </div>
              )}
              {feedback && !feedback.correct && (
                <div className="line tip" role="status">
                  <span>{tip || "仔细看一看，再试一次。"}</span>
                  <button
                    className="primary"
                    onClick={() => {
                      mark(undefined);
                      setTip("");
                    }}
                  >
                    再试一次
                  </button>
                </div>
              )}
            </div>
          )}
          {finished && !!missed.length && (
            <section className="round-errors">
              <h2>
                <Target />
                本局错题集 · {missed.length} 题
              </h2>
              {missed.map((q) => (
                <p key={q.missedId}>
                  {q.stem.endsWith("□") ? q.stem.slice(0, -1) : q.stem + "　"}
                  <b>{q.matched}</b>
                </p>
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
