import type { DatabaseSync } from "node:sqlite";
import { registry } from "@zhiya/practice-plugins";
import {
  drillNames,
  drillType,
  type DrillType,
  type GameMode,
} from "@zhiya/shared";
import { courses } from "./context.ts";
import type { TaskRow } from "./db/client.ts";
import { dayOf, type Attempt } from "./growth.ts";
import { fingerprint } from "./questions.ts";

export type TaskOrigin = "free_drill" | "assigned_drill";

export type StoredGameCard = {
  id: string;
  stem: string;
  options: string[];
  answer: string;
  first?: Attempt;
  missedId?: string;
  pluginType?: string;
  unit?: string;
  gameMode?: GameMode;
  createdAt?: number;
};

export type UnifiedItem = {
  stem: string;
  unit: string;
  answer?: string;
  explanation?: string;
  options?: string[];
  voice?: string;
  cropFile?: string;
  subject?: string;
  pluginType?: DrillType;
  gameMode?: GameMode;
  self?: boolean;
  type?: string;
  level?: string;
  source?: string;
  key?: string;
  [k: string]: unknown;
};

export type UnifiedTask = {
  id: string;
  child: string;
  day: string;
  kind: string;
  title: string;
  created: number;
  items: UnifiedItem[];
  progress: Attempt[];
  origin?: TaskOrigin;
  self?: boolean;
  pluginType?: DrillType;
  gameMode?: GameMode;
  solvedCount?: number;
  started?: boolean;
  /** Number of total cards in the underlying drill game (when partial). */
  plannedCount?: number;
  /** Optional per-attempt error tags / categories for weekly diagnosis. */
  errorTags?: (string | undefined)[];
};

type DrillRoundRow = {
  id: string;
  plugin_type: string;
  payload_json: string;
  mistake_id: string | null;
  started_at: number;
  answer: string | null;
  result_json: string | null;
};

type DrillGameRow = {
  id: string;
  child_id: string;
  task_id: string | null;
  cards_json: string;
};

const courseById = new Map<string, (typeof courses)[number]>(
  courses.map((u) => [u.id, u]),
);

export function isDrillPluginId(value?: string): value is DrillType {
  return !!value && drillType.safeParse(value).success;
}

export function subjectOfUnit(
  unit?: string,
  pluginType?: string,
  fallback?: string,
): string | undefined {
  if (unit) {
    const lesson = courseById.get(unit);
    if (lesson?.subject) return lesson.subject;
  }
  if (fallback && fallback !== "历史记录") return fallback;
  const key = pluginType || unit;
  if (!key) return undefined;
  const plugin = registry.get(key);
  if (plugin?.subject) return plugin.subject;
  if (
    key.startsWith("cn.") ||
    key.startsWith("chinese.") ||
    key.startsWith("zh") ||
    key.startsWith("sample.zh")
  )
    return "语文";
  if (
    key.startsWith("math.") ||
    key.startsWith("cnm_") ||
    key.startsWith("sample.math")
  )
    return "数学";
  if (key.startsWith("en.")) return "英语";
  return undefined;
}

function defaultExplanation(subject?: string) {
  return subject === "语文"
    ? "逐字拼读，再检查声调。"
    : "先看运算符号，再检查计算过程。";
}

function isCardSolved(card: StoredGameCard) {
  return !!(card.first?.correct || card.first?.correction);
}

function parseDrillType(value?: string): DrillType | undefined {
  const parsed = drillType.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function toSnapshotRow(task: UnifiedTask) {
  return {
    id: task.id,
    child: task.child,
    day: task.day,
    kind: task.kind,
    title: task.title,
    items: JSON.stringify(task.items),
    progress: JSON.stringify(task.progress),
    created: task.created,
    origin: task.origin,
  };
}

export function toGrowthSnapshots(tasks: UnifiedTask[]) {
  return tasks.map(toSnapshotRow);
}

function buildDrillContext(db: DatabaseSync, childId: string) {
  const games = db
    .prepare(
      "SELECT id,child_id,task_id,cards_json FROM drill_games WHERE child_id=?",
    )
    .all(childId) as DrillGameRow[];
  const rounds = db
    .prepare(
      "SELECT id,plugin_type,payload_json,mistake_id,started_at,answer,result_json FROM drill_rounds WHERE child_id=? ORDER BY started_at ASC, rowid ASC",
    )
    .all(childId) as DrillRoundRow[];
  const mistakes = db
    .prepare(
      "SELECT id,error_category FROM mistakes WHERE child_id=? AND error_category IS NOT NULL",
    )
    .all(childId) as { id: string; error_category: string }[];

  const mistakeCategory = new Map<string, string>(
    mistakes.map((m) => [String(m.id), String(m.error_category)]),
  );
  const gamesByTaskId = new Map<string, DrillGameRow>();
  const freeGames: DrillGameRow[] = [];
  for (const g of games) {
    if (g.task_id) gamesByTaskId.set(String(g.task_id), g);
    else freeGames.push(g);
  }

  const roundById = new Map<string, DrillRoundRow>();
  const roundsByGameId = new Map<string, DrillRoundRow[]>();
  const standaloneRounds: DrillRoundRow[] = [];
  for (const r of rounds) {
    roundById.set(String(r.id), r);
    let gameId: string | undefined;
    try {
      const payload = JSON.parse(String(r.payload_json));
      if (typeof payload?.gameId === "string") gameId = payload.gameId;
    } catch {
      /* ignore malformed legacy payload */
    }
    if (gameId) {
      const bucket = roundsByGameId.get(gameId);
      if (bucket) bucket.push(r);
      else roundsByGameId.set(gameId, [r]);
    } else if (r.result_json) {
      standaloneRounds.push(r);
    }
  }

  return {
    gamesByTaskId,
    freeGames,
    roundById,
    roundsByGameId,
    standaloneRounds,
    mistakeCategory,
  };
}

function hydrateTaskRow(
  row: TaskRow,
  ctx: ReturnType<typeof buildDrillContext>,
): UnifiedTask {
  const rawItems: UnifiedItem[] = JSON.parse(row.items);
  const rawProgress: Attempt[] = JSON.parse(row.progress);
  const items = rawItems.map((q) => ({
    ...q,
    subject: subjectOfUnit(q.unit, q.pluginType, q.subject),
  }));
  const isInteractive = row.kind === "interactive_drill";
  const origin: TaskOrigin | undefined = isInteractive
    ? "assigned_drill"
    : undefined;
  const pluginType = parseDrillType(items[0]?.pluginType);
  const gameMode = items[0]?.gameMode;

  const game = isInteractive ? ctx.gamesByTaskId.get(row.id) : undefined;
  if (isInteractive && rawProgress.length === 0 && game) {
    const cards: StoredGameCard[] = JSON.parse(String(game.cards_json));
    const attemptedIndices: number[] = [];
    const unansweredIndices: number[] = [];
    for (let i = 0; i < items.length; i++) {
      if (cards[i]?.first) attemptedIndices.push(i);
      else unansweredIndices.push(i);
    }
    const solvedCount = cards.filter(isCardSolved).length;
    const started = attemptedIndices.length > 0;
    const orderedIndices = started
      ? [...attemptedIndices, ...unansweredIndices]
      : items.map((_, i) => i);
    const mergedItems = orderedIndices.map((i) => items[i]);
    const mergedProgress = attemptedIndices.map((i) => cards[i].first!);
    const errorTags = attemptedIndices.map((i) => {
      const card = cards[i];
      const round = ctx.roundById.get(card.missedId ?? card.id);
      if (!round?.result_json) return undefined;
      try {
        const res = JSON.parse(String(round.result_json));
        return (
          res.errorTag ||
          (res.mistakeId ? ctx.mistakeCategory.get(res.mistakeId) : undefined)
        );
      } catch {
        return undefined;
      }
    });
    return {
      id: row.id,
      child: row.child,
      day: row.day,
      kind: row.kind,
      title: row.title,
      created: row.created,
      items: mergedItems,
      progress: mergedProgress,
      origin,
      self: items[0]?.self === true,
      pluginType,
      gameMode,
      solvedCount,
      started,
      plannedCount: items.length,
      errorTags,
    };
  }

  const errorTags = rawProgress.map((_, i) => {
    const byTask = ctx.mistakeCategory.get(row.id + ":" + i);
    if (byTask) return byTask;
    if (game) {
      const cards: StoredGameCard[] = JSON.parse(String(game.cards_json));
      const card = cards[i];
      const round = card && ctx.roundById.get(card.missedId ?? card.id);
      if (round?.result_json) {
        try {
          const res = JSON.parse(String(round.result_json));
          return (
            res.errorTag ||
            (res.mistakeId ? ctx.mistakeCategory.get(res.mistakeId) : undefined)
          );
        } catch {
          return undefined;
        }
      }
    }
    return undefined;
  });

  const inProgressGame =
    isInteractive && rawProgress.length < items.length && game
      ? (JSON.parse(String(game.cards_json)) as StoredGameCard[])
      : undefined;

  return {
    id: row.id,
    child: row.child,
    day: row.day,
    kind: row.kind,
    title: row.title,
    created: row.created,
    items,
    progress: rawProgress,
    origin,
    self: items[0]?.self === true,
    pluginType,
    gameMode,
    solvedCount: inProgressGame
      ? Math.max(rawProgress.length, inProgressGame.filter(isCardSolved).length)
      : undefined,
    started: inProgressGame
      ? rawProgress.length > 0 || inProgressGame.some((c) => !!c.first)
      : undefined,
    errorTags,
  };
}

function hydrateFreeGame(
  game: DrillGameRow,
  ctx: ReturnType<typeof buildDrillContext>,
): UnifiedTask | null {
  const cards: StoredGameCard[] = JSON.parse(String(game.cards_json));
  const attempted = cards.filter((c) => !!c.first);
  if (!attempted.length) return null;

  const gameRounds = ctx.roundsByGameId.get(game.id) ?? [];
  const sampleCard = attempted[0];
  const sampleRound =
    ctx.roundById.get(sampleCard.missedId ?? sampleCard.id) ?? gameRounds[0];
  const pluginType =
    parseDrillType(sampleCard.pluginType) ??
    parseDrillType(sampleRound?.plugin_type) ??
    "math.calc_choice";
  const unit = sampleCard.unit ?? pluginType;
  const lesson = courseById.get(unit);
  const subject = subjectOfUnit(unit, pluginType) ?? "数学";
  const gameMode = attempted.find((c) => c.gameMode)?.gameMode;
  const created = Math.min(
    ...attempted.map((c) => c.first!.at),
    ...(sampleCard.createdAt ? [sampleCard.createdAt] : []),
  );
  const day = dayOf(created);
  const solvedCount = attempted.filter(isCardSolved).length;
  const allComplete =
    attempted.length === cards.length && solvedCount === cards.length;

  const items: UnifiedItem[] = attempted.map((c) => {
    const itemUnit = c.unit ?? unit;
    const itemSubject = subjectOfUnit(itemUnit, pluginType, subject) ?? subject;
    return {
      stem: c.stem,
      options: c.options,
      answer: c.answer,
      unit: itemUnit,
      subject: itemSubject,
      pluginType,
      gameMode: c.gameMode ?? gameMode,
      self: true,
      type: "选择",
      source: "自选闯关",
      key: fingerprint(c.stem),
      explanation: defaultExplanation(itemSubject),
    };
  });

  const progress: Attempt[] = attempted.map((c) => c.first!);
  const errorTags = attempted.map((c) => {
    const round = ctx.roundById.get(c.missedId ?? c.id);
    if (!round?.result_json) return undefined;
    try {
      const res = JSON.parse(String(round.result_json));
      return (
        res.errorTag ||
        (res.mistakeId ? ctx.mistakeCategory.get(res.mistakeId) : undefined)
      );
    } catch {
      return undefined;
    }
  });

  return {
    id: game.id,
    child: game.child_id,
    day,
    kind: "interactive_drill",
    title: lesson?.title ?? drillNames[pluginType] ?? "互动闯关",
    created,
    items,
    progress,
    origin: "free_drill",
    self: true,
    pluginType,
    gameMode,
    solvedCount: allComplete ? undefined : solvedCount,
    started: allComplete ? undefined : true,
    plannedCount: cards.length,
    errorTags,
  };
}

function hydrateStandaloneRounds(
  childId: string,
  ctx: ReturnType<typeof buildDrillContext>,
): UnifiedTask[] {
  if (!ctx.standaloneRounds.length) return [];

  type Entry = {
    roundId: string;
    pluginType: DrillType;
    unit: string;
    subject: string;
    stem: string;
    options?: string[];
    answer: string;
    attempt: Attempt;
    mistakeId: string | null;
    errorTag?: string;
  };

  const firstEntries: Entry[] = [];
  const byMistakeId = new Map<string, Entry>();
  const followUps: {
    mistakeId: string;
    correct: boolean;
    value: string;
    at: number;
  }[] = [];

  for (const row of ctx.standaloneRounds) {
    if (!row.result_json) continue;
    let payload: {
      stem?: string;
      answer?: string;
      options?: string[];
      retry?: boolean;
      unit?: string;
    };
    let result: {
      correct?: boolean;
      mistakeId?: string | null;
      errorTag?: string;
      submittedAt?: number;
    };
    try {
      payload = JSON.parse(String(row.payload_json));
      result = JSON.parse(String(row.result_json));
    } catch {
      continue;
    }
    const at = Number(result.submittedAt ?? row.started_at);
    const isFollowUp = payload.retry === true || row.mistake_id !== null;
    if (isFollowUp) {
      const targetMistake = row.mistake_id ?? result.mistakeId ?? null;
      if (targetMistake) {
        followUps.push({
          mistakeId: String(targetMistake),
          correct: Boolean(result.correct),
          value: String(row.answer ?? payload.answer ?? ""),
          at,
        });
      }
      continue;
    }
    const pluginType = parseDrillType(row.plugin_type);
    if (!pluginType) continue;
    const unit = payload.unit ?? pluginType;
    const subject = subjectOfUnit(unit, pluginType) ?? "数学";
    const entry: Entry = {
      roundId: String(row.id),
      pluginType,
      unit,
      subject,
      stem: String(payload.stem ?? ""),
      options: Array.isArray(payload.options) ? payload.options : undefined,
      answer: String(payload.answer ?? ""),
      attempt: {
        value: String(row.answer ?? ""),
        at,
        help: false,
        correct: Boolean(result.correct),
      },
      mistakeId: result.mistakeId ? String(result.mistakeId) : null,
      errorTag:
        result.errorTag ||
        (result.mistakeId
          ? ctx.mistakeCategory.get(String(result.mistakeId))
          : undefined),
    };
    firstEntries.push(entry);
    if (entry.mistakeId) byMistakeId.set(entry.mistakeId, entry);
  }

  followUps.sort((a, b) => a.at - b.at);
  for (const f of followUps) {
    if (!f.correct) continue;
    const origin = byMistakeId.get(f.mistakeId);
    if (origin && !origin.attempt.correct && !origin.attempt.correction) {
      origin.attempt.correction = { value: f.value, at: f.at };
    }
  }

  const groups = new Map<string, Entry[]>();
  for (const entry of firstEntries) {
    const key = dayOf(entry.attempt.at) + ":" + entry.pluginType;
    const list = groups.get(key);
    if (list) list.push(entry);
    else groups.set(key, [entry]);
  }

  const tasks: UnifiedTask[] = [];
  for (const list of groups.values()) {
    const head = list[0];
    const created = Math.min(...list.map((e) => e.attempt.at));
    const solvedCount = list.filter(
      (e) => e.attempt.correct || e.attempt.correction != null,
    ).length;
    const allSolved = solvedCount === list.length;
    tasks.push({
      id: head.roundId,
      child: childId,
      day: dayOf(created),
      kind: "interactive_drill",
      title: drillNames[head.pluginType] ?? "互动闯关",
      created,
      items: list.map((e) => ({
        stem: e.stem,
        options: e.options,
        answer: e.answer,
        unit: e.unit,
        subject: e.subject,
        pluginType: e.pluginType,
        self: true,
        type: "选择",
        source: "自选闯关",
        key: fingerprint(e.stem),
        explanation: defaultExplanation(e.subject),
      })),
      progress: list.map((e) => e.attempt),
      origin: "free_drill",
      self: true,
      pluginType: head.pluginType,
      solvedCount: allSolved ? undefined : solvedCount,
      started: allSolved ? undefined : true,
      errorTags: list.map((e) => e.errorTag),
    });
  }
  return tasks;
}

/**
 * Loads every traceable learning task for a child, unifying:
 * 1) regular tasks and completed assigned drills from `tasks`
 * 2) in-progress assigned drills (merging partial `drill_games` attempts without duplicating)
 * 3) free-play `drill_games` (completed or mid-game exited, with >= 1 answered card)
 * 4) standalone `drill_rounds` first attempts (deduplicating retries and FSRS reviews)
 */
export function loadUnifiedTasks(
  db: DatabaseSync,
  childId: string,
  realTasks?: TaskRow[],
): UnifiedTask[] {
  const rows =
    realTasks ??
    (db
      .prepare(
        "SELECT * FROM tasks WHERE child=? ORDER BY created DESC, rowid",
      )
      .all(childId) as TaskRow[]);
  const ctx = buildDrillContext(db, childId);
  const unified: UnifiedTask[] = rows.map((row) => hydrateTaskRow(row, ctx));
  for (const game of ctx.freeGames) {
    const view = hydrateFreeGame(game, ctx);
    if (view) unified.push(view);
  }
  unified.push(...hydrateStandaloneRounds(childId, ctx));
  unified.sort((a, b) => b.created - a.created);
  return unified;
}

/**
 * Loads active tasks for `/api/state`:
 * - Always hydrates real active tasks (today's tasks + earlier unfinished tasks) with
 *   in-progress `drill_games` attempts.
 * - For parent sessions (`includeFreeToday = true`), also includes today's `free_drill`
 *   records so Parent Home ("今日回执", "近期学情") reflects free-play drills immediately.
 */
export function loadActiveUnifiedTasks(
  db: DatabaseSync,
  childId: string,
  activeRows: TaskRow[],
  today: string,
  includeFreeToday: boolean,
): UnifiedTask[] {
  const ctx = buildDrillContext(db, childId);
  const active = activeRows.map((row) => hydrateTaskRow(row, ctx));
  if (includeFreeToday) {
    for (const game of ctx.freeGames) {
      const view = hydrateFreeGame(game, ctx);
      if (view && view.day === today) active.push(view);
    }
    for (const view of hydrateStandaloneRounds(childId, ctx)) {
      if (view.day === today) active.push(view);
    }
    active.sort((a, b) => b.created - a.created);
  }
  return active;
}
