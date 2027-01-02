import type { DatabaseSync } from "node:sqlite";
import { randomUUID, randomInt } from "node:crypto";
import { registry, type Payload } from "@zhiya/practice-plugins";
import { InputError, type DrillType, type GameMode } from "@zhiya/shared";
import { courses } from "../context.ts";
import { termsFor } from "./kb.ts";
import type { Attempt } from "../growth.ts";

type Player = { grade: number; term: string };
type Batch = {
  type: DrillType;
  count: number;
  seed: number;
  unit?: string;
  taskId?: string;
};
export function generateSet(
  db: DatabaseSync,
  child: string,
  p: Player,
  input: Batch,
) {
  const plugin = registry.get(input.type)!;
  const book = courses.filter(
    (u) =>
      u.grade === p.grade && u.term === p.term && u.subject === plugin.subject,
  );
  const lesson = book.find((u) => u.id === input.unit);
  const words: string[] = [];
  let priority = 0;
  if (plugin.subject === "语文") {
    for (const u of lesson
      ? [lesson, ...book.filter((u) => u !== lesson)]
      : book) {
      words.push(...termsFor(db, child, u));
      if (u === lesson) priority = new Set(words).size;
      if (words.length >= 24) break;
    }
  }
  const list: Payload[] = [];
  const pool = [...new Set(words)];
  // 先遍历已校准的词，再尝试插件自带的年级词表。
  for (let i = 0; i < pool.length + 128 && list.length < input.count; i++) {
    const seed = input.seed + i;
    const offset = i < priority ? 0 : priority;
    const size = i < priority ? priority : pool.length - priority;
    const wordIndex =
      i < pool.length ? offset + ((input.seed + i - offset) % size) : -1;
    const q = plugin.generate({
      grade: p.grade,
      term: p.term,
      seed: wordIndex < 0 ? seed : wordIndex,
      words: wordIndex < 0 ? undefined : pool,
      expression:
        lesson?.id === "cnm_p039"
          ? (i % 9) + 1 + "×" + (2 + (seed % 8))
          : undefined,
    });
    if (
      !list.some((other) => other.stem === q.stem || other.answer === q.answer)
    )
      list.push(q);
  }
  if (list.length !== input.count)
    throw new InputError("本册可配对的题目不足，请换一课。");
  return list;
}
type Card = {
  id: string;
  stem: string;
  options: string[];
  answer: string;
  first?: Attempt;
  missedId?: string;
  pluginType?: DrillType;
  unit?: string;
  gameMode?: GameMode;
  createdAt?: number;
};
export type GamePayload = Payload & {
  gameId?: string;
  retry?: boolean;
  pairs?: string[];
};
function shuffled(values: string[]) {
  const result = values.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  if (result.every((v, i) => v === values[i])) result.push(result.shift()!);
  return result;
}
function storeRound(
  db: DatabaseSync,
  child: string,
  type: string,
  q: GamePayload,
  mistakeId: string | null = null,
) {
  const id = randomUUID();
  db.prepare(
    "INSERT INTO drill_rounds(id,child_id,plugin_type,payload_json,mistake_id,started_at) VALUES(?,?,?,?,?,?)",
  ).run(id, child, type, JSON.stringify(q), mistakeId, Date.now());
  return id;
}
function solved(card: Card) {
  return !!(card.first?.correct || card.first?.correction);
}
export function openGame(
  db: DatabaseSync,
  child: string,
  p: Player,
  input: Batch,
) {
  let cards: Card[] | undefined;
  let questions: Payload[];
  if (input.taskId) {
    const task = db
      .prepare(
        "SELECT items,progress FROM tasks WHERE child=? AND id=? AND kind='interactive_drill'",
      )
      .get(child, input.taskId);
    if (task) {
      if (task.progress !== "[]")
        throw new InputError("请打开当前孩子未完成的闯关任务。");
      const items = JSON.parse(String(task.items));
      if (items.length !== input.count || items[0].pluginType !== input.type)
        throw new InputError("题型或题数与清单不符。");
      questions = items;
      const previous = db
        .prepare(
          "SELECT cards_json FROM drill_games WHERE child_id=? AND task_id=?",
        )
        .get(child, input.taskId);
      if (previous) cards = JSON.parse(String(previous.cards_json));
    } else {
      const freeGame = db
        .prepare(
          "SELECT cards_json FROM drill_games WHERE child_id=? AND id=? AND task_id IS NULL",
        )
        .get(child, input.taskId);
      if (!freeGame)
        throw new InputError("请打开当前孩子未完成的闯关任务。");
      const savedCards: Card[] = JSON.parse(String(freeGame.cards_json));
      const firstCard = savedCards[0];
      const roundType =
        firstCard?.pluginType ??
        String(
          db
            .prepare(
              "SELECT plugin_type FROM drill_rounds WHERE id=? AND child_id=?",
            )
            .get(firstCard?.missedId ?? firstCard?.id ?? "", child)
            ?.plugin_type ?? "",
        );
      if (savedCards.every(solved) || roundType !== input.type)
        throw new InputError("请打开当前孩子未完成的闯关任务。");
      cards = savedCards;
      questions = [];
    }
  } else questions = generateSet(db, child, p, input);
  if (!cards) {
    const gameId = randomUUID();
    const createdAt = Date.now();
    const pairs = shuffled(questions.map((q) => q.answer));
    cards = questions.map((q) => ({
      id: storeRound(db, child, input.type, { ...q, gameId, pairs }),
      stem: q.stem,
      answer: q.answer,
      options: q.options,
      pluginType: input.type,
      unit: input.unit,
      createdAt,
    }));
    db.prepare("INSERT INTO drill_games VALUES(?,?,?,?)").run(
      gameId,
      child,
      input.taskId ?? null,
      JSON.stringify(cards),
    );
  }
  const items = cards.map((card) => ({
    id: card.id,
    stem: card.stem,
    options: card.options,
    missedId: card.missedId,
    matched: solved(card) ? card.answer : undefined,
  }));
  return { items, answers: shuffled(cards.map((card) => card.answer)) };
}

// 与判分、错题、复习记录同事务，按原始题序一次性写入回执。
export function advanceGame(
  db: DatabaseSync,
  child: string,
  type: string,
  q: GamePayload,
  id: string,
  value: string,
  mistakeId: string | null,
  correct: boolean,
  mode?: GameMode,
) {
  if (!q.gameId) return;
  const row = db
    .prepare(
      "SELECT task_id,cards_json FROM drill_games WHERE id=? AND child_id=?",
    )
    .get(q.gameId, child);
  if (!row) throw new InputError("闯关已结束。");
  const cards: Card[] = JSON.parse(String(row.cards_json));
  const card = cards.find((c) => c.id === id);
  if (!card || solved(card)) throw new InputError("进度已更新，请重新打开。");
  const at = Date.now();
  if (mode) {
    for (const item of cards) item.gameMode ??= mode;
  }
  card.first ??= { value, correct, at, help: false };
  if (correct) {
    if (!card.first.correct) card.first.correction = { value, at };
    db.prepare("UPDATE children SET stars_count=stars_count+1 WHERE id=?").run(
      child,
    );
  } else {
    card.missedId ??= id;
    card.id = storeRound(db, child, type, { ...q, retry: true }, mistakeId);
  }
  db.prepare(
    "UPDATE drill_games SET cards_json=? WHERE id=? AND child_id=?",
  ).run(JSON.stringify(cards), q.gameId, child);
  const complete = cards.every(solved);
  let nextCount: number | undefined;
  if (complete && mode) {
    const firstRight = cards.filter((c) => c.first?.correct).length;
    nextCount =
      firstRight === cards.length
        ? Math.min(6, cards.length + 1)
        : firstRight * 4 < cards.length * 3
          ? Math.max(3, cards.length - 1)
          : cards.length;
    db.prepare(
      `INSERT INTO island_progress (child,mode,subject,clears,next_count) VALUES(?,?,?,1,?)
      ON CONFLICT(child,mode,subject) DO UPDATE SET clears=clears+1,next_count=excluded.next_count`,
    ).run(child, mode, type, nextCount);
  }
  if (complete && row.task_id) {
    const saved = db
      .prepare(
        "UPDATE tasks SET progress=? WHERE id=? AND child=? AND progress='[]'",
      )
      .run(JSON.stringify(cards.map((c) => c.first)), row.task_id, child);
    if (!saved.changes) throw new InputError("清单已变更，请刷新。");
  }
  return {
    complete,
    nextCount,
    stars: cards.filter(solved).length,
    retryId: correct ? undefined : card.id,
  };
}
