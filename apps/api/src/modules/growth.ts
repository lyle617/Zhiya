import { enqueueReflection } from "./profiles.ts";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import { courses, units, dateKey, type Services } from "../context.ts";
import { InputError } from "@zhiya/shared";
import { answerInput } from "@zhiya/shared";
import { exampleFor } from "../coaching.ts";
import { fingerprint, grade } from "../questions.ts";
import { dayOf, evaluateGrowth, type Attempt } from "../growth.ts";
import { dailyLimit } from "@zhiya/fsrs-engine";
import { usedToday } from "../db/reviews.ts";
import { saveProgress } from "../db/task-history.ts";
export function growth({
  db,
  getTask,
  tasks,
  canShowExample,
  transaction,
}: Services) {
  return new Hono<Env>()
    .post("/api/correct", zValidator("json", answerInput), (c) => {
      const { task, index, value } = c.req.valid("json");
      const row = getTask(task);
      if (!row || row.child !== c.get("child"))
        return c.json({ error: "仅当前孩子可订正" }, 403);
      const progress: Attempt[] = JSON.parse(row.progress);
      const first = progress[index];
      if (!first || first.correct)
        return c.json({ error: "这道题无需订正" }, 409);
      if (first.correction) {
        if (first.correction.value !== value)
          return c.json({ error: "已经订正，请刷新进度" }, 409);
        return c.json({ correct: true });
      }
      const item = JSON.parse(row.items)[index];
      if (item.options && !item.options.includes(value))
        throw new InputError("请选择一个选项");
      if (!grade(item, value)) {
        if (exampleFor(item) && !canShowExample(task, index, item)) {
          const insert = db.prepare(
            "INSERT OR IGNORE INTO retries VALUES(?,?,?)",
          );
          for (const attempt of [first.value, value]) {
            const number = attempt.normalize("NFKC").trim();
            if (
              /^\d{1,5}$/.test(number) &&
              Number(number) !== Number(item.answer)
            )
              insert.run(task, index, fingerprint(String(Number(number))));
          }
        }
        return c.json({ correct: false });
      }
      const messages = db
        .prepare(
          `SELECT content FROM tutor_messages WHERE session_id=(
      SELECT id FROM tutor_sessions WHERE child_id=? AND json_extract(resume_anchor_json,'$.task')=? AND json_extract(resume_anchor_json,'$.index')=? ORDER BY updated_at DESC,rowid DESC LIMIT 1)
      AND role='assistant' AND interrupted=0 ORDER BY rowid DESC LIMIT 3`,
        )
        .all(row.child, task, index);
      const coaching = messages
        .reverse()
        .map((m) => String(m.content).slice(0, 100))
        .join(" ")
        .replace(/1[3-9]\d{9}|[\w.+-]+@[\w.-]+/g, "[已隐藏]");
      first.correction = { value, at: Date.now() };
      transaction(() => {
        saveProgress(db, row, progress, index);
        enqueueReflection(db, row.child, {
          topic: item.unit,
          label: "完成原题订正",
          coaching: coaching || undefined,
          correct: true,
          ref: task + ":fix:" + index,
          detail: item.stem,
        });
      });
      return c.json({ correct: true });
    })
    .post(
      "/api/revisit",
      zValidator(
        "json",
        z.object({
          childId: z.string().uuid().optional(),
          unit: z.string().min(1).max(100),
          dictation: z.boolean().default(false),
        }),
      ),
      (c) => {
        const { childId, unit, dictation } = c.req.valid("json");
        const current = c.get("child");
        const child = current ?? childId;
        if (!child || (current && childId && current !== childId))
          return c.json({ error: "请核对复习的孩子" }, 403);
        const profile = db
          .prepare("SELECT grade,term,policy_json FROM children WHERE id=?")
          .get(child);
        if (!profile) throw new InputError("请核对孩子档案。");
        const list = tasks(child);
        const target = evaluateGrowth(
          list,
          courses,
          Date.now(),
          JSON.parse(String(profile?.policy_json)).examMode === true,
        ).find(
          ({ goal }) => goal.unit === unit && goal.dictation === dictation,
        );
        if (
          !target ||
          target.goal.grade !== profile?.grade ||
          target.goal.term !== profile?.term
        )
          throw new InputError("请选当前册次的课程。");
        const { goal, next } = target;
        if (!goal.dueNow) return c.json({ error: "还没到复习时间" }, 409);
        if (goal.active) return c.json({ id: goal.active });
        if (!next) throw new InputError("这一课暂时没有新题了。");
        const today = dateKey();
        if (
          usedToday(db, child, Date.now()) >= dailyLimit(Number(profile.grade))
        )
          throw new InputError("今天的复习题已安排满了，明天再来吧。");
        const id = randomUUID();
        db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
          id,
          child,
          today,
          "revisit",
          goal.title,
          JSON.stringify([next]),
          "[]",
          Date.now(),
        );
        return c.json({ id });
      },
    );
}
