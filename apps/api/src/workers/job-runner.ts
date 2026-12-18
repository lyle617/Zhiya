import { findPaper, requirePaper, linkedCode } from "../generated-paper.ts";
import { InputError } from "@zhiya/shared";
import { basename } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { fingerprint } from "../questions.ts";
import { readPaper } from "../paper.ts";
import type { Services } from "../context.ts";
import { reflect } from "../modules/profiles.ts";
export function enqueuePaper(
  db: DatabaseSync,
  uploads: Services["uploads"],
  child: string,
  image: string,
  paperCode?: string,
) {
  if (paperCode) requirePaper(db, child, paperCode);
  const digest = fingerprint(image);
  const prior = db
    .prepare("SELECT id FROM papers WHERE child=? AND digest=?")
    .get(child, digest);
  if (prior) {
    if (paperCode && linkedCode(db, child, String(prior.id)) !== paperCode)
      throw new InputError("此图片已关联其他批改记录，请从原记录续核。");
    return { paperId: String(prior.id), jobId: "" };
  }
  const id = "paper-" + fingerprint(child + ":" + digest);
  const active = db
    .prepare(
      "SELECT json_extract(result_summary_json,'$.paperCode') code FROM media_jobs WHERE id=? AND status IN ('queued','processing')",
    )
    .get(id);
  if (active && paperCode && active.code !== paperCode)
    throw new InputError("此图片已在批改中，请等待完成。");
  const path = uploads.save(child, image);
  db.prepare(
    `INSERT INTO media_jobs(id,family_id,child_id,job_type,source_image_path,result_summary_json) VALUES(?,'local',?,'homework_grade',?,?)
     ON CONFLICT(id) DO UPDATE SET status='queued',attempt_count=0,error_message=NULL,updated_at=CURRENT_TIMESTAMP,
       result_summary_json=excluded.result_summary_json,source_image_path=excluded.source_image_path
     WHERE media_jobs.status='failed' AND media_jobs.child_id=excluded.child_id`,
  ).run(id, child, path, JSON.stringify({ digest, progress: 5, paperCode }));
  return { jobId: id, paperId: "" };
}
export function startRunner(ctx: Services) {
  const { db, uploads, provider, transaction } = ctx;
  const types = "job_type IN ('profile_reflect','homework_grade')";
  db.exec(
    "UPDATE media_jobs SET status='queued' WHERE status='processing' AND " +
      types,
  );
  let running = false,
    closed = false;
  async function tick() {
    if (closed || running) return;
    const row = db
      .prepare(
        "UPDATE media_jobs SET status='processing',attempt_count=attempt_count+1,updated_at=CURRENT_TIMESTAMP WHERE rowid=(SELECT rowid FROM media_jobs WHERE status='queued' AND " +
          types +
          " ORDER BY rowid LIMIT 1) RETURNING *",
      )
      .get();
    if (!row) return;
    running = true;
    const child = String(row.child_id),
      id = String(row.id);
    try {
      const payload = JSON.parse(String(row.result_summary_json));
      if (row.job_type === "profile_reflect") {
        const persist = await reflect(ctx, child, payload);
        if (!closed)
          transaction(() => {
            persist();
            db.prepare(
              "UPDATE media_jobs SET status='done',updated_at=CURRENT_TIMESTAMP WHERE id=?",
            ).run(id);
          });
      } else {
        const progress = (value: number) => {
          if (!closed)
            db.prepare(
              "UPDATE media_jobs SET result_summary_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
            ).run(JSON.stringify({ ...payload, progress: value }), id);
        };
        progress(20);
        const file = basename(String(row.source_image_path));
        const bytes = uploads.read(child, file);
        if (!bytes) throw Error("missing");
        const image =
          "data:image/" +
          file.split(".").pop() +
          ";base64," +
          bytes.toString("base64");
        const grade = Number(
          db.prepare("SELECT grade FROM children WHERE id=?").get(child)?.grade,
        );
        const lines = await readPaper(
          provider,
          image,
          grade,
          () => progress(60),
          payload.paperCode
            ? requirePaper(db, child, payload.paperCode)
            : undefined,
          (code) => {
            const paper = findPaper(db, child, code);
            if (paper) payload.paperCode = code;
            return paper;
          },
        );
        if (closed) return;
        transaction(() => {
          const paper = crypto.randomUUID();
          db.prepare(
            "INSERT OR IGNORE INTO papers VALUES(?,?,?,?,?,?,?,?)",
          ).run(
            paper,
            child,
            row.source_image_path,
            payload.digest,
            JSON.stringify(lines),
            1,
            Date.now(),
            id,
          );
          const stored = db
            .prepare("SELECT id FROM papers WHERE child=? AND digest=?")
            .get(child, payload.digest)!;
          db.prepare(
            "UPDATE media_jobs SET status='done',paper_id=?,result_summary_json=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
          ).run(
            stored.id,
            JSON.stringify({ progress: 100, paperCode: payload.paperCode }),
            id,
          );
        });
      }
    } catch {
      if (!closed)
        db.prepare(
          "UPDATE media_jobs SET status=?,error_message=?,updated_at=CURRENT_TIMESTAMP WHERE id=?",
        ).run(
          Number(row.attempt_count) < 2 ? "queued" : "failed",
          "任务未完成，请重试或手动核对。",
          id,
        );
    } finally {
      running = false;
    }
  }
  const timer = setInterval(() => void tick(), 150);
  timer.unref();
  return {
    tick,
    stop() {
      closed = true;
      clearInterval(timer);
    },
  };
}
