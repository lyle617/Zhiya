import {
  mapBehaviorToRating,
  schedule,
  releaseDue,
  type Behavior,
  type CardInput,
} from "@zhiya/fsrs-engine";
import type { DatabaseSync } from "node:sqlite";
import { dayOf } from "../growth.ts";
import { InputError } from "../../../../practice/engine.mjs";

export function review(
  db: DatabaseSync,
  child: string,
  id: string,
  behavior: Behavior,
  now: number,
  channel: string,
) {
  const mistake = db
    .prepare(
      "SELECT lifecycle_state,policy_json FROM mistakes m JOIN children c ON c.id=m.child_id WHERE m.id=? AND child_id=?",
    )
    .get(id, child);
  if (!mistake) throw new InputError("没有对应错题");
  const previous = db
    .prepare("SELECT * FROM fsrs_cards WHERE child_id=? AND mistake_id=?")
    .get(child, id);
  const prior = previous
    ? ({
        ...previous,
        due: new Date(String(previous.due)),
        last_review: new Date(String(previous.last_review)),
      } as unknown as CardInput)
    : undefined;
  const rating = mapBehaviorToRating(behavior);
  const { card, log } = schedule(
    prior,
    now,
    rating,
    JSON.parse(String(mistake.policy_json)).examMode === true,
  );
  const at = new Date(now).toISOString();
  const state = !behavior.correct
    ? "red_bud"
    : mistake.lifecycle_state === "red_bud" || rating === 2
      ? "yellow_bud"
      : "green_leaf";
  db.prepare(
    "UPDATE mistakes SET lifecycle_state=?,mastered_at=? WHERE id=? AND child_id=?",
  ).run(state, state === "green_leaf" ? at : null, id, child);
  db.prepare(
    `INSERT INTO fsrs_cards(id,child_id,mistake_id,state,due,stability,difficulty,elapsed_days,scheduled_days,reps,lapses,learning_steps,last_review) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
 ON CONFLICT(mistake_id) DO UPDATE SET state=excluded.state,due=excluded.due,stability=excluded.stability,difficulty=excluded.difficulty,elapsed_days=excluded.elapsed_days,scheduled_days=excluded.scheduled_days,reps=excluded.reps,lapses=excluded.lapses,learning_steps=excluded.learning_steps,last_review=excluded.last_review WHERE child_id=excluded.child_id`,
  ).run(
    id,
    child,
    id,
    card.state,
    card.due.toISOString(),
    card.stability,
    card.difficulty,
    previous
      ? Math.max(
          0,
          Math.floor(
            (now - Date.parse(String(previous.last_review))) / 86400000,
          ),
        )
      : 0,
    card.scheduled_days,
    card.reps,
    card.lapses,
    card.learning_steps,
    at,
  );
  db.prepare(
    "INSERT INTO fsrs_review_logs(id,child_id,card_id,rating,channel,duration_ms,reviewed_at,log_json) VALUES(?,?,?,?,?,?,?,?)",
  ).run(
    crypto.randomUUID(),
    child,
    id,
    rating,
    channel,
    behavior.durationMs,
    at,
    JSON.stringify(log),
  );
  return state;
}
export function usedToday(db: DatabaseSync, child: string, now: number) {
  const start = Date.parse(dayOf(now) + "T00:00:00+08:00");
  const used = Number(
    db
      .prepare(
        "SELECT count(*) AS n FROM fsrs_review_logs WHERE child_id=? AND channel='drill_review' AND reviewed_at>=?",
      )
      .get(child, new Date(start).toISOString())?.n,
  );
  const assigned = db
    .prepare(
      "SELECT count(*) AS n FROM tasks WHERE child=? AND kind='revisit' AND (day=? OR json_extract(progress,'$[0].at')>=?)",
    )
    .get(child, dayOf(now), start);
  return used + Number(assigned?.n);
}
export function dueCards(
  db: DatabaseSync,
  child: string,
  grade: number,
  now: number,
) {
  const used = usedToday(db, child, now);
  const rows = db
    .prepare(
      "SELECT m.id,m.plugin_type,m.lifecycle_state,c.due FROM fsrs_cards c JOIN mistakes m ON m.id=c.mistake_id AND m.child_id=c.child_id WHERE c.child_id=? AND m.plugin_type IS NOT NULL AND c.due<=? ORDER BY c.due LIMIT 32",
    )
    .all(child, new Date(now).toISOString());
  return releaseDue(
    rows.map((r) => ({
      id: String(r.id),
      type: String(r.plugin_type),
      state: String(r.lifecycle_state),
      due: Date.parse(String(r.due)),
    })),
    grade,
    now,
    used,
  );
}
