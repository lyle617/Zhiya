import { useState } from "react";
import { Check, Eye, RotateCw, HelpCircle, X } from "lucide-react";
import type { batchDrill } from "../api";
export type Board = Awaited<ReturnType<typeof batchDrill>>;
export type Feedback = {
  index: number;
  answer: string;
  correct: boolean;
  solution: string;
};
export function MatchPairs({
  memory = false,
  board,
  feedback,
  disabled,
  submit,
}: {
  memory?: boolean;
  board: Board;
  feedback?: Feedback;
  disabled: boolean;
  submit: (index: number, answer: string) => void;
}) {
  const [left, pick] = useState<number>(),
    [right, choose] = useState<string>();
  const [peek, setPeek] = useState(memory);
  const solved = new Set(board.items.map((item) => item.matched));
  function select(index?: number, answer?: string) {
    setPeek(false);
    if (index !== undefined && answer !== undefined) {
      pick(undefined);
      choose(undefined);
      submit(index, answer);
    } else {
      pick(index);
      choose(answer);
    }
  }
  function style(selected: boolean, hit: boolean, done: boolean) {
    if (hit) return feedback?.correct ? "paired" : "mismatch";
    if (done) return "cleared";
    return selected ? "chosen" : "";
  }
  return (
    <>
      {memory && (
        <button
          className={peek ? "primary peek" : "soft peek"}
          disabled={disabled}
          onClick={() => {
            pick(undefined);
            choose(undefined);
            setPeek(!peek);
          }}
        >
          {peek ? (
            <>
              <RotateCw />
              记好啦，翻过来
            </>
          ) : (
            <>
              <Eye />
              再看一眼
            </>
          )}
        </button>
      )}
      <div className={"pair-board" + (memory ? " memory" : "")}>
        <svg
          className="pair-threads"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden
        >
          {board.items.map((item, i) => {
            if (!item.matched) return null;
            const y = ((i + 0.5) * 100) / board.items.length;
            const end =
              ((board.answers.indexOf(item.matched) + 0.5) * 100) /
              board.answers.length;
            return (
              <path
                key={item.id}
                d={`M0 ${y} C45 ${y} 55 ${end} 100 ${end}`}
                stroke={["#21765d", "#ba5342", "#335ec8", "#9463b0"][i % 4]}
                vectorEffect="non-scaling-stroke"
                fill="none"
                strokeWidth="4"
              />
            );
          })}
        </svg>
        <div>
          {board.items.map((q, i) => (
            <button
              key={i}
              className={style(i === left, feedback?.index === i, !!q.matched)}
              disabled={disabled || !!q.matched}
              aria-pressed={left === i}
              onClick={() => select(left === i ? undefined : i, right)}
            >
              {memory &&
              !peek &&
              !q.matched &&
              left !== i &&
              feedback?.index !== i ? (
                <HelpCircle aria-label={`第${i + 1}张题卡`} />
              ) : (
                q.stem.replace(
                  /^选出「?\s*|」?的拼音$| 对应的字词$|＝□$|＝（商和余数）$/g,
                  "",
                )
              )}
              {q.matched && <Check size={18} aria-label="已配对" />}
              {feedback?.index === i && !feedback.correct && (
                <X size={18} aria-label="再想想" />
              )}
            </button>
          ))}
        </div>
        <div>
          {board.answers.map((answer, i) => (
            <button
              key={answer}
              className={style(
                answer === right,
                feedback?.answer === answer,
                solved.has(answer),
              )}
              disabled={disabled || solved.has(answer)}
              aria-pressed={right === answer}
              onClick={() =>
                select(left, right === answer ? undefined : answer)
              }
            >
              {memory &&
              !peek &&
              !solved.has(answer) &&
              right !== answer &&
              feedback?.answer !== answer ? (
                <HelpCircle aria-label={`第${i + 1}张答案卡`} />
              ) : (
                answer
              )}
              {solved.has(answer) && <Check size={18} aria-label="已配对" />}
              {feedback?.answer === answer && !feedback.correct && (
                <X size={18} aria-label="再想想" />
              )}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
