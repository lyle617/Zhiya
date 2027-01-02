import { fingerprint } from "../../../practice/resources.mjs";

const dateFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
});
export const dayOf = (at: number) => dateFormat.format(at);
import { schedule, Rating, type Card } from "@zhiya/fsrs-engine";
import { drillNames, type DrillType } from "@zhiya/shared";
type Snapshot = {
  id: string;
  child: string;
  title: string;
  items: string;
  progress: string;
  kind?: string;
  origin?: "free_drill" | "assigned_drill";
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
  subject?: string;
  pluginType?: string;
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
  correctionAt?: number;
  repeat?: boolean;
  reviewed: boolean;
};
type Event = { task: string; index: number; item: Item; attempt: Attempt };
type Group = {
  child: string;
  title: string;
  unit: string;
  dictation: boolean;
  subject?: string;
  pluginType?: string;
  freePractice: boolean;
  events: Event[];
  active: string | null;
};

function isDrillUnit(unit: string, pluginType?: string) {
  return (
    unit in drillNames ||
    (!!pluginType && unit === pluginType)
  );
}

function inferSubject(unit: string, pluginType?: string, explicit?: string) {
  if (explicit && explicit !== "历史记录") return explicit;
  const key = pluginType || unit;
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
    const repeat = seen.has(key);
    const independent = correct && help === false && !repeat;
    seen.add(key);
    const entry: Evidence = {
      task,
      index,
      at,
      correct,
      help,
      independent,
      corrected: !!correction,
      ...(correction ? { correctionAt: correction.at } : {}),
      ...(repeat ? { repeat: true } : {}),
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
  const unmappedDrill =
    !unit && (group.freePractice || isDrillUnit(group.unit, group.pluginType));
  const curriculumBound = !unmappedDrill;
  const drillTitle =
    group.unit in drillNames ? drillNames[group.unit as DrillType] : undefined;
  const resolvedSubject =
    unit?.subject ||
    inferSubject(group.unit, group.pluginType, group.subject) ||
    "历史记录";
  const goal = {
    child,
    unit: group.unit,
    dictation,
    title: unit?.title || drillTitle || group.title,
    subject: resolvedSubject,
    grade: unit?.grade || 0,
    term: unit?.term || "",
    curriculumBound,
    pending,
    corrected,
    days: [...days],
    mastered: curriculumBound && days.size >= 2,
    due: curriculumBound ? due : null,
    dueNow: curriculumBound && !!due && due <= today,
    hasNew: curriculumBound && !!next,
    active: curriculumBound ? active : null,
    evidence,
  };
  return { goal, next: curriculumBound ? next : undefined };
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
          subject: item.subject,
          pluginType: item.pluginType,
          freePractice:
            row.origin === "free_drill" ||
            isDrillUnit(item.unit, item.pluginType),
          events: [],
          active: null,
        };
        groups.set(key, group);
      } else {
        group.subject ??= item.subject;
        group.pluginType ??= item.pluginType;
        if (row.origin !== "free_drill" && !isDrillUnit(item.unit, item.pluginType))
          group.freePractice = false;
      }
      if (progress[index])
        group.events.push({
          task: row.id,
          index,
          item,
          attempt: progress[index],
        });
      else if (row.origin !== "free_drill") group.active ??= row.id;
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
