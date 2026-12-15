import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import { courses, type Services } from "../context.ts";
import { InputError } from "../../../../practice/engine.mjs";
import { registry, type Payload } from "@zhiya/practice-plugins";
import { PracticePluginMeta } from "@zhiya/shared";
import { review, dueCards } from "../db/reviews.ts";
const generate = z.object({
  childId: z.string().uuid().optional(),
  type: z.string(),
  unit: z.string().optional(),
  expression: z.string().max(160).optional(),
  remainder: z.boolean().optional(),
  seed: z.number().int().nonnegative().optional(),
  mistakeId: z.string().uuid().optional(),
});
const submit = z.object({
  childId: z.string().uuid().optional(),
  id: z.string().uuid(),
  answer: z.string().max(300),
});
export function drills({ db, transaction, scope }: Services) {
  function profile(child: string) {
    const p = db
      .prepare("SELECT grade,term FROM children WHERE id=?")
      .get(child);
    if (!p) throw new InputError("请选择孩子");
    return { grade: Number(p.grade), term: String(p.term) };
  }
  return new Hono<Env>()
    .get("/api/plugins", (c) =>
      c.json({
        plugins: [...registry.values()].map((p) => PracticePluginMeta.parse(p)),
      }),
    )
    .get("/api/due", (c) => {
      const child = c.get("child");
      if (!child) return c.json({ error: "请进入孩子端" }, 403);
      return c.json({
        items: dueCards(db, child, profile(child).grade, Date.now()).map(
          ({ id, type, state }) => ({ id, type, state }),
        ),
      });
    })
    .post("/api/drills/generate", zValidator("json", generate), (c) => {
      const input = c.req.valid("json");
      const child = c.get("child");
      if (!child || (input.childId && child !== input.childId))
        return c.json({ error: "请选择当前孩子" }, 403);
      const p = profile(child);
      const plugin = registry.get(input.type);
      if (
        !plugin ||
        p.grade < plugin.gradeRange[0] ||
        p.grade > plugin.gradeRange[1]
      )
        throw new InputError("题型不可用");
      const now = Date.now();
      let payload: Payload;
      if (input.mistakeId) {
        if (
          !dueCards(db, child, p.grade, now).some(
            (x) => x.id === input.mistakeId && x.type === input.type,
          )
        )
          throw new InputError("本题尚未到期");
        const mistake = db
          .prepare(
            "SELECT drill_payload_json FROM mistakes WHERE id=? AND child_id=?",
          )
          .get(input.mistakeId, child);
        payload = JSON.parse(String(mistake?.drill_payload_json));
      } else {
        const unit = courses.find(
          (u: any) =>
            u.subject === "语文" &&
            u.grade === p.grade &&
            u.term === p.term &&
            u.terms?.length >= 3 &&
            (!input.unit || input.unit === u.id),
        );
        const seed = input.seed ?? Math.floor(Math.random() * 10000);
        const expression =
          input.expression ??
          (p.grade === 1
            ? "8+5"
            : input.remainder
              ? "17÷5"
              : (seed % 42) + 10 + "+28");
        try {
          payload = plugin.generate({
            words: unit?.terms,
            expression,
            remainder: input.remainder,
            seed,
          });
        } catch {
          throw new InputError("本册词表不足或算式无效");
        }
      }
      const id = randomUUID();
      db.prepare(
        "INSERT INTO drill_rounds(id,child_id,plugin_type,payload_json,mistake_id,started_at) VALUES(?,?,?,?,?,?)",
      ).run(
        id,
        child,
        input.type,
        JSON.stringify(payload),
        input.mistakeId ?? null,
        now,
      );
      return c.json({
        id,
        type: plugin.type,
        stem: payload.stem,
        options: payload.options,
      });
    })
    .post("/api/drills/submit", zValidator("json", submit), async (c) => {
      const input = c.req.valid("json");
      const child = c.get("child");
      if (!child || (input.childId && child !== input.childId))
        return c.json({ error: "请选择当前孩子" }, 403);
      const row = await scope(child).round(input.id);
      if (!row) return c.json({ error: "没有找到练习" }, 404);
      const plugin = registry.get(row.pluginType);
      const payload: Payload = JSON.parse(row.payloadJson);
      if (!plugin || !payload.options.includes(input.answer))
        throw new InputError("请选择有效选项");
      return transaction(() => {
        const existing = db
          .prepare(
            "SELECT result_json,answer FROM drill_rounds WHERE id=? AND child_id=?",
          )
          .get(input.id, child);
        if (existing?.result_json)
          return existing.answer === input.answer
            ? c.json(
                JSON.parse(String(existing.result_json)) as {
                  correct: boolean;
                  mistakeId: string | null;
                },
              )
            : c.json({ error: "已经提交" }, 409);
        const verdict = plugin.verify(payload, input.answer);
        let mistakeId = row.mistakeId;
        const now = Date.now();
        if (
          mistakeId &&
          !dueCards(db, child, profile(child).grade, now).some(
            (x) => x.id === mistakeId,
          )
        )
          throw new InputError("本次复习已完成");
        if (!mistakeId && !verdict.correct) {
          mistakeId = randomUUID();
          const error = plugin.toMistakeRecord(payload, input.answer, child);
          db.prepare(
            "INSERT INTO mistakes(id,child_id,subject,item_kind,plugin_type,drill_payload_json,stem_text,wrong_answer,correct_answer,error_category,lifecycle_state) VALUES(?,?,?,'interactive_drill',?,?,?,?,?,?,?)",
          ).run(
            mistakeId,
            child,
            plugin.subject,
            error.pluginType,
            JSON.stringify(error.drillPayload),
            payload.stem,
            input.answer,
            payload.answer,
            error.errorTag,
            error.lifecycleState,
          );
        }
        const state = mistakeId
          ? review(
              db,
              child,
              mistakeId,
              {
                correct: verdict.correct,
                hintsUsed: 0,
                durationMs: Math.max(0, now - row.startedAt),
                isQuickOral: plugin.subject === "数学",
              },
              now,
              row.mistakeId ? "drill_review" : "drill",
            )
          : undefined;
        const result = { ...verdict, mistakeId, state };
        db.prepare(
          "UPDATE drill_rounds SET answer=?,result_json=? WHERE id=? AND child_id=?",
        ).run(input.answer, JSON.stringify(result), input.id, child);
        return c.json(result);
      });
    });
}
