import { useState } from "react";
import {
  Sparkles,
  ListPlus,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import {
  client,
  uuid,
  type Action,
  type Profile,
  localDay,
  type Task,
  type Goal,
} from "./api";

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
  child,
  send,
  today,
  goals,
  tasks,
  receipt,
}: {
  child: Profile;
  send: Action;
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
      <Summary
        key={child.id + start}
        cid={child.id}
        start={start}
        end={end}
        send={send}
      />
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

async function loadSummary(cid: string, start: string, end: string) {
  const response = await client.children[":cid"]["weekly-summary"].$post({
    param: { cid },
    json: { start, end },
  });
  if (!response.ok) throw Error("周报生成失败，请稍后重试。");
  return response.json();
}
function Summary({
  cid,
  start,
  end,
  send,
}: {
  cid: string;
  start: string;
  end: string;
  send: Action;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof loadSummary>>>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [sent, finish] = useState(false);
  const [key, changeKey] = useState(uuid);
  const [excluded, exclude] = useState<number[]>([]);
  const selected = data?.draft.filter((_, i) => !excluded.includes(i)) ?? [];
  async function run() {
    if (busy || sent) return;
    wait(true);
    fail("");
    try {
      if (!data) setData(await loadSummary(cid, start, end));
      else {
        const items = selected.map(({ title, reason, ...item }) => item);
        await send("plan", { child: cid, key, items });
        finish(true);
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="stack">
      {!data ? (
        <button className="primary" disabled={busy} onClick={run}>
          <Sparkles />
          {busy ? "正在整理本周学情…" : "生成 30 秒学情总结"}
        </button>
      ) : (
        <>
          <div className="weekly-summary stack">
            <div className="line">
              <h3>本周小结</h3>
              <small>{data.via === "ai" ? "AI 总结" : "本地总结"}</small>
            </div>
            <p>
              <b>亮点　</b>
              {data.highlights}
            </p>
            <p>
              <b>诊断　</b>
              {data.diagnosis}
            </p>
            <p className="muted">
              粗心或审题失误 {data.stats.careless} 次 · 方法或概念待巩固{" "}
              {data.stats.method} 次
            </p>
            <p>
              <b>建议　</b>
              {data.advice}
            </p>
          </div>
          <h3>今日巩固建议</h3>
          {!data.draft.length && <p>暂时没有需要巩固的内容。</p>}
          {data.draft.map((item, i) => (
            <label className="pick" key={item.unit + i}>
              <input
                type="checkbox"
                checked={!excluded.includes(i)}
                disabled={busy || sent}
                onChange={(e) => {
                  exclude(
                    e.target.checked
                      ? excluded.filter((index) => index !== i)
                      : [...excluded, i],
                  );
                  changeKey(uuid());
                }}
              />
              <div>
                {item.title}
                <p className="muted">{item.reason}</p>
              </div>
              <b>{item.count} 题</b>
            </label>
          ))}
          {sent ? (
            <p className="tip" role="status">
              已发送 {selected.length} 项到今日伴学清单
            </p>
          ) : (
            <button
              className="primary"
              disabled={busy || !selected.length}
              onClick={run}
            >
              <ListPlus />
              {busy
                ? "正在发送…"
                : "发送到今日清单 · " + selected.length + " 项"}
            </button>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
