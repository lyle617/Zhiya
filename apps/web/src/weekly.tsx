import { useEffect, useState } from "react";
import {
  Sparkles,
  ListPlus,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  BookOpen,
  CheckCircle2,
  AlertCircle,
} from "lucide-react";
import {
  cache,
  client,
  uuid,
  type Action,
  type Profile,
  localDay,
  type Task,
  type Goal,
  type State,
} from "./api";
import {
  buildClientWeeklyReport,
  consumeWeeklyReturnScroll,
  formatWeekRange,
  markWeeklyReturnScroll,
  readWeeklyUiState,
  updateWeeklyUiState,
  type CachedSummaryEntry,
  type ClientWeeklyRecord,
  type ExtendedTask,
  type RecitationRecord,
} from "./weekly-data";
import "./weekly.css";

async function loadSummary(cid: string, start: string, end: string) {
  const response = await client.children[":cid"]["weekly-summary"].$post({
    param: { cid },
    json: { start, end },
  });
  if (!response.ok) throw Error("周报生成失败，请稍后重试。");
  return response.json();
}

type SummaryResponse = Awaited<ReturnType<typeof loadSummary>>;

function recordStatusText(record: ClientWeeklyRecord) {
  const parts: string[] = [];
  if (record.answered) {
    if (!record.correct) {
      parts.push(record.help === null ? "纸面首答错误" : "首答错误");
    } else if (record.help === null) {
      parts.push("纸面答对（独立性待确认）");
    } else if (record.help === true) {
      parts.push("提示后答对");
    } else if (record.independent) {
      parts.push("独立答对新题");
    } else {
      parts.push("重复题答对（未计入新题）");
    }
  }
  if (record.crossWeekFixed && record.fixedInWeekAt) {
    parts.push(
      `${localDay(record.at)} 错题 · ${localDay(record.fixedInWeekAt)} 跨周订正`,
    );
  } else if (record.fixedInWeekAt) {
    parts.push(`${localDay(record.fixedInWeekAt)} 已订正`);
  } else if (record.fixedLaterAt) {
    parts.push(`后续已于 ${localDay(record.fixedLaterAt)} 订正`);
  } else if (record.pending) {
    parts.push("待订正");
  }
  return parts.join(" · ");
}

export function Weekly({
  child,
  send,
  today,
  goals,
  tasks,
  recitations,
  receipt,
}: {
  child: Profile;
  send: Action;
  today: string;
  goals: Goal[];
  tasks: Task[];
  recitations?: RecitationRecord[];
  receipt: (id: string) => void;
}) {
  const [ui, setUi] = useState(() =>
    readWeeklyUiState<SummaryResponse>(child.id),
  );

  useEffect(() => {
    setUi(readWeeklyUiState<SummaryResponse>(child.id));
    const returnY = consumeWeeklyReturnScroll(child.id);
    if (returnY !== null && typeof window !== "undefined") {
      const frame = window.requestAnimationFrame(() => {
        window.scrollTo(0, returnY);
      });
      return () => window.cancelAnimationFrame(frame);
    }
  }, [child.id]);

  const cachedHistory = cache.getQueryData<{
    recitations?: RecitationRecord[];
  }>(["receipts", "parent", child.id, true]);
  const allRecitations = recitations ?? cachedHistory?.recitations ?? [];

  const offset = ui.offset;
  const report = buildClientWeeklyReport({
    tasks: tasks as ExtendedTask[],
    goals,
    recitations: allRecitations,
    today,
    offset,
  });
  const { start, end } = report.range;
  const isHistorical = offset > 0;
  const openSubjects = ui.openSubjects[start] ?? [];
  const summaryEntry = ui.summaries[start];

  function changeOffset(nextOffset: number) {
    const clamped = Math.max(0, nextOffset);
    setUi(
      updateWeeklyUiState<SummaryResponse>(child.id, (prev) => ({
        ...prev,
        offset: clamped,
      })),
    );
  }

  function setSubjectOpen(subject: string, isOpen: boolean) {
    setUi(
      updateWeeklyUiState<SummaryResponse>(child.id, (prev) => {
        const current = prev.openSubjects[start] ?? [];
        const has = current.includes(subject);
        if (has === isOpen) return prev;
        const nextList = isOpen
          ? [...current, subject]
          : current.filter((item) => item !== subject);
        return {
          ...prev,
          openSubjects: { ...prev.openSubjects, [start]: nextList },
        };
      }),
    );
  }

  function saveSummaryEntry(
    updater: (
      prev?: CachedSummaryEntry<SummaryResponse>,
    ) => CachedSummaryEntry<SummaryResponse>,
  ) {
    setUi(
      updateWeeklyUiState<SummaryResponse>(child.id, (prev) => ({
        ...prev,
        summaries: {
          ...prev.summaries,
          [start]: updater(prev.summaries[start]),
        },
      })),
    );
  }

  function openReceipt(taskId: string) {
    if (typeof window !== "undefined") {
      markWeeklyReturnScroll(child.id, window.scrollY);
    }
    receipt(taskId);
  }

  const { stats, sources, poems, trend, focus, subjects } = report;

  return (
    <section className="weekly-report" aria-label="学习周报">
      <div className="weekly-header">
        <div className="row">
          <h2>
            <CalendarDays />
            学习周报
          </h2>
          <span className={"pill " + (isHistorical ? "amber" : "sage")}>
            {isHistorical
              ? `历史周报 · ${offset === 1 ? "上一周" : `${offset} 周前`}`
              : "本周"}
          </span>
        </div>
        <div className="weekly-period-nav">
          <button
            className="soft"
            aria-label="上一周"
            title="上一周"
            onClick={() => changeOffset(offset + 1)}
          >
            <ChevronLeft />
          </button>
          <span className="weekly-period-label">
            {start} 至 {end}
          </span>
          <button
            className="soft"
            aria-label="下一周"
            title="下一周"
            disabled={!offset}
            onClick={() => changeOffset(offset - 1)}
          >
            <ChevronRight />
          </button>
        </div>
      </div>

      {isHistorical && (
        <p className="weekly-history-banner" role="status">
          当前查看历史统计期间：{formatWeekRange(start, end)}
          。下方「累计成长」与「练习回执」展示的是全部历史记录，不随周次切换。
        </p>
      )}

      {/* 本周最值得关注的一件事 + 真实例子 + 今晚行动（本地事实，先于 AI 展示） */}
      <article
        className={
          "weekly-focus-card" + (stats.pending > 0 ? " has-pending" : "")
        }
      >
        <div className="weekly-focus-head">
          <h3 className="weekly-focus-title">{focus.headline}</h3>
          <small className="muted">{formatWeekRange(start, end)}</small>
        </div>
        <p>{focus.summary}</p>
        {focus.example && (
          <div className="weekly-example-box">
            <div className="weekly-example-meta">
              <span className={"weekly-tag source-" + focus.example.sourceKey}>
                {focus.example.sourceLabel}
              </span>
              <span className="weekly-tag">{focus.example.subject}</span>
              <span>{focus.example.unitTitle}</span>
              <span>· {localDay(focus.example.at)}</span>
              {focus.example.fixedLaterAt && (
                <span className="weekly-tag status-fixed">
                  {localDay(focus.example.fixedLaterAt)} 已订正
                </span>
              )}
              {focus.example.pending && !focus.example.fixedLaterAt && (
                <span className="weekly-tag status-pending">待订正</span>
              )}
              {focus.example.fixedInWeekAt && (
                <span className="weekly-tag status-fixed">
                  {focus.example.crossWeekFixed ? "跨周已订正" : "已订正"}
                </span>
              )}
            </div>
            <p className="weekly-example-stem">{focus.example.stem}</p>
            <small className="muted">
              首答：{focus.example.studentValue || "未填"}
              {focus.example.correctionValue
                ? ` · 订正：${focus.example.correctionValue}`
                : ""}
              {focus.example.help === true ? " · 首答前用过提示" : ""}
              {focus.example.help === null ? " · 纸面作答，独立性待确认" : ""}
            </small>
            <p className="muted">
              <b>可以这样问：</b>
              {focus.promptToAsk}
            </p>
            <div className="row">
              <button
                className="primary"
                onClick={() => openReceipt(focus.example!.taskId)}
              >
                {focus.example.pending && !focus.example.fixedLaterAt ? (
                  <AlertCircle size={18} />
                ) : (
                  <CheckCircle2 size={18} />
                )}
                {focus.actionLabel}
              </button>
            </div>
          </div>
        )}
        <p className="muted">{focus.evidenceNote}</p>
        <p>
          <b>下一步：</b>
          {focus.nextStep}
        </p>
      </article>

      {/* 可复算事实指标 */}
      {report.hasActivity && (
        <>
          <div className="weekly-metrics" aria-label="本周学习统计">
            <div className="weekly-metric">
              <strong>{stats.first}</strong>
              <small>首答完成题数</small>
            </div>
            <div className="weekly-metric good">
              <strong>{stats.independent}</strong>
              <small>独立答对新题</small>
            </div>
            <div className="weekly-metric">
              <strong>{stats.corrected}</strong>
              <small>
                {stats.crossWeekCorrected > 0
                  ? `本周订正（含跨周 ${stats.crossWeekCorrected}）`
                  : "本周订正题数"}
              </small>
            </div>
            <div
              className={
                "weekly-metric " + (stats.pending > 0 ? "warn" : "good")
              }
            >
              <strong>{stats.pending}</strong>
              <small>{isHistorical ? "截至周末待订正" : "本周待订正"}</small>
            </div>
          </div>

          <div className="weekly-facts-card">
            {sources.length > 0 && (
              <>
                <div className="line">
                  <b>记录来源（已按题目去重）</b>
                  <small className="muted">
                    {stats.first > 0
                      ? `首答正确 ${stats.correct} / ${stats.first}（${Math.round(stats.accuracy * 100)}%）`
                      : "本周仅跨周订正"}
                  </small>
                </div>
                <div className="weekly-sources-list">
                  {sources.map((s) => (
                    <div key={s.key} className="weekly-source-chip">
                      <span className={"weekly-tag source-" + s.key}>
                        {s.label}
                      </span>
                      <span>
                        {s.first > 0 ? `${s.first} 题` : "仅订正"}
                        {s.first > 0 ? `，首答对 ${s.correct}` : ""}
                        {s.corrected > 0 ? `，订正 ${s.corrected}` : ""}
                        {s.pending > 0 ? `，待订正 ${s.pending}` : ""}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {(stats.hinted > 0 ||
              stats.paperUnknown > 0 ||
              stats.repeatCorrect > 0 ||
              stats.crossWeekCorrected > 0) && (
              <p className="muted">
                {[
                  stats.hinted > 0 ? `提示后答对 ${stats.hinted} 题` : "",
                  stats.paperUnknown > 0
                    ? `纸面作答 ${stats.paperUnknown} 题（独立性待确认，未计入独立掌握日）`
                    : "",
                  stats.repeatCorrect > 0
                    ? `重复题答对 ${stats.repeatCorrect} 题（不重复计入独立新题）`
                    : "",
                  stats.crossWeekCorrected > 0
                    ? `跨周订正 ${stats.crossWeekCorrected} 题（不重复计入本周首答）`
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}

            <div className="weekly-trend-line">
              <TrendingUp size={16} />
              <span>
                <b>较上周趋势：</b>
                {trend.summary}
              </span>
              <small className="muted">
                （对比 {trend.previousRange.start} 至 {trend.previousRange.end}
                ）
              </small>
            </div>
          </div>
        </>
      )}

      {/* 古诗背诵汇总 */}
      {poems.count > 0 && (
        <div className="weekly-poems-card">
          <div className="line">
            <b>
              <BookOpen
                size={16}
                style={{ display: "inline", marginRight: 6 }}
              />
              本周古诗背诵 · {poems.count} 次
            </b>
            <small className="muted">
              平均准确率 {Math.round(poems.averageAccuracy * 100)}%
            </small>
          </div>
          <p className="muted">
            语音背诵 {poems.voiceCount} 次 · 诗句接龙 {poems.choiceCount} 次 ·
            达标 {poems.passedCount} 次（涉及：
            {poems.titles.map((t) => `《${t}》`).join("、")}）
          </p>
        </div>
      )}

      {/* 分科可追溯明细 */}
      {subjects.map((group) => (
        <details
          key={start + ":" + group.subject}
          className="weekly weekly-subject"
          open={openSubjects.includes(group.subject)}
          onToggle={(e) => setSubjectOpen(group.subject, e.currentTarget.open)}
        >
          <summary>
            <span>
              <b>{group.subject}</b>　
              {group.attempts
                ? `首答正确 ${group.correct} / ${group.attempts}`
                : "本周无新首答"}{" "}
              · 订正 {group.corrected} 题
            </span>
            {group.pending > 0 && (
              <span className="weekly-tag status-pending">
                待订正 {group.pending} 题
              </span>
            )}
          </summary>
          <p className="weekly-subject-meta">
            {[
              `独立答对新题 ${group.independent} 题`,
              `提示后答对 ${group.hinted} 题`,
              group.paperUnknown > 0
                ? `纸面作答 ${group.paperUnknown} 题（独立性待确认）`
                : "",
              group.repeatCorrect > 0
                ? `重复题答对 ${group.repeatCorrect} 题`
                : "",
              group.crossWeekCorrected > 0
                ? `跨周订正 ${group.crossWeekCorrected} 题`
                : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {group.records.map((e) => (
            <button
              key={e.taskId + ":" + e.index}
              className="list-row"
              onClick={() => openReceipt(e.taskId)}
            >
              <span>
                {e.stem}
                <small className="weekly-record-sub">
                  <span className={"weekly-tag source-" + e.sourceKey}>
                    {e.sourceLabel}
                  </span>
                  <span>
                    {e.answered ? localDay(e.at) + " · " : ""}
                    {recordStatusText(e)}
                  </span>
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
        </details>
      ))}

      {/* AI 增强解读与今日巩固派单（不阻塞事实展示，状态随返回保留） */}
      <Summary
        key={child.id + ":" + start}
        cid={child.id}
        start={start}
        end={end}
        today={today}
        isHistorical={isHistorical}
        entry={summaryEntry}
        onChange={saveSummaryEntry}
        send={send}
      />

      <p className="weekly-scope-divider">
        以上为 {start} 至 {end}{" "}
        的周报统计；下方「累计成长」与「练习回执」按全部历史记录累计，不随周次切换。
      </p>
    </section>
  );
}

function Summary({
  cid,
  start,
  end,
  today,
  isHistorical,
  entry,
  onChange,
  send,
}: {
  cid: string;
  start: string;
  end: string;
  today: string;
  isHistorical: boolean;
  entry?: CachedSummaryEntry<SummaryResponse>;
  onChange: (
    updater: (
      prev?: CachedSummaryEntry<SummaryResponse>,
    ) => CachedSummaryEntry<SummaryResponse>,
  ) => void;
  send: Action;
}) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const data = entry?.data;
  const excluded = entry?.excluded ?? [];
  const sent = entry?.sent ?? false;
  const planKey = entry?.planKey ?? uuid();
  const selected = data?.draft.filter((_, i) => !excluded.includes(i)) ?? [];
  const selectedQuestions = selected.reduce((n, item) => n + item.count, 0);

  async function generateSummary() {
    if (busy) return;
    wait(true);
    fail("");
    try {
      const result = await loadSummary(cid, start, end);
      onChange((prev) => {
        const sameDraft =
          !!prev?.data &&
          JSON.stringify(prev.data.draft) === JSON.stringify(result.draft);
        return {
          data: result,
          excluded: sameDraft ? prev.excluded : [],
          sent: sameDraft ? prev.sent : false,
          sentDay: sameDraft ? prev.sentDay : undefined,
          sentItemCount: sameDraft ? prev.sentItemCount : undefined,
          sentQuestionCount: sameDraft ? prev.sentQuestionCount : undefined,
          planKey: sameDraft ? prev.planKey : uuid(),
        };
      });
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }

  async function dispatchToday() {
    if (busy || sent || !data || !selected.length) return;
    wait(true);
    fail("");
    try {
      const items = selected.map(({ title, reason, ...item }) => item);
      await send("plan", { child: cid, key: planKey, items });
      onChange((prev) => ({
        data: prev?.data ?? data,
        excluded: prev?.excluded ?? excluded,
        sent: true,
        sentDay: today,
        sentItemCount: selected.length,
        sentQuestionCount: selectedQuestions,
        planKey,
      }));
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }

  return (
    <div className="weekly-ai-card">
      {!data ? (
        <div className="stack">
          <div className="line">
            <h3>巩固建议与 AI 解读</h3>
            <small className="muted">可选增强，不影响上方事实证据</small>
          </div>
          <button className="primary" disabled={busy} onClick={generateSummary}>
            <Sparkles />
            {busy ? "正在整理本周学情…" : "生成 30 秒学情总结"}
          </button>
        </div>
      ) : (
        <>
          <div className="weekly-summary stack">
            <div className="line">
              <h3>{isHistorical ? `${start} 至 ${end} 小结` : "本周小结"}</h3>
              <div className="row">
                <small className="pill">
                  {data.via === "ai" ? "AI 增强解读" : "本地总结"}
                </small>
                <button
                  className="link"
                  disabled={busy}
                  onClick={generateSummary}
                >
                  {busy ? "更新中…" : "重新整理"}
                </button>
              </div>
            </div>
            <p>
              <b>亮点　</b>
              {data.highlights}
            </p>
            <p>
              <b>观察　</b>
              {data.diagnosis}
            </p>
            <p>
              <b>方向　</b>
              {data.advice}
            </p>
          </div>

          <div className="stack">
            <div className="line">
              <h3>安排到今日伴学清单（{today}）</h3>
              <small className="muted">勾选后立即发到今天</small>
            </div>
            {isHistorical && (
              <p className="weekly-dispatch-note" role="status">
                当前查看的是历史周报（{start} 至 {end}
                ），勾选下方建议后会发送到今天（{today}）的伴学清单。
              </p>
            )}
            {!data.draft.length && (
              <p className="muted">暂时没有需要巩固的内容。</p>
            )}
            {data.draft.map((item, i) => (
              <label className="pick" key={item.unit + i}>
                <input
                  type="checkbox"
                  checked={!excluded.includes(i)}
                  disabled={busy || sent}
                  onChange={(e) => {
                    const nextExcluded = e.target.checked
                      ? excluded.filter((index) => index !== i)
                      : [...excluded, i];
                    onChange((prev) => ({
                      data: prev?.data ?? data,
                      excluded: nextExcluded,
                      sent: prev?.sent ?? false,
                      sentDay: prev?.sentDay,
                      sentItemCount: prev?.sentItemCount,
                      sentQuestionCount: prev?.sentQuestionCount,
                      planKey: uuid(),
                    }));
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
                已发送到今日清单（{entry?.sentDay ?? today}）·{" "}
                {entry?.sentItemCount ?? selected.length} 项共{" "}
                {entry?.sentQuestionCount ?? selectedQuestions} 题
              </p>
            ) : (
              <button
                className="primary"
                disabled={busy || !selected.length}
                onClick={dispatchToday}
              >
                <ListPlus />
                {busy
                  ? "正在发送…"
                  : `发送到今日清单（${today}）· ${selected.length} 项共 ${selectedQuestions} 题`}
              </button>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
