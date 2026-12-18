import { enqueueReflection } from "./profiles.ts";
import { enqueuePaper } from "../workers/job-runner.ts";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import { courses, units, dateKey, type Services } from "../context.ts";
import { InputError } from "@zhiya/shared";
import {
  paperInput,
  paperAttempt,
  readPaper,
  type PaperLine,
} from "../paper.ts";
import { reviewPhoto } from "../provider.ts";
import { fingerprint } from "../questions.ts";
import { basename } from "node:path";
import { recordAttempt } from "../db/task-history.ts";
export function paper({
  db,
  scope,
  uploads,
  all,
  provider,
  authorize,
  getTask,
}: Services) {
  return new Hono<Env>()
    .get("/api/uploads/:childId/:file", (c) => {
      const { childId, file } = c.req.param();
      const active = c.get("child");
      if (
        active &&
        (active !== childId || !/^crop-[a-f0-9]{64}\.jpeg$/.test(file))
      )
        return c.json({ error: "无权查看图片" }, 403);
      scope(childId);
      const data = uploads.read(childId, file);
      if (!data) return c.notFound();
      return c.body(new Uint8Array(data), 200, {
        "Content-Type": file.endsWith(".png") ? "image/png" : "image/jpeg",
        "X-Content-Type-Options": "nosniff",
      });
    })
    .post(
      "/api/uploads",
      zValidator(
        "json",
        z.object({
          childId: z.string().uuid(),
          kind: z.enum(["crop", "erased"]),
          image: z.string().max(6000000),
        }),
      ),
      (c) => {
        const { childId, kind, image } = c.req.valid("json");
        scope(childId);
        const path = uploads.save(childId, image, kind);
        db.prepare(
          "INSERT OR IGNORE INTO media_jobs(id,family_id,child_id,job_type,status,processed_image_path) VALUES(?,'local',?,?, 'done',?)",
        ).run(path, childId, kind, path);
        return c.json({ file: basename(path) });
      },
    )
    .post(
      "/api/paper",
      zValidator(
        "json",
        z.object({ id: z.string().uuid(), child: z.string().uuid() }),
      ),
      (c) => {
        const { id, child } = c.req.valid("json");
        const page = db
          .prepare(
            "SELECT image,body,version FROM papers WHERE id=? AND child=?",
          )
          .get(id, child);
        if (!page) throw new InputError("没有找到原卷。");
        return c.json({
          image: String(page.image).startsWith("data:image/")
            ? String(page.image)
            : undefined,
          file: basename(String(page.image)),
          crops: db
            .prepare(
              "SELECT box_2d_json, crop_image_path FROM grading_items WHERE job_id=? AND crop_image_path IS NOT NULL",
            )
            .all(id)
            .map((r) => ({
              box: String(r.box_2d_json),
              file: basename(String(r.crop_image_path)),
            })),
          rows: JSON.parse(String(page.body)),
          version: Number(page.version),
        });
      },
    )
    .post("/api/archive", zValidator("json", paperInput), (c) => {
      const data = c.req.valid("json");
      const { id, child, rows, version, publish, image } = data;
      const profile = db
        .prepare("SELECT grade,term FROM children WHERE id=?")
        .get(child);
      if (!profile) throw new InputError("请选择孩子。");
      const request = fingerprint(JSON.stringify(data));
      const saved = db
        .prepare("SELECT child,body,version,request FROM papers WHERE id=?")
        .get(id);
      if (saved?.request === request) return c.json({ ok: true });
      if (
        (saved && (saved.child !== child || saved.version !== version)) ||
        (!saved && (version !== 0 || !image))
      )
        return c.json({ error: "这一页有新进度，请从学情重新打开。" }, 409);
      const prior: PaperLine[] = saved ? JSON.parse(String(saved.body)) : [];
      if (rows.length < prior.length)
        throw new InputError("请保留原题，或标记忽略。");
      const now = Date.now();
      const accepted = [];
      for (const [i, r] of rows.entries()) {
        if (prior[i]?.archived) {
          rows[i] = prior[i];
          continue;
        }
        r.archived = false;
        if (!publish || r.status !== "accept") continue;
        if (
          !units.some(
            (u: any) =>
              u.id === r.unit &&
              u.grade === profile.grade &&
              u.term === profile.term,
          )
        )
          throw new InputError("请为第 " + r.number + " 题选择本册课次。");
        accepted.push(paperAttempt(r, now, data.crops?.[i] ?? undefined));
        r.archived = true;
      }
      const digest = image ? fingerprint(image) : null;
      const duplicate =
        !saved &&
        db
          .prepare("SELECT id FROM papers WHERE child=? AND digest=?")
          .get(child, digest);
      if (duplicate) return c.json({ ok: true, paperId: String(duplicate.id) });
      db.exec("BEGIN IMMEDIATE");
      try {
        const body = JSON.stringify(rows);
        if (saved) {
          const result = db
            .prepare(
              "UPDATE papers SET body=?,version=version+1,request=? WHERE id=? AND version=? AND child=?",
            )
            .run(body, request, id, version, child);
          if (!result.changes) throw new InputError("请刷新后重新核对。");
        } else
          db.prepare("INSERT INTO papers VALUES(?,?,?,?,?,?,?,?)").run(
            id,
            child,
            uploads.save(child, image!),
            digest,
            body,
            1,
            now,
            request,
          );
        const original = db
          .prepare("SELECT image FROM papers WHERE id=? AND child=?")
          .get(id, child)!;
        db.prepare(
          "INSERT OR IGNORE INTO media_jobs(id,family_id,child_id,job_type,status,paper_id,source_image_path) VALUES(?,'local',?,'homework_grade','done',?,?)",
        ).run(id, child, id, original.image);
        const saveLine =
          db.prepare(`INSERT INTO grading_items(id,job_id,item_index,box_2d_json,crop_image_path,question_text,student_answer_raw,expected_answer,ai_verdict,parent_override,mapped_node_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET question_text=excluded.question_text,student_answer_raw=excluded.student_answer_raw,expected_answer=excluded.expected_answer,parent_override=excluded.parent_override,mapped_node_id=excluded.mapped_node_id,crop_image_path=coalesce(excluded.crop_image_path,crop_image_path)`);
        for (const [i, line] of rows.entries()) {
          if (prior[i]?.archived) continue;
          const file = data.crops?.[i];
          if (file && !uploads.read(child, file))
            throw new InputError("原题切片不存在。");
          saveLine.run(
            id + ":" + i,
            id,
            i,
            JSON.stringify(line.box ?? null),
            file ? child + "/" + file : null,
            line.stem,
            line.value,
            line.answer,
            line.reason,
            line.status,
            line.unit,
          );
          if (line.reason.startsWith("沙盒纠偏"))
            db.prepare(
              "UPDATE grading_items SET sandbox_verdict='corrected' WHERE id=?",
            ).run(id + ":" + i);
        }
        if (accepted.length) {
          const taskId = randomUUID();
          db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
            taskId,
            child,
            dateKey(),
            "paper",
            "纸笔作业",
            JSON.stringify(accepted.map((a) => a.item)),
            JSON.stringify(accepted.map((a) => a.attempt)),
            now,
          );
          const task = getTask(taskId)!;
          accepted.forEach((a, index) => {
            recordAttempt(db, task, index, a.attempt);
            enqueueReflection(db, child, {
              topic: a.item.unit,
              label: a.attempt.correct
                ? "纸笔练习首答正确"
                : "纸笔练习需要订正",
              correct: a.attempt.correct,
              ref: taskId + ":" + index,
              detail: a.item.stem,
            });
          });
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return c.json({ ok: true });
    })
    .post(
      "/api/photo",
      zValidator(
        "json",
        z.object({
          child: z.string().uuid(),
          kind: z.enum(["photo", "essay"]),
          image: z.string().max(6000000),
        }),
      ),
      async (c) => {
        const input = c.req.valid("json");
        const p = (await all(input.child)).find((p) => p.id === input.child);
        if (
          !p ||
          !provider.available(
            input.kind === "photo" ? "vision_grade" : "essay_grade",
          )
        )
          throw new InputError("请先配置 AI 服务并选择孩子。");
        if (input.kind === "photo") {
          return c.json(enqueuePaper(db, uploads, input.child, input.image));
        }
        const draft = await reviewPhoto(
          provider,
          input.image,
          input.kind,
          p.grade!,
        );
        authorize(c.get("token"), null);
        enqueueReflection(db, input.child, {
          topic: "essay",
          ref: "essay:" + fingerprint(input.image),
          correct: true,
          label: "完成一次作文精批",
          detail: draft.slice(0, 300),
        });
        return c.json({ draft });
      },
    )
    .get("/api/media-jobs/:id", (c) => {
      const row = db
        .prepare(
          "SELECT status,paper_id,attempt_count,error_message,result_summary_json FROM media_jobs WHERE id=? AND job_type='homework_grade' AND family_id='local'",
        )
        .get(c.req.param("id"));
      if (!row) return c.json({ error: "未找到该页" }, 404);
      return c.json({
        status: String(row.status),
        paperId: String(row.paper_id || ""),
        attempts: Number(row.attempt_count),
        progress:
          (JSON.parse(String(row.result_summary_json || "{}"))
            .progress as number) || 0,
        error: String(row.error_message || ""),
      });
    })
    .post("/api/media-jobs/:id/retry", (c) => {
      const id = c.req.param("id");
      if (
        !db
          .prepare(
            "UPDATE media_jobs SET status='queued',attempt_count=0,error_message=NULL WHERE id=? AND family_id='local' AND status='failed' AND job_type='homework_grade'",
          )
          .run(id).changes
      )
        throw new InputError("任务已在处理或已经完成。");
      return c.json({ jobId: id });
    })
    .post(
      "/api/review",
      zValidator(
        "json",
        z.object({
          id: z.string().uuid(),
          child: z.string().uuid(),
          kind: z.enum(["photo", "essay"]),
          body: z.string().trim().min(1).max(6000),
        }),
      ),
      (c) => {
        const r = c.req.valid("json");
        db.prepare("INSERT OR IGNORE INTO reviews VALUES(?,?,?,?,?)").run(
          r.id,
          r.child,
          r.kind,
          r.body,
          Date.now(),
        );
        return c.json({ ok: true });
      },
    );
}
