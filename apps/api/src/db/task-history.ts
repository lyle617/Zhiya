import type { DatabaseSync } from "node:sqlite";
import type { TaskRow } from "./client.ts";
import type { Attempt } from "../growth.ts";
import { review } from "./reviews.ts";
import { bank } from "../questions.ts";

const subjects = new Map<string, string>(
  bank.units.map((unit: { id: string; subject: string }) => [
    unit.id,
    unit.subject,
  ]),
);
export function recordAttempt(
  db: DatabaseSync,
  row: TaskRow,
  index: number,
  attempt: Attempt,
) {
  const id = row.id + ":" + index;
  const item = JSON.parse(row.items)[index];
  const behavior = {
    correct: attempt.correct,
    hintsUsed: Number(!!attempt.help),
    durationMs: 0,
    isQuickOral: row.kind === "oral",
  };
  if (!attempt.correct) {
    const result = db
      .prepare(
        `INSERT OR IGNORE INTO mistakes(id,child_id,subject,item_kind,node_id,stem_text,wrong_answer,correct_answer)
 VALUES (?,?,?,?,?,?,?,?)`,
      )
      .run(
        id,
        row.child,
        subjects.get(item.unit) ?? "综合",
        item.voice ? "dictation_word" : "question",
        item.unit,
        item.stem,
        attempt.value,
        item.answer,
      );
    if (result.changes)
      review(db, row.child, id, behavior, attempt.at, "answer");
    if (attempt.correction)
      review(
        db,
        row.child,
        id,
        { ...behavior, correct: true, hintsUsed: 1 },
        attempt.correction.at,
        "correction",
      );
  }
  if (row.kind === "revisit") {
    const older = db
      .prepare(
        "SELECT id FROM mistakes WHERE child_id=? AND node_id=? AND item_kind=? AND id<>? AND lifecycle_state<>'red_bud'",
      )
      .all(
        row.child,
        item.unit,
        item.voice ? "dictation_word" : "question",
        id,
      );
    for (const old of older)
      review(db, row.child, String(old.id), behavior, attempt.at, "revisit");
  }
}
export function saveProgress(
  db: DatabaseSync,
  row: TaskRow,
  progress: Attempt[],
  index: number,
) {
  const result = db
    .prepare(
      "UPDATE tasks SET progress=? WHERE id=? AND child=? AND progress=?",
    )
    .run(JSON.stringify(progress), row.id, row.child, row.progress);
  if (!result.changes) throw Error("进度已变更");
  recordAttempt(db, row, index, progress[index]);
}
export function syncHistory(db: DatabaseSync) {
  db.exec(`
 CREATE TRIGGER IF NOT EXISTS task_added AFTER INSERT ON tasks BEGIN
 INSERT OR IGNORE INTO daily_checklists(id,child_id,target_date) VALUES(NEW.child||':'||NEW.day,NEW.child,NEW.day);
 INSERT INTO daily_checklist_items(id,checklist_id,task_type,title,payload_json,status,receipt_json)
 VALUES(NEW.id,NEW.child||':'||NEW.day,NEW.kind,NEW.title,json_object('task',NEW.id),CASE WHEN json_array_length(NEW.progress)=json_array_length(NEW.items) THEN 'completed' ELSE 'pending' END, NEW.progress);
 END;
 CREATE TRIGGER IF NOT EXISTS task_changed AFTER UPDATE OF progress ON tasks BEGIN
 UPDATE daily_checklist_items SET receipt_json=NEW.progress,status=CASE WHEN json_array_length(NEW.progress)=json_array_length(NEW.items) THEN 'completed' ELSE 'active' END WHERE id=NEW.id;
 END;
 CREATE TRIGGER IF NOT EXISTS task_removed AFTER DELETE ON tasks BEGIN
 DELETE FROM daily_checklist_items WHERE id=OLD.id;
 END;`);
  if (db.prepare("SELECT 1 FROM setting WHERE key='step1_history'").get())
    return;
  db.exec(`INSERT OR IGNORE INTO daily_checklists(id,child_id,target_date) SELECT child||':'||day,child,day FROM tasks;
 INSERT OR IGNORE INTO daily_checklist_items(id,checklist_id,task_type,title,payload_json,status,receipt_json)
 SELECT id,child||':'||day,kind,title,json_object('task',id),CASE WHEN json_array_length(progress)=json_array_length(items) THEN 'completed' WHEN progress='[]' THEN 'pending' ELSE 'active' END,progress FROM tasks;`);
  for (const row of db
    .prepare("SELECT * FROM tasks WHERE progress<>'[]' ORDER BY created,rowid")
    .all() as TaskRow[]) {
    const attempts: Attempt[] = JSON.parse(row.progress);
    attempts.forEach((attempt, index) =>
      recordAttempt(db, row, index, attempt),
    );
  }
  db.prepare("INSERT INTO setting VALUES('step1_history','1')").run();
}
