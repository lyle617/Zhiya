import type { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { questionRef } from "@zhiya/shared";
import type { Services } from "../context.ts";
import type { Env } from "../middleware/auth.ts";
import type { Attempt } from "../growth.ts";
import { grade } from "../questions.ts";
import { recordAttempt } from "../db/task-history.ts";
import { enqueueReflection } from "./profiles.ts";

type StoredDictationItem = {
  stem: string;
  answer: string;
  voice?: string;
  unit: string;
  options?: string[];
};

const dictateQuery = z.object({
  task: z.string().uuid(),
});

const dictateMark = questionRef.strict();

const checkEntry = z
  .object({
    correct: z.boolean(),
    value: z.string().trim().max(80).optional(),
  })
  .strict();

const checkInput = z
  .object({
    task: z.string().uuid(),
    results: z.array(checkEntry).min(1).max(40),
  })
  .strict();

function ensureTable(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS paper_dictation (
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      seq INTEGER NOT NULL,
      written_at INTEGER NOT NULL,
      PRIMARY KEY (task_id, seq)
    )
  `);
}

function statusOf(written: number, completed: number, total: number) {
  if (total > 0 && completed >= total) return "checked" as const;
  if (completed > 0) return "keyboard" as const;
  if (total > 0 && written >= total) return "ready" as const;
  if (written > 0) return "writing" as const;
  return "pending" as const;
}

export function dictationStatus(db: DatabaseSync, taskId: string): number {
  try {
    const row = db
      .prepare("SELECT count(*) AS n FROM paper_dictation WHERE task_id=?")
      .get(taskId);
    return Number(row?.n ?? 0);
  } catch {
    return 0;
  }
}

export function dictation({ db, getTask, transaction }: Services) {
  ensureTable(db);

  return new Hono<Env>()
    .get("/api/dictate", zValidator("query", dictateQuery), (c) => {
      const { task } = c.req.valid("query");
      const role = c.get("child");
      if (role === "locked") return c.json({ error: "请先登录" }, 401);

      const row = getTask(task);
      if (role) {
        if (!row || row.child !== role)
          return c.json({ error: "无权访问此练习" }, 403);
      } else if (!row) {
        return c.json({ error: "未找到听写任务" }, 404);
      }

      if (row.kind !== "dictation")
        return c.json({ error: "仅支持生字听写任务" }, 400);

      const items = JSON.parse(row.items) as StoredDictationItem[];
      const progress = JSON.parse(row.progress) as Attempt[];
      const total = items.length;
      const written = dictationStatus(db, row.id);
      const completed = progress.length;
      const waitingReview = total > 0 && written >= total && completed === 0;
      const status = statusOf(written, completed, total);

      return c.json({
        task: row.id,
        total,
        written,
        completed,
        waitingReview,
        status,
        ...(role === null
          ? {
              items: items.map((q, i) => ({
                index: i,
                stem: q.stem,
                word: q.voice || q.answer,
                checked: progress[i] ?? null,
              })),
            }
          : {}),
      });
    })
    .post("/api/dictate", zValidator("json", dictateMark), (c) => {
      const { task, index } = c.req.valid("json");
      const child = c.get("child");
      if (!child || child === "locked")
        return c.json({ error: "仅当前孩子可记录听写进度" }, 403);

      const outcome = transaction(() => {
        const row = getTask(task);
        if (!row || row.child !== child)
          return {
            status: 403 as const,
            body: { error: "仅当前孩子可记录听写进度" },
          };
        if (row.kind !== "dictation")
          return {
            status: 400 as const,
            body: { error: "仅支持生字听写任务" },
          };

        const items = JSON.parse(row.items) as StoredDictationItem[];
        const progress = JSON.parse(row.progress) as Attempt[];
        const total = items.length;

        if (progress.length > 0)
          return {
            status: 409 as const,
            body: { error: "该听写已有提交记录，无法继续纸面听写" },
          };
        if (index >= total)
          return {
            status: 400 as const,
            body: { error: "题号超出范围" },
          };

        const written = dictationStatus(db, row.id);
        if (index > written)
          return {
            status: 409 as const,
            body: { error: "请按顺序逐个听写" },
          };

        if (index === written) {
          db.prepare(
            "INSERT OR IGNORE INTO paper_dictation(task_id,seq,written_at) VALUES(?,?,?)",
          ).run(row.id, index, Date.now());
        }

        const nextWritten = dictationStatus(db, row.id);
        const waitingReview = total > 0 && nextWritten >= total;
        return {
          status: 200 as const,
          body: {
            task: row.id,
            index,
            written: nextWritten,
            total,
            waitingReview,
            status: statusOf(nextWritten, 0, total),
          },
        };
      });

      return c.json(outcome.body, outcome.status);
    })
    .post("/api/checkDictation", zValidator("json", checkInput), (c) => {
      if (c.get("child") !== null)
        return c.json({ error: "需要家长账号" }, 403);

      const { task, results } = c.req.valid("json");
      const outcome = transaction(() => {
        const row = getTask(task);
        if (!row)
          return { status: 404 as const, body: { error: "未找到听写任务" } };
        if (row.kind !== "dictation")
          return {
            status: 400 as const,
            body: { error: "仅支持生字听写任务" },
          };

        const items = JSON.parse(row.items) as StoredDictationItem[];
        const existing = JSON.parse(row.progress) as Attempt[];

        if (results.length !== items.length)
          return {
            status: 400 as const,
            body: { error: "请核对全部字词后再提交" },
          };

        const now = Date.now();
        const attempts: Attempt[] = [];
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const entry = results[i];
          if (entry.correct) {
            const value = entry.value?.trim() || String(item.answer);
            if (!grade(item, value))
              return {
                status: 400 as const,
                body: {
                  error: `第 ${i + 1} 题标为正确，原答与标准字词不一致`,
                },
              };
            attempts.push({ value, correct: true, help: null, at: now });
          } else {
            const value = entry.value?.trim() || "";
            if (!value)
              return {
                status: 400 as const,
                body: { error: `请填写第 ${i + 1} 题的孩子原答` },
              };
            if (grade(item, value))
              return {
                status: 400 as const,
                body: {
                  error: `第 ${i + 1} 题标为错误，请填写孩子实际写的错字或说明（如「未写」「字形有误」）`,
                },
              };
            attempts.push({ value, correct: false, help: null, at: now });
          }
        }

        if (existing.length > 0) {
          const same =
            existing.length === attempts.length &&
            existing.every(
              (a, i) =>
                a.value === attempts[i].value &&
                a.correct === attempts[i].correct,
            );
          if (same)
            return {
              status: 200 as const,
              body: { ok: true, idempotent: true, progress: existing },
            };
          return {
            status: 409 as const,
            body: { error: "该听写已有作答或核对记录，请刷新查看" },
          };
        }

        const written = dictationStatus(db, row.id);
        if (written < items.length)
          return {
            status: 409 as const,
            body: {
              error:
                written === 0
                  ? "孩子尚未开始纸面听写"
                  : `孩子已写 ${written}/${items.length} 个，请等孩子写完后再核对`,
            },
          };

        const updated = db
          .prepare(
            "UPDATE tasks SET progress=? WHERE id=? AND child=? AND progress=?",
          )
          .run(JSON.stringify(attempts), row.id, row.child, row.progress);
        if (!updated.changes)
          return {
            status: 409 as const,
            body: { error: "进度已变更，请刷新查看" },
          };

        for (let i = 0; i < attempts.length; i++) {
          recordAttempt(db, row, i, attempts[i]);
          enqueueReflection(db, row.child, {
            topic: items[i].unit,
            correct: attempts[i].correct,
            ref: row.id + ":" + i,
            label: attempts[i].correct
              ? "独立完成听写练习"
              : "听写练习需要订正",
            detail: items[i].stem,
          });
        }

        return {
          status: 200 as const,
          body: { ok: true, progress: attempts },
        };
      });

      return c.json(outcome.body, outcome.status);
    });
}
