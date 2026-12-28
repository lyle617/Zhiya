import {
  sqliteTable,
  integer,
  text,
  real,
  primaryKey,
  unique,
  index,
} from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";
export const children = sqliteTable("children", {
  id: text("id").primaryKey(),
  name: text("name"),
  grade: integer("grade"),
  term: text("term"),
  minutes: integer("minutes"),
  interests: text("interests"),
  starsCount: integer("stars_count").notNull().default(0),
  textbookVersionsJson: text("textbook_versions_json").notNull().default("{}"),
  policyJson: text("policy_json").notNull().default("{}"),
  needsConfirmation: integer("needs_confirmation").notNull().default(0),
});
export const setting = sqliteTable("setting", {
  key: text("key").primaryKey(),
  value: text("value"),
});
export const plans = sqliteTable("plans", {
  id: text("id").primaryKey(),
  request: text("request"),
  taskIds: text("task_ids").notNull().default("[]"),
});
export const tasks = sqliteTable(
  "tasks",
  {
    id: text("id").primaryKey(),
    child: text("child").references(() => children.id),
    day: text("day"),
    kind: text("kind"),
    title: text("title"),
    items: text("items"),
    progress: text("progress"),
    created: integer("created"),
  },
  (t) => [index("task_scope").on(t.child, t.day)],
);
export const hints = sqliteTable(
  "hints",
  {
    task: text("task").references(() => tasks.id, { onDelete: "cascade" }),
    seq: integer("seq"),
  },
  (t) => [primaryKey({ columns: [t.task, t.seq] })],
);
export const coaching = sqliteTable(
  "coaching",
  {
    task: text("task").references(() => tasks.id, { onDelete: "cascade" }),
    seq: integer("seq"),
    level: integer("level"),
    body: text("body"),
  },
  (t) => [primaryKey({ columns: [t.task, t.seq, t.level] })],
);
export const retries = sqliteTable(
  "retries",
  {
    task: text("task").references(() => tasks.id, { onDelete: "cascade" }),
    seq: integer("seq"),
    digest: text("digest"),
  },
  (t) => [primaryKey({ columns: [t.task, t.seq, t.digest] })],
);
export const reviews = sqliteTable("reviews", {
  id: text("id").primaryKey(),
  child: text("child").references(() => children.id),
  kind: text("kind"),
  body: text("body"),
  created: integer("created"),
});
export const papers = sqliteTable(
  "papers",
  {
    id: text("id").primaryKey(),
    child: text("child").references(() => children.id),
    image: text("image"),
    digest: text("digest"),
    body: text("body"),
    version: integer("version"),
    created: integer("created"),
    request: text("request"),
  },
  (t) => [unique().on(t.child, t.digest)],
);
export const kbMeta = sqliteTable("kb_meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});
export const families = sqliteTable("families", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  parentPinHash: text("parent_pin_hash").notNull(),
  createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
});
export const dailyChecklists = sqliteTable(
  "daily_checklists",
  {
    id: text("id").primaryKey(),
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    targetDate: text("target_date").notNull(),
    estimatedMinutes: integer("estimated_minutes").notNull().default(0),
    dispatchedBy: text("dispatched_by").notNull().default("parent"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [unique().on(t.childId, t.targetDate)],
);
export const dailyChecklistItems = sqliteTable(
  "daily_checklist_items",
  {
    id: text("id").primaryKey(),
    checklistId: text("checklist_id")
      .notNull()
      .references(() => dailyChecklists.id, { onDelete: "cascade" }),
    taskType: text("task_type").notNull(),
    title: text("title").notNull(),
    payloadJson: text("payload_json").notNull(),
    estimatedMin: integer("estimated_min").notNull().default(3),
    status: text("status").notNull().default("pending"),
    receiptJson: text("receipt_json"),
    completedAt: text("completed_at"),
  },
  (t) => [index("idx_checklist_items_cid").on(t.checklistId)],
);
export const childNodeMastery = sqliteTable(
  "child_node_mastery",
  {
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    nodeId: text("node_id").notNull(),
    masteryScore: real("mastery_score").notNull().default(0.5),
    status: text("status").notNull().default("unlearned"),
    recentErrorStreak: integer("recent_error_streak").notNull().default(0),
    updatedAt: text("updated_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [primaryKey({ columns: [t.childId, t.nodeId] })],
);
export const studentProfiles = sqliteTable("student_profiles", {
  childId: text("child_id")
    .primaryKey()
    .references(() => children.id, { onDelete: "cascade" }),
  interestsJson: text("interests_json").notNull().default("[]"),
  learningStyleJson: text("learning_style_json").notNull().default("{}"),
  errorFingerprintJson: text("error_fingerprint_json").notNull().default("[]"),
  praisePreference: text("praise_preference").default("specific_step"),
  parentNotes: text("parent_notes").default(""),
  compactSummaryMd: text("compact_summary_md").notNull().default(""),
  version: integer("version").notNull().default(1),
  updatedAt: text("updated_at").default(sql`CURRENT_TIMESTAMP`),
});
export const studentProfileEvidences = sqliteTable(
  "student_profile_evidences",
  {
    id: text("id").primaryKey(),
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    dimension: text("dimension").notNull(),
    traitKey: text("trait_key").notNull(),
    traitLabel: text("trait_label").notNull(),
    confidence: real("confidence").notNull().default(0.6),
    evidenceRefsJson: text("evidence_refs_json").notNull().default("[]"),
    parentStatus: text("parent_status").notNull().default("unverified"),
    decayAt: text("decay_at"),
    updatedAt: text("updated_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [
    index("idx_profile_ev_child").on(t.childId, t.dimension, t.parentStatus),
  ],
);
export const kbDocuments = sqliteTable("kb_documents", {
  id: text("id").primaryKey(),
  childId: text("child_id")
    .notNull()
    .references(() => children.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  sourcePath: text("source_path"),
  createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
});
export const kbChunks = sqliteTable(
  "kb_chunks",
  {
    rowid: integer("rowid").primaryKey(),
    id: text("id").notNull().unique(),
    familyId: text("family_id").notNull(),
    childId: text("child_id").references(() => children.id, {
      onDelete: "cascade",
    }),
    documentId: text("document_id").references(() => kbDocuments.id),
    kbTrack: text("kb_track").notNull(),
    subject: text("subject").notNull(),
    gradeMin: integer("grade_min").notNull().default(1),
    gradeMax: integer("grade_max").notNull().default(6),
    nodeId: text("node_id"),
    title: text("title").notNull(),
    content: text("content").notNull(),
    metadataJson: text("metadata_json").notNull().default("{}"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [
    index("idx_pkb_scope").on(t.familyId, t.childId, t.kbTrack, t.subject),
  ],
);
export const mediaJobs = sqliteTable(
  "media_jobs",
  {
    id: text("id").primaryKey(),
    familyId: text("family_id").notNull(),
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    jobType: text("job_type").notNull(),
    status: text("status").notNull().default("queued"),
    paperId: text("paper_id"),
    sourceImagePath: text("source_image_path"),
    processedImagePath: text("processed_image_path"),
    attemptCount: integer("attempt_count").notNull().default(0),
    modelUsed: text("model_used"),
    errorMessage: text("error_message"),
    resultSummaryJson: text("result_summary_json"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text("updated_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [index("idx_jobs_status_created").on(t.status, t.createdAt)],
);
export const gradingItems = sqliteTable(
  "grading_items",
  {
    id: text("id").primaryKey(),
    jobId: text("job_id")
      .notNull()
      .references(() => mediaJobs.id, { onDelete: "cascade" }),
    itemIndex: integer("item_index").notNull(),
    box2dJson: text("box_2d_json").notNull(),
    cropImagePath: text("crop_image_path"),
    questionText: text("question_text").notNull(),
    studentAnswerRaw: text("student_answer_raw"),
    expectedAnswer: text("expected_answer"),
    aiVerdict: text("ai_verdict").notNull(),
    sandboxVerdict: text("sandbox_verdict"),
    confidence: real("confidence").notNull().default(0.0),
    parentOverride: text("parent_override"),
    errorCategory: text("error_category"),
    mappedNodeId: text("mapped_node_id"),
    archivedMistakeId: text("archived_mistake_id"),
  },
  (t) => [index("idx_grading_items_job").on(t.jobId)],
);
export const mistakes = sqliteTable(
  "mistakes",
  {
    id: text("id").primaryKey(),
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    subject: text("subject").notNull(),
    itemKind: text("item_kind").notNull(),
    pluginType: text("plugin_type"),
    drillPayloadJson: text("drill_payload_json"),
    nodeId: text("node_id"),
    sourceGradingItemId: text("source_grading_item_id").references(
      () => gradingItems.id,
    ),
    stemText: text("stem_text").notNull(),
    cropImagePath: text("crop_image_path"),
    wrongAnswer: text("wrong_answer"),
    correctAnswer: text("correct_answer").notNull(),
    errorCategory: text("error_category").notNull().default("unknown"),
    lifecycleState: text("lifecycle_state").notNull().default("red_bud"),
    createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
    masteredAt: text("mastered_at"),
  },
  (t) => [index("idx_mistakes_child_state").on(t.childId, t.lifecycleState)],
);
export const fsrsCards = sqliteTable(
  "fsrs_cards",
  {
    id: text("id").primaryKey(),
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    mistakeId: text("mistake_id")
      .notNull()
      .unique()
      .references(() => mistakes.id, { onDelete: "cascade" }),
    state: integer("state").notNull().default(0),
    due: text("due").notNull(),
    stability: real("stability").notNull().default(0.0),
    difficulty: real("difficulty").notNull().default(0.0),
    elapsedDays: integer("elapsed_days").notNull().default(0),
    scheduledDays: integer("scheduled_days").notNull().default(0),
    reps: integer("reps").notNull().default(0),
    lapses: integer("lapses").notNull().default(0),
    learningSteps: integer("learning_steps").notNull().default(0),
    lastReview: text("last_review"),
  },
  (t) => [index("idx_fsrs_child_due").on(t.childId, t.due)],
);
export const fsrsReviewLogs = sqliteTable("fsrs_review_logs", {
  childId: text("child_id")
    .notNull()
    .references(() => children.id, { onDelete: "cascade" }),
  id: text("id").primaryKey(),
  cardId: text("card_id")
    .notNull()
    .references(() => fsrsCards.id, { onDelete: "cascade" }),
  rating: integer("rating").notNull(),
  channel: text("channel").notNull(),
  durationMs: integer("duration_ms"),
  logJson: text("log_json"),
  reviewedAt: text("reviewed_at").default(sql`CURRENT_TIMESTAMP`),
});
export const generatedPapers = sqliteTable("generated_papers", {
  id: text("id").primaryKey(),
  paperCode: text("paper_code").notNull().unique(),
  childId: text("child_id")
    .notNull()
    .references(() => children.id, { onDelete: "cascade" }),
  paperKind: text("paper_kind").notNull(),
  title: text("title").notNull(),
  layoutMode: text("layout_mode").notNull().default("large"),
  status: text("status").notNull().default("printed"),
  createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
});
export const paperItems = sqliteTable("paper_items", {
  id: text("id").primaryKey(),
  paperId: text("paper_id")
    .notNull()
    .references(() => generatedPapers.id, { onDelete: "cascade" }),
  seqNo: integer("seq_no").notNull(),
  sourceType: text("source_type").notNull(),
  mistakeId: text("mistake_id").references(() => mistakes.id),
  nodeId: text("node_id"),
  questionPayloadJson: text("question_payload_json").notNull(),
  qualityGateJson: text("quality_gate_json"),
});
export const tutorSessions = sqliteTable(
  "tutor_sessions",
  {
    id: text("id").primaryKey(),
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    mistakeId: text("mistake_id").references(() => mistakes.id),
    mode: text("mode").notNull(),
    socraticStage: integer("socratic_stage").notNull().default(1),
    stuckRounds: integer("stuck_rounds").notNull().default(0),
    status: text("status").notNull().default("active"),
    resumeAnchorJson: text("resume_anchor_json"),
    updatedAt: text("updated_at").default(sql`CURRENT_TIMESTAMP`),
  },
  (t) => [index("idx_tutor_child_status").on(t.childId, t.status, t.updatedAt)],
);
export const tutorMessages = sqliteTable("tutor_messages", {
  id: text("id").primaryKey(),
  sessionId: text("session_id")
    .notNull()
    .references(() => tutorSessions.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  optionsJson: text("options_json"),
  scratchpadImagePath: text("scratchpad_image_path"),
  interrupted: integer("interrupted").notNull().default(0),
  createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
});
export const aiRouteConfigs = sqliteTable("ai_route_configs", {
  taskKey: text("task_key").primaryKey(),
  providerType: text("provider_type").notNull(),
  baseUrl: text("base_url").notNull(),
  modelId: text("model_id").notNull(),
  thinkingBudget: text("thinking_budget").default("medium"),
  encryptedApiKey: text("encrypted_api_key"),
  fallbackConfigJson: text("fallback_config_json"),
  timeoutMs: integer("timeout_ms").notNull().default(30000),
  updatedAt: text("updated_at").default(sql`CURRENT_TIMESTAMP`),
});
export const aiTelemetryLogs = sqliteTable("ai_telemetry_logs", {
  id: text("id").primaryKey(),
  taskKey: text("task_key").notNull(),
  modelId: text("model_id").notNull(),
  latencyMs: integer("latency_ms").notNull(),
  inputTokens: integer("input_tokens").default(0),
  outputTokens: integer("output_tokens").default(0),
  qualityBlocked: integer("quality_blocked").notNull().default(0),
  blockReason: text("block_reason"),
  createdAt: text("created_at").default(sql`CURRENT_TIMESTAMP`),
});
export const drillGames = sqliteTable("drill_games", {
  id: text("id").primaryKey(),
  childId: text("child_id")
    .notNull()
    .references(() => children.id, { onDelete: "cascade" }),
  taskId: text("task_id")
    .unique()
    .references(() => tasks.id, { onDelete: "cascade" }),
  cardsJson: text("cards_json").notNull(),
});
export const drillRounds = sqliteTable(
  "drill_rounds",
  {
    id: text("id").primaryKey(),
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    pluginType: text("plugin_type").notNull(),
    payloadJson: text("payload_json").notNull(),
    mistakeId: text("mistake_id").references(() => mistakes.id),
    startedAt: integer("started_at").notNull(),
    answer: text("answer"),
    resultJson: text("result_json"),
  },
  (t) => [index("idx_rounds_child").on(t.childId, t.startedAt)],
);

export const reflectionStreaks = sqliteTable(
  "reflection_streaks",
  {
    childId: text("child_id").references(() => children.id, {
      onDelete: "cascade",
    }),
    topic: text("topic"),
    wins: integer("wins").notNull(),
  },
  (t) => [primaryKey({ columns: [t.childId, t.topic] })],
);

export const poemRecitations = sqliteTable(
  "poem_recitations",
  {
    id: text("id").primaryKey(),
    childId: text("child_id")
      .notNull()
      .references(() => children.id, { onDelete: "cascade" }),
    poemId: text("poem_id").notNull(),
    title: text("title").notNull(),
    mode: text("mode").notNull(),
    accuracy: real("accuracy").notNull(),
    hintsUsed: integer("hints_used").notNull().default(0),
    starsEarned: integer("stars_earned").notNull().default(0),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    index("idx_poem_recitations_child").on(t.childId, t.poemId, t.createdAt),
  ],
);
