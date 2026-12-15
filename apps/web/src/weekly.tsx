import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { localDay, type Task, type Goal } from "./api";

function weekOf(today: string, offset: number) {
  const date = new Date(today + "T00:00:00Z");
  date.setUTCDate(
    date.getUTCDate() - ((date.getUTCDay() + 6) % 7) - offset * 7,
  );
  const start = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() + 6);
  return { start, end: date.toISOString().slice(0, 10) };
}

export function Weekly({
  today,
  goals,
  tasks,
  receipt,
}: {
  today: string;
  goals: Goal[];
  tasks: Task[];
  receipt: (id: string) => void;
}) {
  const [offset, change] = useState(0);
  const { start, end } = weekOf(today, offset);
  function during(at: number) {
    const day = localDay(at);
    return day >= start && day <= end;
  }
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const records = goals
    .flatMap((goal) =>
      goal.evidence.map((e) => {
        const task = byId.get(e.task)!;
        const correction = task.progress[e.index].correction;
        return {
          ...e,
          subject: goal.subject,
          stem: task.items[e.index].stem,
          answered: during(e.at),
          fixed:
            correction && during(correction.at) ? correction.at : undefined,
        };
      }),
    )
    .filter((e) => e.answered || e.fixed)
    .sort((a, b) => (b.fixed ?? b.at) - (a.fixed ?? a.at));
  const subjects = [...new Set(records.map((e) => e.subject))];
  return (
    <section className="stack">
      <div className="line">
        <h2>
          <CalendarDays />
          学习周报
        </h2>
        <div className="row">
          <button
            className="soft"
            aria-label="上一周"
            title="上一周"
            onClick={() => change(offset + 1)}
          >
            <ChevronLeft />
          </button>
          <span>
            {start} 至 {end.slice(5)}
          </span>
          <button
            className="soft"
            aria-label="下一周"
            title="下一周"
            disabled={!offset}
            onClick={() => change(offset - 1)}
          >
            <ChevronRight />
          </button>
        </div>
      </div>
      {!records.length && <p className="muted">这一周暂无作答或订正记录。</p>}
      {subjects.map((subject) => {
        const all = records.filter((e) => e.subject === subject);
        const attempts = all.filter((e) => e.answered);
        const correct = attempts.filter((e) => e.correct);
        return (
          <details key={subject} className="weekly">
            <summary>
              <b>{subject}</b>　
              {attempts.length
                ? "首答正确 " + correct.length + " / " + attempts.length
                : "暂无首答"}{" "}
              · 订正 {all.filter((e) => e.fixed).length} 题
            </summary>
            <p className="muted">
              独立答对新题 {correct.filter((e) => e.independent).length} 题 ·
              提示后答对 {correct.filter((e) => e.help).length} 题
            </p>
            {all.map((e) => (
              <button
                key={e.task + e.index}
                className="list-row"
                onClick={() => receipt(e.task)}
              >
                <span>
                  {e.stem}
                  <small>
                    {e.answered &&
                      localDay(e.at) +
                        " · " +
                        (!e.correct
                          ? "首答错误"
                          : e.help
                            ? "提示后答对"
                            : e.independent
                              ? "独立答对新题"
                              : "首答正确")}
                    {e.fixed && "　" + localDay(e.fixed) + " 已订正"}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </details>
        );
      })}
    </section>
  );
}
