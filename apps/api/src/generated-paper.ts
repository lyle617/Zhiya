import { randomInt, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { InputError } from "@zhiya/shared";
import type { TaskRow } from "./db/client.ts";
import { units } from "./context.ts";
import { review } from "./db/reviews.ts";

export const codeSchema = z.string().regex(/^ZY-[2-9A-HJ-NP-Z]{6}$/);
const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
type Question = {
  stem: string;
  answer: string;
  unit: string;
  subject?: string;
  type?: string;
  options?: string[];
  explanation?: string;
};
export function generatePaper(
  db: DatabaseSync,
  task: TaskRow,
  layoutMode: "large" | "compact",
) {
  const existing = db
    .prepare(
      "UPDATE generated_papers SET layout_mode=? WHERE id=? AND child_id=? RETURNING paper_code,status",
    )
    .get(layoutMode, task.id, task.child);
  if (existing)
    return {
      id: task.id,
      paperCode: String(existing.paper_code),
      status: String(existing.status),
      layoutMode,
    };
  let paperCode: string;
  do {
    paperCode =
      "ZY-" +
      Array.from(
        { length: 6 },
        () => alphabet[randomInt(alphabet.length)],
      ).join("");
  } while (
    db
      .prepare("SELECT 1 FROM generated_papers WHERE paper_code=?")
      .get(paperCode)
  );
  db.prepare(
    "INSERT INTO generated_papers(id,paper_code,child_id,paper_kind,title,layout_mode) VALUES(?,?,?,?,?,?)",
  ).run(task.id, paperCode, task.child, task.kind, task.title, layoutMode);
  const insert = db.prepare(
    "INSERT INTO paper_items(id,paper_id,seq_no,source_type,mistake_id,node_id,question_payload_json) VALUES(?,?,?,?,?,?,?)",
  );
  const find = db.prepare(
    "SELECT id FROM mistakes WHERE child_id=? AND stem_text=? AND correct_answer=? AND lifecycle_state<>'green_leaf' ORDER BY (node_id=?) DESC,rowid DESC LIMIT 1",
  );
  const items: Question[] = JSON.parse(task.items);
  items.forEach(
    ({ stem, answer, options, type, explanation, subject, unit }, i) => {
      const mistake = find.get(task.child, stem, answer, unit);
      const payload = {
        stem,
        answer,
        options: options ?? [],
        type: type ?? "填空",
        explanation: explanation ?? "",
        subject: subject ?? units.find((u) => u.id === unit)?.subject ?? "综合",
        unit,
      };
      insert.run(
        randomUUID(),
        task.id,
        i + 1,
        task.kind,
        mistake?.id ?? null,
        unit,
        JSON.stringify(payload),
      );
    },
  );
  return { id: task.id, paperCode, status: "printed", layoutMode };
}
export function findPaper(db: DatabaseSync, child: string, paperCode: string) {
  const row = db
    .prepare(
      "SELECT id,title,status FROM generated_papers WHERE paper_code=? AND child_id=?",
    )
    .get(paperCode, child);
  if (!row) return;
  const items = db
    .prepare(
      "SELECT id,seq_no,mistake_id,question_payload_json FROM paper_items WHERE paper_id=? ORDER BY seq_no",
    )
    .all(row.id)
    .map((r) => ({
      ...(JSON.parse(String(r.question_payload_json)) as Question),
      id: String(r.id),
      number: String(r.seq_no),
      mistakeId: r.mistake_id ? String(r.mistake_id) : null,
    }));
  return {
    id: String(row.id),
    title: String(row.title),
    status: String(row.status),
    paperCode,
    items,
  };
}
export type ExpectedPaper = NonNullable<ReturnType<typeof findPaper>>;
export function requirePaper(db: DatabaseSync, child: string, code: string) {
  const paper = findPaper(db, child, code);
  if (!paper) throw new InputError("未找到当前孩子的巩固卷，请核对卷号。");
  return paper;
}
export function linkedCode(db: DatabaseSync, child: string, id: string) {
  const row = db
    .prepare(
      "SELECT json_extract(result_summary_json,'$.paperCode') AS code FROM media_jobs WHERE child_id=? AND paper_id=? AND json_valid(result_summary_json) AND json_extract(result_summary_json,'$.paperCode') IS NOT NULL LIMIT 1",
    )
    .get(child, id);
  return row ? String(row.code) : undefined;
}
export function gradePaper(
  db: DatabaseSync,
  child: string,
  paper: ExpectedPaper,
  correct: Set<string>,
  now: number,
  allResolved: boolean,
) {
  db.prepare(
    "UPDATE generated_papers SET status=? WHERE id=? AND child_id=?",
  ).run(allResolved ? "graded" : "partial", paper.id, child);
  const claim = db.prepare(
    "UPDATE paper_items SET quality_gate_json=json_set(coalesce(quality_gate_json,'{}'),'$.reviewedAt',?) WHERE id=? AND paper_id=? AND json_extract(quality_gate_json,'$.reviewedAt') IS NULL",
  );
  for (const item of paper.items) {
    if (
      item.mistakeId &&
      correct.has(item.number) &&
      claim.run(now, item.id, paper.id).changes
    ) {
      review(
        db,
        child,
        item.mistakeId,
        { correct: true, hintsUsed: 0, durationMs: 15000, isQuickOral: false },
        now,
        "paper_qr",
      );
    }
  }
}
