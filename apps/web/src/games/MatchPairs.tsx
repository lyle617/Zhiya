import { useState } from "react";
import type { batchDrill } from "../api";
export type Board = Awaited<ReturnType<typeof batchDrill>>;
export type Feedback = {
  index: number;
  answer: string;
  correct: boolean;
  solution: string;
};
export function MatchPairs({
  board,
  feedback,
  disabled,
  submit,
}: {
  board: Board;
  feedback?: Feedback;
  disabled: boolean;
  submit: (index: number, answer: string) => void;
}) {
  const [left, pick] = useState<number>(),
    [right, choose] = useState<string>();
  const solved = new Set(board.items.map((item) => item.matched));
  function select(index?: number, answer?: string) {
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
    <div className="pair-board">
      <div>
        {board.items.map((q, i) => (
          <button
            key={i}
            className={style(i === left, feedback?.index === i, !!q.matched)}
            disabled={disabled || !!q.matched}
            aria-pressed={left === i}
            onClick={() => select(left === i ? undefined : i, right)}
          >
            {q.stem.replace(
              /^选出「?\s*|」?的拼音$| 对应的字词$|＝□$|＝（商和余数）$/g,
              "",
            )}
          </button>
        ))}
      </div>
      <div>
        {board.answers.map((answer) => (
          <button
            key={answer}
            className={style(
              answer === right,
              feedback?.answer === answer,
              solved.has(answer),
            )}
            disabled={disabled || solved.has(answer)}
            aria-pressed={right === answer}
            onClick={() => select(left, right === answer ? undefined : answer)}
          >
            {answer}
          </button>
        ))}
      </div>
    </div>
  );
}
