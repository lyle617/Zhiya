import { fingerprint } from "../../../practice/resources.mjs";

const dateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
});
export const dayOf = (at: number) => dateFormat.format(at);
import { schedule, Rating, type Card } from "@zhiya/fsrs-engine";
type Snapshot = {
  id: string;
  child: string;
  title: string;
  items: string;
  progress: string;
};
export type Attempt = {
  value: string;
  at: number;
  help: boolean | null;
  correct: boolean;
  correction?: { at: number; value: string };
};
type Item = {
  unit: string;
  stem: string;
  voice?: string;
  level?: string;
  type?: string;
};
type Unit = {
  id: string;
  title: string;
  subject: string;
  grade: number;
  term: string;
  items: Item[];
  terms?: string[];
};
type Evidence = {
  task: string;
  index: number;
  at: number;
  correct: boolean;
  help: boolean | null;
  independent: boolean;
  corrected: boolean;
  reviewed: boolean;
};
type Event = { task: string; index: number; item: Item; attempt: Attempt };
type Group = {
  child: string;
  title: string;
  unit: string;
  dictation: boolean;
  events: Event[];
  active: string | null;
};

export function dictationItem(unit: string, voice: string, index: number) {
  return {
    stem: "第 " + (index + 1) + " 个字词",
    voice,
    answer: voice,
    source: "本课字词",
    type: "听写",
    unit,
    key: unit + "-" + voice,
    explanation: "对照教材再读一遍。",
  };
}
function identity(item: Item) {
  return fingerprint(item.voice || item.stem);
}

function evaluate(
  group: Group,
  unit: Unit | undefined,
  today: string,
  examMode: boolean,
) {
  const { events, child, dictation, active } = group;
  const days = new Set<string>();
  const seen = new Set<string>();
  const evidence: Evidence[] = [];
  let pending = 0,
    corrected = 0;
  let due: string | null = null;
  let card: Card | undefined;
  function applyReview(at: number, rating: 1 | 2 | 3 | 4) {
    card = schedule(card, at, rating, examMode).card;
    due = dayOf(+card.due);
    return due;
  }
  let reviewed = false;
  let correctedAt = 0;
  events.sort((a, b) => a.attempt.at - b.attempt.at);
  for (const { item, task, index, attempt } of events) {
    const { at, correct, help, correction } = attempt;
    const day = dayOf(at);
    const key = identity(item);
    const independent = correct && help === false && !seen.has(key);
    seen.add(key);
    const entry = {
      task,
      index,
      at,
      correct,
      help,
      independent,
      corrected: !!correction,
      reviewed: false,
    };
    evidence.push(entry);
    if (!correct) {
      days.clear();
      reviewed = false;
      if (correction) {
        corrected++;
        correctedAt = Math.max(correctedAt, correction.at);
      } else pending++;
      due = applyReview(Math.max(at, correctedAt), Rating.Again);
      continue;
    }
    if (help) {
      due = applyReview(Math.max(at, correctedAt), Rating.Hard);
      continue;
    }
    if (!independent) continue;
    days.add(day);
    if (pending || at < correctedAt) continue;
    if (!due || day >= due) {
      if (due) reviewed = true;
      due = applyReview(at, Rating.Good);
    }
  }
  if (reviewed) {
    for (const entry of evidence) entry.reviewed = entry.corrected;
  }
  const last = events.at(-1)!.item;
  const pool: Item[] = dictation
    ? (unit?.terms || []).map((word) => dictationItem(group.unit, word, 0))
    : unit?.items || [];
  const unused = pool.filter((q) => !seen.has(identity(q)));
  const next =
    unused.find((q) => q.type === last.type && q.level === last.level) ??
    unused.find((q) => q.type === last.type) ??
    unused[0];
  if (pending) due = null;
  const goal = {
    child,
    unit: group.unit,
    dictation,
    title: unit?.title || group.title,
    subject: unit?.subject || "历史记录",
    grade: unit?.grade || 0,
    term: unit?.term || "",
    pending,
    corrected,
    days: [...days],
    mastered: days.size >= 2,
    due,
    dueNow: !!due && due <= today,
    hasNew: !!next,
    active,
    evidence,
  };
  return { goal, next };
}

export function evaluateGrowth(
  rows: Snapshot[],
  courses: Unit[],
  now = Date.now(),
  examMode = false,
) {
  const today = dayOf(now);
  const units = new Map(courses.map((c) => [c.id, c]));
  const groups = new Map<string, Group>();
  for (const row of rows) {
    const items: Item[] = JSON.parse(row.items);
    const progress: Attempt[] = JSON.parse(row.progress);
    items.forEach((item, index) => {
      const dictation = !!item.voice;
      const key = [row.child, item.unit, dictation].join(":");
      let group = groups.get(key);
      if (!group) {
        group = {
          child: row.child,
          title: row.title,
          unit: item.unit,
          dictation,
          events: [],
          active: null,
        };
        groups.set(key, group);
      }
      if (progress[index])
        group.events.push({
          task: row.id,
          index,
          item,
          attempt: progress[index],
        });
      else group.active ??= row.id;
    });
  }
  return [...groups.values()]
    .filter((g) => g.events.length)
    .map((g) => evaluate(g, units.get(g.unit), today, examMode))
    .sort((a, b) => b.goal.evidence.at(-1)!.at - a.goal.evidence.at(-1)!.at);
}

export function summarize(
  rows: Snapshot[],
  courses: Unit[],
  now = Date.now(),
  examMode = false,
) {
  return evaluateGrowth(rows, courses, now, examMode).map(({ goal }) => goal);
}
export type Goal = ReturnType<typeof summarize>[number];
