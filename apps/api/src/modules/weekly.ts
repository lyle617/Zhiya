import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { InputError, spec, drillType, drillNames } from "@zhiya/shared";
import type { Env } from "../middleware/auth.ts";
import { units, type Services } from "../context.ts";
import { buildWeeklyReport } from "../weekly-report.ts";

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
      const report = buildWeeklyReport(
        db,
        cid,
        start,
        end,
        Number(child.grade),
      );
      const { stats, targets, sources, poems, trend, focus } = report;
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
      const localHighlights = stats.first
        ? `本周完成 ${stats.first} 题，首答正确 ${stats.correct} 题（独立答对新题 ${stats.independent} 题${stats.hinted ? `、提示后答对 ${stats.hinted} 题` : ""}${stats.paperUnknownCorrect ? `、纸面答对 ${stats.paperUnknownCorrect} 题独立性待确认` : ""}），订正 ${stats.corrected} 题${stats.pending ? `，还有 ${stats.pending} 题待订正` : ""}。`
        : stats.crossWeekCorrected
          ? `本周完成了 ${stats.crossWeekCorrected} 题往周错题的跨周订正。`
          : stats.poemCount
            ? `本周背诗 ${stats.poemCount} 次（语音 ${poems.voiceCount} 次、接龙 ${poems.choiceCount} 次），平均准确率 ${Math.round(stats.poemAverage * 100)}%。`
            : "这周还没有作答或背诵记录，可以从一次短练习开始。";
      const localDiagnosis = stats.method
        ? `有 ${stats.method} 次错答在同一知识点或关联前置内容上出现，建议结合原题回看解题第一步。`
        : stats.wrong === 1
          ? "本周仅出现 1 次首答失误，暂不直接归因为粗心或方法问题，先对照原题听孩子说说思路。"
          : stats.wrong > 1
            ? `本周有 ${stats.wrong} 次分散失误，建议逐题查看原题回执，先不急于定性原因。`
            : stats.hinted
              ? `本周没有首答错题，有 ${stats.hinted} 题用过提示，可隔天换新题确认独立完成。`
              : stats.paperUnknown
                ? "本周纸笔作答暂无待订正错题，纸面独立性可结合现场观察确认。"
                : "目前还没有需要集中复习的错题。";
      const localAdvice =
        stats.pending > 0 && focus.example
          ? `今晚先回看「${focus.example.unitTitle}」待订正原题，订正后次日再练「${draft[0].title}」。`
          : `下一步可先练「${draft[0].title}」，做完请孩子说说第一步是怎么想的。`;

      const local = {
        highlights: localHighlights,
        diagnosis: localDiagnosis,
        advice: localAdvice,
      };
      const payload = {
        range: report.range,
        stats,
        sources,
        poems,
        trend,
        focus,
      };
      try {
        if (provider.available("profile_reflect")) {
          const res = await provider.ask(
            "profile_reflect",
            '给小学家长写30秒学情周报。仅根据匿名统计，每项一句温和具体的白话，不要把单次失误直接归因为粗心或方法问题，禁止心理标签、个人信息、解题答案或方程。仅输出 JSON {"highlights":"亮点","diagnosis":"客观观察","advice":"下一步建议","draft":[{"kind":"sync","unit":"册内课次","count":3,"reason":"理由"}]}。仅可从给定课次或候选草案选择，互动题使用 interactive_drill 和给定 pluginType，题量3或4。',
            {
              stats,
              sources,
              trend: {
                previousFirst: trend.previousFirst,
                previousAccuracy: trend.previousAccuracy,
                summary: trend.summary,
              },
              focus: {
                kind: focus.kind,
                headline: focus.headline,
                evidenceNote: focus.evidenceNote,
              },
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
              ...payload,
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
      return c.json({ ...local, ...payload, draft, via: "local" as const });
    },
  );
}
