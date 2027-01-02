import { enqueueReflection } from "./profiles.ts";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import { courses, type Services } from "../context.ts";
import { openGame, advanceGame, type GamePayload } from "./games.ts";
import {
  InputError,
  PracticePluginMeta,
  drillType,
  gameMode,
} from "@zhiya/shared";
import { termsFor } from "./kb.ts";
import { registry, type Payload, briefTips } from "@zhiya/practice-plugins";

import { review, dueCards } from "../db/reviews.ts";
const generate = z.object({
  childId: z.string().uuid().optional(),
  type: z.string(),
  unit: z.string().optional(),
  expression: z.string().max(160).optional(),
  remainder: z.boolean().optional(),
  seed: z.number().int().nonnegative().optional(),
  mistakeId: z.string().uuid().optional(),
  retryId: z.string().uuid().optional(),
});
const submit = z.object({
  mode: gameMode.optional(),
  childId: z.string().uuid().optional(),
  id: z.string().uuid(),
  answer: z.string().max(300),
});
const batch = z.object({
  type: drillType,
  count: z.number().int().min(3).max(6),
  seed: z.number().int().min(0).max(0xffffffff),
  unit: generate.shape.unit,
  taskId: z.string().uuid().optional(),
  childId: generate.shape.childId,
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
    .post("/api/drills/batch", zValidator("json", batch), (c) => {
      const input = c.req.valid("json"),
        child = c.get("child");
      if (!child || (input.childId && input.childId !== child))
        return c.json({ error: "请选择当前孩子" }, 403);
      return c.json(
        transaction(() => openGame(db, child, profile(child), input)),
      );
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
      let retryMistake: string | undefined;
      if (input.retryId) {
        const previous = db
          .prepare(
            "SELECT payload_json,result_json FROM drill_rounds WHERE id=? AND child_id=? AND plugin_type=?",
          )
          .get(input.retryId, child, input.type);
        const last =
          previous?.result_json && JSON.parse(String(previous.result_json));
        if (!previous || !last?.mistakeId || last.correct || input.mistakeId)
          throw new InputError("请选择本轮错题。");
        payload = JSON.parse(String(previous.payload_json));
        retryMistake = last.mistakeId;
      } else if (input.mistakeId) {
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
        let words: string[] = [];
        if (plugin.subject === "语文") {
          for (const unit of courses) {
            if (
              unit.subject !== "语文" ||
              unit.grade !== p.grade ||
              unit.term !== p.term ||
              (input.unit && input.unit !== unit.id)
            )
              continue;
            words = termsFor(db, child, unit);
            if (words.length) break;
          }
        }
        const seed = input.seed ?? Math.floor(Math.random() * 10000);
        try {
          payload = plugin.generate({
            words,
            grade: p.grade,
            term: p.term,
            expression: input.expression,
            remainder: input.remainder,
            seed,
          });
        } catch {
          throw new InputError("本册词表不足或算式无效");
        }
      }
      const id = randomUUID();
      const stored = {
        stem: payload.stem,
        answer: payload.answer,
        options: payload.options,
        errors: payload.errors,
        retry: !!retryMistake,
        ...(input.unit ? { unit: input.unit } : {}),
      };
      db.prepare(
        "INSERT INTO drill_rounds(id,child_id,plugin_type,payload_json,mistake_id,started_at) VALUES(?,?,?,?,?,?)",
      ).run(
        id,
        child,
        input.type,
        JSON.stringify(stored),
        retryMistake ?? input.mistakeId ?? null,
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
      const payload: GamePayload = JSON.parse(row.payloadJson);
      if (
        !plugin ||
        (!payload.options.includes(input.answer) &&
          !payload.pairs?.includes(input.answer))
      )
        throw new InputError("请选择有效选项");
      return transaction(() => {
        const existing = db
          .prepare(
            "SELECT result_json,answer FROM drill_rounds WHERE id=? AND child_id=?",
          )
          .get(input.id, child);
        function feedback(result: {
          correct: boolean;
          mistakeId: string | null;
          errorTag?: string;
          state?: string;
          game?: ReturnType<typeof advanceGame>;
        }) {
          return {
            ...result,
            answer: payload.answer,
            briefTip: result.correct
              ? "答对了！"
              : (briefTips[result.errorTag ?? ""] ??
                (plugin?.subject === "数学"
                  ? "看清运算符号，算完再找相同的得数。"
                  : "逐字拼读，检查声母、韵母和声调。")),
          };
        }
        if (existing?.result_json) {
          const { submittedAt: _at, ...saved } = JSON.parse(
            String(existing.result_json),
          );
          return existing.answer === input.answer
            ? c.json(feedback(saved))
            : c.json({ error: "已经提交" }, 409);
        }
        const verdict = plugin.verify(payload, input.answer);
        let mistakeId = row.mistakeId;
        const now = Date.now();
        if (
          mistakeId &&
          !payload.retry &&
          !dueCards(db, child, profile(child).grade, now).some(
            (x) => x.id === mistakeId,
          )
        )
          throw new InputError("本次复习已完成");
        if (!mistakeId && !verdict.correct) {
          mistakeId = randomUUID();
          const error = plugin.toMistakeRecord(
            {
              stem: payload.stem,
              answer: payload.answer,
              options: payload.options,
              errors: payload.errors,
            },
            input.answer,
            child,
          );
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
                hintsUsed: payload.retry ? 1 : 0,
                durationMs: Math.max(0, now - row.startedAt),
                isQuickOral: plugin.subject === "数学",
              },
              now,
              payload.retry
                ? "drill_retry"
                : row.mistakeId
                  ? "drill_review"
                  : "drill",
            )
          : undefined;
        enqueueReflection(db, child, {
          topic: row.pluginType,
          correct: verdict.correct,
          ref: input.id,
          label: verdict.correct
            ? "独立完成" + plugin.subject + "互动题"
            : plugin.subject + "练习待加强",
          detail: payload.stem + " " + (verdict.errorTag || ""),
        });
        const game = advanceGame(
          db,
          child,
          row.pluginType,
          payload,
          input.id,
          input.answer,
          mistakeId,
          verdict.correct,
          input.mode,
        );
        const result = feedback({ ...verdict, mistakeId, state, game });
        db.prepare(
          "UPDATE drill_rounds SET answer=?,result_json=? WHERE id=? AND child_id=?",
        ).run(
          input.answer,
          JSON.stringify({ ...result, submittedAt: now }),
          input.id,
          child,
        );
        return c.json(result);
      });
    });
}
