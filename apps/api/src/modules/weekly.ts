import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { InputError, spec, drillType, drillNames } from "@zhiya/shared";
import type { Env } from "../middleware/auth.ts";
import { seed, units, type Services } from "../context.ts";
import { tracePrerequisiteGap } from "../ai/tutor-agent.ts";
import type { Attempt } from "../growth.ts";

const range = z
  .object({ start: z.iso.date(), end: z.iso.date() })
  .refine(
    ({ start, end }) =>
      start <= end && Date.parse(end) - Date.parse(start) <= 14 * 86400000,
  );
const prose = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .refine(
    (s) =>
      !/(懒|笨|愚蠢|多动|智商|学渣|障碍|焦虑症|没救|差生|不聪明|心理问题|注意力缺陷|天生|自闭|厌学|拖延症|方程|设[一二个未知数 ]*[xy]|@|https?:|\d{7}|姓名|电话|住址|学校|班级)/iu.test(
        s.normalize("NFKC").replace(/\s/g, ""),
      ),
  );
const narrative = z.object({
  highlights: prose,
  diagnosis: prose,
  advice: prose,
  draft: z.array(z.unknown()).catch([]),
});
function parseWeekly(text: string) {
  const start = text.indexOf("{"),
    end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return;
  try {
    return narrative.safeParse(JSON.parse(text.slice(start, end + 1)));
  } catch {
    return;
  }
}
const proposal = spec
  .pick({ kind: true, unit: true, count: true, pluginType: true })
  .extend({ reason: prose, count: z.union([z.literal(3), z.literal(4)]) });
type Suggestion = z.infer<typeof proposal>;
type Miss = { unit: string; category: string };
function summarize(
  db: Services["db"],
  child: string,
  start: number,
  end: number,
  grade: number,
) {
  const errors: Miss[] = [];
  let first = 0,
    correct = 0,
    independent = 0,
    hinted = 0,
    corrected = 0;
  const during = (at: number) => at >= start && at < end;
  function record(attempt: Attempt, unit: string, category: string) {
    if (attempt.correction && during(attempt.correction.at)) corrected++;
    if (!during(attempt.at)) return;
    first++;
    if (!attempt.correct) errors.push({ unit, category });
    else {
      correct++;
      if (attempt.help === false) independent++;
      if (attempt.help) hinted++;
    }
  }
  // 已完成闯关也会写入 tasks，互动题统一从逐题记录取首答。
  const tasks = db
    .prepare(
      `SELECT json_extract(t.items,'$['||a.key||'].unit') unit,a.value,m.error_category FROM tasks t JOIN json_each(t.progress) a LEFT JOIN mistakes m ON m.id=t.id||':'||a.key AND m.child_id=t.child WHERE t.child=? AND t.kind<>'interactive_drill' AND (json_extract(a.value,'$.at') BETWEEN ? AND ? OR json_extract(a.value,'$.correction.at') BETWEEN ? AND ?)`,
    )
    .all(child, start, end - 1, start, end - 1);
  for (const row of tasks)
    record(
      JSON.parse(String(row.value)),
      String(row.unit),
      String(row.error_category ?? ""),
    );
  for (const row of db
    .prepare(
      "SELECT plugin_type,started_at,payload_json,result_json FROM drill_rounds WHERE child_id=? AND started_at>=? AND started_at<? AND result_json IS NOT NULL",
    )
    .all(child, start, end)) {
    const payload = JSON.parse(String(row.payload_json)),
      result = JSON.parse(String(row.result_json));
    if (payload.retry) {
      if (result.correct) corrected++;
      continue;
    }
    record(
      {
        at: Number(row.started_at),
        correct: result.correct,
        help: false,
        value: "",
      },
      String(row.plugin_type),
      result.errorTag ?? "",
    );
  }
  const poems = db
    .prepare(
      "SELECT count(*) n,avg(accuracy) mean FROM poem_recitations WHERE child_id=? AND created_at>=? AND created_at<?",
    )
    .get(child, start, end)!;
  const counts = new Map<string, number>(),
    categories = new Map<string, number>();
  for (const { unit, category } of errors) {
    counts.set(unit, (counts.get(unit) ?? 0) + 1);
    if (category && category !== "unknown")
      categories.set(category, (categories.get(category) ?? 0) + 1);
  }
  const weak = new Set(counts.keys());
  if (errors.length) {
    for (const row of db
      .prepare(
        "SELECT DISTINCT node_id FROM mistakes WHERE child_id=? AND node_id IS NOT NULL AND lifecycle_state<>'green_leaf'",
      )
      .all(child))
      weak.add(String(row.node_id));
  }
  const method = errors.filter(
    ({ unit, category }) =>
      counts.get(unit)! >= 2 ||
      (categories.get(category) ?? 0) >= 2 ||
      tracePrerequisiteGap(seed.db, unit, grade).some((row) =>
        weak.has(String(row.id)),
      ),
  ).length;
  const stats = {
    first,
    correct,
    accuracy: first ? correct / first : 0,
    independent,
    hinted,
    corrected,
    poemCount: Number(poems.n),
    poemAverage: Number(poems.mean ?? 0),
    method,
    careless: errors.length - method,
  };
  return {
    stats,
    targets: [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!),
  };
}

export function weekly({ db, provider, authorize }: Services) {
  return new Hono<Env>().post(
    "/api/children/:cid/weekly-summary",
    zValidator("param", z.object({ cid: z.string().uuid() })),
    zValidator("json", range),
    async (c) => {
      const { cid } = c.req.valid("param");
      const { start, end } = c.req.valid("json");
      const child = db
        .prepare("SELECT grade,term,minutes FROM children WHERE id=?")
        .get(cid);
      if (!child) throw new InputError("请选择孩子。");
      const minutesLimit = Number(child.minutes);
      const { stats, targets } = summarize(
        db,
        cid,
        Date.parse(start + "T00:00:00+08:00"),
        Date.parse(end + "T00:00:00+08:00") + 86400000,
        Number(child.grade),
      );
      const book = units.filter(
        (u) => u.grade === child.grade && u.term === child.term,
      );
      const lessons = new Map(book.map((u) => [u.id, u]));
      const defaults: Suggestion[] = [];
      for (const unit of targets) {
        const plugin = drillType.safeParse(unit);
        const lesson = lessons.get(unit);
        if (lesson?.count >= 3)
          defaults.push({
            kind: "sync",
            unit,
            count: 3,
            reason: "重练本周出错的课次",
          });
        else if (plugin.success || lesson) {
          const pluginType = plugin.success
            ? plugin.data
            : lesson?.subject === "数学"
              ? "math.calc_choice"
              : "cn.word_to_pinyin";
          defaults.push({
            kind: "interactive_drill",
            unit,
            pluginType,
            count: 3,
            reason: "用短练习巩固易错点",
          });
        }
        if (defaults.length >= 3) break;
      }
      if (!defaults.length)
        defaults.push({
          kind: "interactive_drill",
          unit: "math.calc_choice",
          pluginType: "math.calc_choice",
          count: 3,
          reason: "先用三道口算热身",
        });
      function validate(items: unknown[]) {
        const draft = [];
        let minutes = 0;
        const seen = new Set<string>();
        for (const raw of items) {
          const parsed = proposal.safeParse(raw);
          if (!parsed.success) continue;
          const { unit, kind, count, pluginType, reason } = parsed.data;
          const lesson = lessons.get(unit);
          if (kind === "interactive_drill") {
            if (
              !pluginType ||
              !(lesson
                ? lesson.subject ===
                  (pluginType.startsWith("cn.") ? "语文" : "数学")
                : unit === pluginType)
            )
              continue;
          } else if (
            kind !== "sync" ||
            pluginType ||
            !lesson ||
            lesson.count < count
          )
            continue;
          if (seen.has(unit) || minutes + count > minutesLimit) continue;
          seen.add(unit);
          minutes += count;
          draft.push({
            ...spec.parse({ unit, kind, count, pluginType, mode: "bank" }),
            reason,
            title: String(
              lesson?.title ?? (pluginType && drillNames[pluginType]),
            ),
          });
          if (draft.length === 3) break;
        }
        return draft;
      }
      const draft = validate(defaults);
      const local = {
        highlights: stats.first
          ? "本周完成 " +
            stats.first +
            " 题，独立答对 " +
            stats.independent +
            " 题，订正 " +
            stats.corrected +
            " 题。"
          : stats.poemCount
            ? "本周背诗 " +
              stats.poemCount +
              " 次，平均准确率 " +
              Math.round(stats.poemAverage * 100) +
              "%。"
            : "这周还没有作答记录，可以从一次短练习开始。",
        diagnosis:
          stats.method + stats.careless
            ? "有 " +
              stats.careless +
              " 次偶发失误可先检查审题，另有 " +
              stats.method +
              " 次值得回看解题方法。"
            : "目前还没有需要集中复习的错题。",
        advice:
          "下周先练「" +
          draft[0].title +
          "」，做完请孩子说说第一步是怎么想的。",
      };
      try {
        if (provider.available("profile_reflect")) {
          const res = await provider.ask(
            "profile_reflect",
            '给小学家长写30秒学情周报。仅根据匿名统计，每项一句温和具体的白话，禁止心理标签、个人信息、解题答案或方程。仅输出 JSON {"highlights":"亮点","diagnosis":"偶发与方法分析","advice":"下周建议","draft":[{"kind":"sync","unit":"册内课次","count":3,"reason":"理由"}]}。仅可从给定课次或候选草案选择，互动题使用 interactive_drill 和给定 pluginType，题量3或4。',
            {
              stats,
              draft,
              courses: book.map(({ id, title }) => ({ id, title })),
            },
          );
          const parsed = parseWeekly(res.text);
          if (parsed?.success) {
            const recommended = validate(parsed.data.draft);
            authorize(c.get("token"), null);
            return c.json({
              ...parsed.data,
              stats,
              draft: recommended.length ? recommended : draft,
              via: "ai" as const,
            });
          }
          provider.mark(res.id, "invalid_weekly");
        }
      } catch {
        /* 本地汇总始终可用 */
      }
      authorize(c.get("token"), null);
      return c.json({ ...local, stats, draft, via: "local" as const });
    },
  );
}
