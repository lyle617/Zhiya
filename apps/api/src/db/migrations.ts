import type { DatabaseSync } from "node:sqlite";
export function migrate(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS student_logins (
    child TEXT PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
    username TEXT NOT NULL UNIQUE, verifier TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS children(id TEXT PRIMARY KEY,name TEXT,grade INTEGER,term TEXT,minutes INTEGER,interests TEXT);
CREATE TABLE IF NOT EXISTS setting(key TEXT PRIMARY KEY,value TEXT);
CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY,request TEXT);
CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,child TEXT REFERENCES children,day TEXT,kind TEXT,title TEXT,items TEXT,progress TEXT,created INTEGER);
CREATE INDEX IF NOT EXISTS task_scope ON tasks(child,day);
CREATE TABLE IF NOT EXISTS hints(task TEXT REFERENCES tasks ON DELETE CASCADE, seq INTEGER, PRIMARY KEY(task,seq));
CREATE TABLE IF NOT EXISTS coaching(task TEXT REFERENCES tasks ON DELETE CASCADE, seq INTEGER, level INTEGER, body TEXT, PRIMARY KEY(task,seq,level));
CREATE TABLE IF NOT EXISTS retries(task TEXT REFERENCES tasks ON DELETE CASCADE, seq INTEGER, digest TEXT, PRIMARY KEY(task,seq,digest));
CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,child TEXT REFERENCES children,kind TEXT,body TEXT,created INTEGER);
CREATE TABLE IF NOT EXISTS papers(id TEXT PRIMARY KEY,child TEXT REFERENCES children,image TEXT,digest TEXT,body TEXT,version INTEGER,created INTEGER,request TEXT,UNIQUE(child,digest));

CREATE TABLE IF NOT EXISTS kb_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS families (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_pin_hash TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS daily_checklists (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  target_date TEXT NOT NULL,
  estimated_minutes INTEGER NOT NULL DEFAULT 0,
  dispatched_by TEXT NOT NULL DEFAULT 'parent',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(child_id, target_date)
);
CREATE TABLE IF NOT EXISTS daily_checklist_items (
  id TEXT PRIMARY KEY,
  checklist_id TEXT NOT NULL REFERENCES daily_checklists(id) ON DELETE CASCADE,
  task_type TEXT NOT NULL,
  title TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  estimated_min INTEGER NOT NULL DEFAULT 3,
  status TEXT NOT NULL DEFAULT 'pending',
  receipt_json TEXT,
  completed_at DATETIME
);
CREATE INDEX IF NOT EXISTS idx_checklist_items_cid ON daily_checklist_items(checklist_id);
CREATE TABLE IF NOT EXISTS child_node_mastery (
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  node_id TEXT NOT NULL,
  mastery_score REAL NOT NULL DEFAULT 0.5 CHECK (mastery_score BETWEEN 0.0 AND 1.0),
  status TEXT NOT NULL DEFAULT 'unlearned',
  recent_error_streak INTEGER NOT NULL DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (child_id, node_id)
);
CREATE TABLE IF NOT EXISTS student_profiles (
  child_id TEXT PRIMARY KEY REFERENCES children(id) ON DELETE CASCADE,
  interests_json TEXT NOT NULL DEFAULT '[]',
  learning_style_json TEXT NOT NULL DEFAULT '{}',
  error_fingerprint_json TEXT NOT NULL DEFAULT '[]',
  praise_preference TEXT DEFAULT 'specific_step',
  parent_notes TEXT DEFAULT '',
  compact_summary_md TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS student_profile_evidences (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  dimension TEXT NOT NULL,
  trait_key TEXT NOT NULL,
  trait_label TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0.6 CHECK (confidence BETWEEN 0.0 AND 1.0),
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  parent_status TEXT NOT NULL DEFAULT 'unverified',
  decay_at DATETIME,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_profile_ev_child ON student_profile_evidences(child_id, dimension, parent_status);
CREATE TABLE IF NOT EXISTS kb_documents (
 id TEXT PRIMARY KEY,
 child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 source_path TEXT,
 created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS kb_chunks (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  family_id TEXT NOT NULL,
  child_id TEXT REFERENCES children(id) ON DELETE CASCADE,
  document_id TEXT REFERENCES kb_documents(id),
  kb_track TEXT NOT NULL,
  subject TEXT NOT NULL,
  grade_min INTEGER NOT NULL DEFAULT 1,
  grade_max INTEGER NOT NULL DEFAULT 6,
  node_id TEXT,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_pkb_scope ON kb_chunks(family_id, child_id, kb_track, subject);
CREATE TABLE IF NOT EXISTS media_jobs (
  id TEXT PRIMARY KEY,
  family_id TEXT NOT NULL,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  job_type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  paper_id TEXT,
  source_image_path TEXT,
  processed_image_path TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  model_used TEXT,
  error_message TEXT,
  result_summary_json TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_jobs_status_created ON media_jobs(status, created_at);
CREATE TABLE IF NOT EXISTS grading_items (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES media_jobs(id) ON DELETE CASCADE,
  item_index INTEGER NOT NULL,
  box_2d_json TEXT NOT NULL,
  crop_image_path TEXT,
  question_text TEXT NOT NULL,
  student_answer_raw TEXT,
  expected_answer TEXT,
  ai_verdict TEXT NOT NULL,
  sandbox_verdict TEXT,
  confidence REAL NOT NULL DEFAULT 0.0,
  parent_override TEXT,
  error_category TEXT,
  mapped_node_id TEXT,
  archived_mistake_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_grading_items_job ON grading_items(job_id);
CREATE TABLE IF NOT EXISTS mistakes (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  item_kind TEXT NOT NULL,
  plugin_type TEXT,
  drill_payload_json TEXT,
  node_id TEXT,
  source_grading_item_id TEXT REFERENCES grading_items(id),
  stem_text TEXT NOT NULL,
  crop_image_path TEXT,
  wrong_answer TEXT,
  correct_answer TEXT NOT NULL,
  error_category TEXT NOT NULL DEFAULT 'unknown',
  lifecycle_state TEXT NOT NULL DEFAULT 'red_bud',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  mastered_at DATETIME
);
CREATE INDEX IF NOT EXISTS idx_mistakes_child_state ON mistakes(child_id, lifecycle_state);
CREATE TABLE IF NOT EXISTS fsrs_cards (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  mistake_id TEXT NOT NULL UNIQUE REFERENCES mistakes(id) ON DELETE CASCADE,
  state INTEGER NOT NULL DEFAULT 0,
  due DATETIME NOT NULL,
  stability REAL NOT NULL DEFAULT 0.0,
  difficulty REAL NOT NULL DEFAULT 0.0,
  elapsed_days INTEGER NOT NULL DEFAULT 0,
  scheduled_days INTEGER NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  learning_steps INTEGER NOT NULL DEFAULT 0,
  last_review DATETIME
);
CREATE INDEX IF NOT EXISTS idx_fsrs_child_due ON fsrs_cards(child_id, due);
CREATE TABLE IF NOT EXISTS fsrs_review_logs (
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  id TEXT PRIMARY KEY,
  card_id TEXT NOT NULL REFERENCES fsrs_cards(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 4),
  channel TEXT NOT NULL,
  duration_ms INTEGER,
  log_json TEXT,
  reviewed_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS generated_papers (
  id TEXT PRIMARY KEY,
  paper_code TEXT NOT NULL UNIQUE,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  paper_kind TEXT NOT NULL,
  title TEXT NOT NULL,
  layout_mode TEXT NOT NULL DEFAULT 'large',
  status TEXT NOT NULL DEFAULT 'printed',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS paper_items (
  id TEXT PRIMARY KEY,
  paper_id TEXT NOT NULL REFERENCES generated_papers(id) ON DELETE CASCADE,
  seq_no INTEGER NOT NULL,
  source_type TEXT NOT NULL,
  mistake_id TEXT REFERENCES mistakes(id),
  node_id TEXT,
  question_payload_json TEXT NOT NULL,
  quality_gate_json TEXT
);
CREATE TABLE IF NOT EXISTS tutor_sessions (
  id TEXT PRIMARY KEY,
  child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
  mistake_id TEXT REFERENCES mistakes(id),
  mode TEXT NOT NULL,
  socratic_stage INTEGER NOT NULL DEFAULT 1,
  stuck_rounds INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  resume_anchor_json TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_tutor_child_status ON tutor_sessions(child_id, status, updated_at DESC);
CREATE TABLE IF NOT EXISTS tutor_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES tutor_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  options_json TEXT,
  scratchpad_image_path TEXT,
  interrupted BOOLEAN NOT NULL DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS ai_route_configs (
  task_key TEXT PRIMARY KEY,
  provider_type TEXT NOT NULL,
  base_url TEXT NOT NULL,
  model_id TEXT NOT NULL,
  thinking_budget TEXT DEFAULT 'medium',
  encrypted_api_key TEXT,
  fallback_config_json TEXT,
  timeout_ms INTEGER NOT NULL DEFAULT 30000,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS ai_telemetry_logs (
  id TEXT PRIMARY KEY,
  task_key TEXT NOT NULL,
  model_id TEXT NOT NULL,
  latency_ms INTEGER NOT NULL,
  input_tokens INTEGER DEFAULT 0,
  output_tokens INTEGER DEFAULT 0,
  quality_blocked BOOLEAN NOT NULL DEFAULT 0,
  block_reason TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS reflection_streaks(child_id TEXT REFERENCES children(id) ON DELETE CASCADE,topic TEXT,wins INTEGER NOT NULL,PRIMARY KEY(child_id,topic));
CREATE TABLE IF NOT EXISTS poem_recitations(
 id TEXT PRIMARY KEY, child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
 poem_id TEXT NOT NULL,title TEXT NOT NULL,mode TEXT NOT NULL,accuracy REAL NOT NULL,
 hints_used INTEGER NOT NULL DEFAULT 0,stars_earned INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_poem_recitations_child ON poem_recitations(child_id,poem_id,created_at);
CREATE TABLE IF NOT EXISTS drill_games (
 id TEXT PRIMARY KEY, child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
 task_id TEXT UNIQUE REFERENCES tasks(id) ON DELETE CASCADE, cards_json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS drill_rounds (
 id TEXT PRIMARY KEY,
 child_id TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
 plugin_type TEXT NOT NULL,
 payload_json TEXT NOT NULL,
 mistake_id TEXT REFERENCES mistakes(id),
 started_at INTEGER NOT NULL,
 answer TEXT,
 result_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_rounds_child ON drill_rounds(child_id,started_at);`);
  db.exec(`CREATE TABLE IF NOT EXISTS island_progress (
    child TEXT NOT NULL REFERENCES children(id) ON DELETE CASCADE,
    mode TEXT NOT NULL, subject TEXT NOT NULL, clears INTEGER NOT NULL,
    next_count INTEGER NOT NULL, PRIMARY KEY(child,mode,subject)
  )`);
  const columns = db.prepare("PRAGMA table_info(children)").all();
  if (!columns.some((c) => c.name === "needs_confirmation"))
    db.exec(
      "ALTER TABLE children ADD COLUMN needs_confirmation INTEGER NOT NULL DEFAULT 0",
    );
  if (
    !db
      .prepare("PRAGMA table_info(plans)")
      .all()
      .some((c) => c.name === "task_ids")
  )
    db.exec("ALTER TABLE plans ADD COLUMN task_ids TEXT NOT NULL DEFAULT '[]'");
  if (!columns.some((c) => c.name === "stars_count"))
    db.exec(
      "ALTER TABLE children ADD COLUMN stars_count INTEGER NOT NULL DEFAULT 0",
    );
  for (const name of ["textbook_versions_json", "policy_json"]) {
    if (!columns.some((c) => c.name === name))
      db.exec(
        "ALTER TABLE children ADD COLUMN " +
          name +
          " TEXT NOT NULL DEFAULT '{}'",
      );
  }
  db.exec(`CREATE INDEX IF NOT EXISTS task_active ON tasks(child) WHERE json_array_length(progress)<json_array_length(items);
 CREATE INDEX IF NOT EXISTS paper_scope ON papers(child,created);
 CREATE INDEX IF NOT EXISTS review_scope ON reviews(child,created);`);
}
