import type { DatabaseSync } from "node:sqlite";
import { drillNames, type DrillType } from "@zhiya/shared";
import { courses, seed } from "./context.ts";
import { dayOf } from "./growth.ts";
import { fingerprint } from "./questions.ts";
import { tracePrerequisiteGap } from "./ai/tutor-agent.ts";
import {
  loadUnifiedTasks,
  subjectOfUnit,
  type UnifiedItem,
  type UnifiedTask,
} from "./learning-records.ts";
import { recitations } from "./modules/poems.ts";

export type SourceKey = "free_drill" | "assigned" | "self_practice" | "paper";

export type SourceStat = {
  key: SourceKey;
  label: string;
  first: number;
  correct: number;
  independent: number;
  hinted: number;
  paperUnknown: number;
  wrong: number;
  corrected: number;
  crossWeekCorrected: number;
  pending: number;
};

export type WeeklyStats = {
  first: number;
  correct: number;
  accuracy: number;
  independent: number;
  repeatCorrect: number;
  hinted: number;
  paperUnknown: number;
  paperUnknownCorrect: number;
  wrong: number;
  corrected: number;
  crossWeekCorrected: number;
  pending: number;
  poemCount: number;
  poemAverage: number;
  method: number;
  careless: number;
};

export type WeeklyPoemSummary = {
  count: number;
  averageAccuracy: number;
  voiceCount: number;
  choiceCount: number;
  passedCount: number;
  titles: string[];
  records: {
    id: string;
    title: string;
    mode: string;
    accuracy: number;
    hintsUsed: number;
    createdAt: number;
  }[];
};

export type WeeklyTrend = {
  previousRange: { start: string; end: string };
  previousFirst: number;
  previousCorrect: number;
  previousAccuracy: number;
  previousIndependent: number;
  previousCorrected: number;
  previousPoemCount: number;
  firstDelta: number;
  accuracyDelta: number | null;
  summary: string;
};

export type WeeklyFocusExample = {
  taskId: string;
  index: number;
  stem: string;
  subject: string;
  unit: string;
  unitTitle: string;
  sourceKey: SourceKey;
  sourceLabel: string;
  studentValue: string;
  correctValue?: string;
  correctionValue?: string;
  at: number;
  correctionAt?: number;
  help: boolean | null;
  correct: boolean;
  corrected: boolean;
};

export type WeeklyFocus = {
  kind:
    | "pending_mistake"
    | "verify_corrected"
    | "needed_hint"
    | "paper_confirm"
    | "all_good"
    | "poem_only"
    | "empty";
  headline: string;
  summary: string;
  evidenceNote: string;
  promptToAsk: string;
  actionLabel: string;
  nextStep: string;
  example: WeeklyFocusExample | null;
};

type AnnotatedAttempt = {
  taskId: string;
  index: number;
  item: UnifiedItem;
  unit: string;
  unitTitle: string;
  subject: string;
  sourceKey: SourceKey;
  sourceLabel: string;
  at: number;
  value: string;
  correct: boolean;
  help: boolean | null;
  independent: boolean;
  repeat: boolean;
  correction?: { at: number; value: string };
  errorCategory: string;
};

const courseById = new Map<string, (typeof courses)[number]>(
  courses.map((u) => [u.id, u]),
);

const sourceOrder: { key: SourceKey; label: string }[] = [
  { key: "free_drill", label: "自选闯关" },
  { key: "assigned", label: "家长安排" },
  { key: "self_practice", label: "自选练习" },
  { key: "paper", label: "纸笔批改" },
];

export function classifySource(
  task: Pick<UnifiedTask, "kind" | "origin" | "self">,
  help: boolean | null,
): { key: SourceKey; label: string } {
  if (task.kind === "paper" || help === null)
    return { key: "paper", label: "纸笔批改" };
  if (task.origin === "free_drill")
    return { key: "free_drill", label: "自选闯关" };
  if (task.self) return { key: "self_practice", label: "自选练习" };
  return { key: "assigned", label: "家长安排" };
}

function shiftDate(iso: string, deltaDays: number) {
  const date = new Date(iso + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + deltaDays);
  return date.toISOString().slice(0, 10);
}

function annotateAttempts(tasks: UnifiedTask[]): AnnotatedAttempt[] {
  const raw: {
    task: UnifiedTask;
    index: number;
    item: UnifiedItem;
    at: number;
    value: string;
    correct: boolean;
    help: boolean | null;
    correction?: { at: number; value: string };
    errorCategory: string;
  }[] = [];

  for (const task of tasks) {
    task.progress.forEach((attempt, index) => {
      const item = task.items[index];
      if (!item || !attempt) return;
      raw.push({
        task,
        index,
        item,
        at: attempt.at,
        value: attempt.value,
        correct: attempt.correct,
        help: attempt.help,
        correction: attempt.correction,
        errorCategory: task.errorTags?.[index] ?? "",
      });
    });
  }

  raw.sort((a, b) => a.at - b.at);
  const seenByGroup = new Map<string, Set<string>>();

  return raw.map((entry) => {
    const unit = entry.item.unit;
    const dictation = !!entry.item.voice;
    const groupKey = unit + ":" + dictation;
    let seen = seenByGroup.get(groupKey);
    if (!seen) {
      seen = new Set<string>();
      seenByGroup.set(groupKey, seen);
    }
    const idKey = fingerprint(entry.item.voice || entry.item.stem);
    const repeat = seen.has(idKey);
    seen.add(idKey);
    const independent = entry.correct && entry.help === false && !repeat;
    const lesson = courseById.get(unit);
    const drillTitle =
      unit in drillNames ? drillNames[unit as DrillType] : undefined;
    const unitTitle = lesson?.title ?? drillTitle ?? entry.task.title;
    const subject =
      lesson?.subject ??
      subjectOfUnit(unit, entry.item.pluginType, entry.item.subject) ??
      "综合";
    const source = classifySource(entry.task, entry.help);
    return {
      taskId: entry.task.id,
      index: entry.index,
      item: entry.item,
      unit,
      unitTitle,
      subject,
      sourceKey: source.key,
      sourceLabel: source.label,
      at: entry.at,
      value: entry.value,
      correct: entry.correct,
      help: entry.help,
      independent,
      repeat,
      correction: entry.correction,
      errorCategory: entry.errorCategory,
    };
  });
}

function summarizePoems(
  allRecitations: ReturnType<typeof recitations>,
  startMs: number,
  endMs: number,
): WeeklyPoemSummary {
  const inRange = allRecitations.filter(
    (r) => r.createdAt >= startMs && r.createdAt < endMs,
  );
  const count = inRange.length;
  const averageAccuracy = count
    ? inRange.reduce((n, r) => n + r.accuracy, 0) / count
    : 0;
  return {
    count,
    averageAccuracy,
    voiceCount: inRange.filter((r) => r.mode === "voice").length,
    choiceCount: inRange.filter((r) => r.mode !== "voice").length,
    passedCount: inRange.filter((r) => r.accuracy >= 0.85).length,
    titles: [...new Set(inRange.map((r) => r.title))],
    records: inRange.map((r) => ({
      id: r.id,
      title: r.title,
      mode: r.mode,
      accuracy: r.accuracy,
      hintsUsed: r.hintsUsed,
      createdAt: r.createdAt,
    })),
  };
}

function summarizeWindow(
  db: DatabaseSync,
  childId: string,
  grade: number,
  annotated: AnnotatedAttempt[],
  allRecitations: ReturnType<typeof recitations>,
  startMs: number,
  endMs: number,
) {
  const during = (at: number) => at >= startMs && at < endMs;
  const sourceMap = new Map<SourceKey, SourceStat>(
    sourceOrder.map(({ key, label }) => [
      key,
      {
        key,
        label,
        first: 0,
        correct: 0,
        independent: 0,
        hinted: 0,
        paperUnknown: 0,
        wrong: 0,
        corrected: 0,
        crossWeekCorrected: 0,
        pending: 0,
      },
    ]),
  );

  let first = 0;
  let correct = 0;
  let independent = 0;
  let repeatCorrect = 0;
  let hinted = 0;
  let paperUnknown = 0;
  let paperUnknownCorrect = 0;
  let wrong = 0;
  let corrected = 0;
  let crossWeekCorrected = 0;
  let pending = 0;

  const errors: { unit: string; category: string; entry: AnnotatedAttempt }[] =
    [];
  const inWindowAnswered: AnnotatedAttempt[] = [];
  const inWindowCorrected: AnnotatedAttempt[] = [];

  for (const original of annotated) {
    const entry=original.correction && original.correction.at>=endMs ? {...original,correction:undefined} : original;
    const answered = during(entry.at);
    const fixedHere = !!entry.correction && during(entry.correction.at);
    const bucket = sourceMap.get(entry.sourceKey)!;

    if (fixedHere) {
      corrected++;
      bucket.corrected++;
      inWindowCorrected.push(entry);
      if (!answered) {
        crossWeekCorrected++;
        bucket.crossWeekCorrected++;
      }
    }
    if (!answered) continue;

    inWindowAnswered.push(entry);
    first++;
    bucket.first++;

    if (!entry.correct) {
      wrong++;
      bucket.wrong++;
      if (entry.help === null) {
        paperUnknown++;
        bucket.paperUnknown++;
      }
      if (!entry.correction) {
        pending++;
        bucket.pending++;
      }
      errors.push({
        unit: entry.unit,
        category: entry.errorCategory,
        entry,
      });
    } else {
      correct++;
      bucket.correct++;
      if (entry.help === null) {
        paperUnknown++;
        paperUnknownCorrect++;
        bucket.paperUnknown++;
      } else if (entry.help === true) {
        hinted++;
        bucket.hinted++;
      } else if (entry.independent) {
        independent++;
        bucket.independent++;
      } else {
        repeatCorrect++;
      }
    }
  }

  const poems = summarizePoems(allRecitations, startMs, endMs);

  const counts = new Map<string, number>();
  const categories = new Map<string, number>();
  for (const { unit, category } of errors) {
    counts.set(unit, (counts.get(unit) ?? 0) + 1);
    if (category && category !== "unknown")
      categories.set(category, (categories.get(category) ?? 0) + 1);
  }
  const weak = new Set(counts.keys());
  if (errors.length) {
    for (const row of db
      .prepare(
        "SELECT DISTINCT node_id FROM mistakes WHERE child_id=? AND node_id IS NOT NULL AND lifecycle_state<>'green_leaf'",
      )
      .all(childId))
      weak.add(String(row.node_id));
  }
  const isMethodError = (unit: string, category: string) =>
    (counts.get(unit) ?? 0) >= 2 ||
    (categories.get(category) ?? 0) >= 2 ||
    tracePrerequisiteGap(seed.db, unit, grade).some((row) =>
      weak.has(String(row.id)),
    );
  const method = errors.filter(({ unit, category }) =>
    isMethodError(unit, category),
  ).length;
  const careless = errors.length - method;

  const stats: WeeklyStats = {
    first,
    correct,
    accuracy: first ? correct / first : 0,
    independent,
    repeatCorrect,
    hinted,
    paperUnknown,
    paperUnknownCorrect,
    wrong,
    corrected,
    crossWeekCorrected,
    pending,
    poemCount: poems.count,
    poemAverage: poems.averageAccuracy,
    method,
    careless,
  };

  const sources = [...sourceMap.values()].filter(
    (s) => s.first > 0 || s.corrected > 0,
  );
  const targets = [...counts.keys()].sort(
    (a, b) => counts.get(b)! - counts.get(a)!,
  );

  return {
    stats,
    sources,
    poems,
    targets,
    errors,
    counts,
    isMethodError,
    inWindowAnswered,
    inWindowCorrected,
  };
}

function toExample(entry: AnnotatedAttempt): WeeklyFocusExample {
  return {
    taskId: entry.taskId,
    index: entry.index,
    stem: entry.item.stem,
    subject: entry.subject,
    unit: entry.unit,
    unitTitle: entry.unitTitle,
    sourceKey: entry.sourceKey,
    sourceLabel: entry.sourceLabel,
    studentValue: entry.value,
    correctValue: entry.item.answer,
    correctionValue: entry.correction?.value,
    at: entry.at,
    correctionAt: entry.correction?.at,
    help: entry.help,
    correct: entry.correct,
    corrected: !!entry.correction,
  };
}

function promptQuestionFor(entry: AnnotatedAttempt) {
  if (entry.subject === "语文") {
    return "先请孩子把题目和选项逐字读一遍，听听读音、声调或字形哪里容易混。";
  }
  if (entry.subject === "数学") {
    return "先请孩子把题读一遍，说说题目给了哪些信息、第一步打算怎么算？";
  }
  return "先请孩子说说自己当时是怎么想的，再一起核对题目条件。";
}

function buildFocus(
  current: ReturnType<typeof summarizeWindow>,
): WeeklyFocus {
  const { stats, errors, counts, isMethodError, inWindowAnswered, inWindowCorrected, poems } =
    current;

  const pendingErrors = errors
    .filter(({ entry }) => !entry.correction)
    .sort((a, b) => {
      const aMethod = Number(isMethodError(a.unit, a.category));
      const bMethod = Number(isMethodError(b.unit, b.category));
      if (bMethod !== aMethod) return bMethod - aMethod;
      const countDiff = (counts.get(b.unit) ?? 0) - (counts.get(a.unit) ?? 0);
      if (countDiff !== 0) return countDiff;
      return b.entry.at - a.entry.at;
    });

  if (pendingErrors.length > 0) {
    const pick = pendingErrors[0];
    const unitErrors = counts.get(pick.unit) ?? 1;
    const repeated = isMethodError(pick.unit, pick.category);
    return {
      kind: "pending_mistake",
      headline:
        stats.pending === 1
          ? `今晚只需回看一道「${pick.entry.unitTitle}」待订正题`
          : `今晚先回看这 1 道「${pick.entry.unitTitle}」待订正题（本周共 ${stats.pending} 题待订正）`,
      summary: `本周练了 ${stats.first} 题，首答正确 ${stats.correct} 题，首答错误 ${stats.wrong} 题，已订正 ${stats.corrected} 题，还有 ${stats.pending} 题待订正。`,
      evidenceNote: repeated
        ? `「${pick.entry.unitTitle}」本周出现 ${unitErrors} 次错答或存在关联薄弱记录，值得一起把第一步理清。`
        : "目前只有单次失误记录，暂不直接归因为粗心或方法问题，先看原题听孩子讲思路。",
      promptToAsk: promptQuestionFor(pick.entry),
      actionLabel: "打开待订正原题",
      nextStep: "订正后，次日安排一道不同的新题，确认孩子能否独立完成。",
      example: toExample(pick.entry),
    };
  }

  if (inWindowCorrected.length > 0) {
    const pick = [...inWindowCorrected].sort(
      (a, b) => (b.correction?.at ?? b.at) - (a.correction?.at ?? a.at),
    )[0];
    return {
      kind: "verify_corrected",
      headline:
        stats.first === 0 && stats.crossWeekCorrected > 0
          ? `本周完成 ${stats.crossWeekCorrected} 题跨周订正，下一步用新题确认独立掌握`
          : "本周错题已全部改对，下一步用新题确认独立掌握",
      summary:
        stats.first > 0
          ? `本周练了 ${stats.first} 题，首答正确 ${stats.correct} 题，本周共订正 ${stats.corrected} 题，目前无待订正题。`
          : `本周没有新首答题，完成了 ${stats.crossWeekCorrected} 题往周错题的跨周订正。`,
      evidenceNote:
        "原题订正能帮助当下纠错，但不代表已经稳定掌握；隔天独立答对不同新题才计入掌握进度。",
      promptToAsk: "让孩子用自己的话复述一遍，当时为什么改成了现在的答案。",
      actionLabel: "查看这道订正原题",
      nextStep: "明天安排一道同类不同新题，不给提示看孩子能否一次做对。",
      example: toExample(pick),
    };
  }

  const hintedEntries = inWindowAnswered.filter(
    (e) => e.correct && e.help === true,
  );
  if (hintedEntries.length > 0) {
    const pick = hintedEntries.at(-1)!;
    return {
      kind: "needed_hint",
      headline: `本周作答全对，有 ${stats.hinted} 题首答前用过提示`,
      summary: `本周练了 ${stats.first} 题全部答对，其中独立答对新题 ${stats.independent} 题、提示后答对 ${stats.hinted} 题。`,
      evidenceNote:
        "这次需要提示才顺利完成，不说明方法有问题；用提示答对的题不计入独立掌握日，可换新题确认。",
      promptToAsk: "回看这一题时，温和地问问孩子刚才哪一步有点拿不准。",
      actionLabel: "查看用过提示的原题",
      nextStep: "明天不给提示做一道同类新题，检验能否独立完成。",
      example: toExample(pick),
    };
  }

  const paperCorrectEntries = inWindowAnswered.filter(
    (e) => e.correct && e.help === null,
  );
  if (paperCorrectEntries.length > 0) {
    const pick = paperCorrectEntries.at(-1)!;
    return {
      kind: "paper_confirm",
      headline: `本周纸笔作答对 ${stats.paperUnknownCorrect} 题，独立性待确认`,
      summary: `本周归档纸笔练习 ${stats.paperUnknown} 题，首答正确 ${stats.paperUnknownCorrect} 题；纸面作答不自动计入独立掌握日。`,
      evidenceNote:
        "纸笔回传无法自动判断作答时是否借助提示，建议结合现场观察判断孩子是否独立完成。",
      promptToAsk: "回忆一下这份纸笔练习，孩子是不是全程自己读题、独立写完的？",
      actionLabel: "查看纸笔原题回执",
      nextStep: "如需确认独立掌握，可安排 3 题同课屏幕短练做验证。",
      example: toExample(pick),
    };
  }

  if (inWindowAnswered.length > 0) {
    const pick =
      inWindowAnswered.findLast((e) => e.independent) ??
      inWindowAnswered.at(-1)!;
    return {
      kind: "all_good",
      headline: `本周 ${stats.first} 题全部一次答对，状态很稳`,
      summary: `本周练了 ${stats.first} 题，独立答对新题 ${stats.independent} 题${stats.repeatCorrect ? `，重复题答对 ${stats.repeatCorrect} 题` : ""}，没有待订正错题。`,
      evidenceNote:
        "掌握度按跨日独立答对新题累计，保持每天 3-4 题短练即可稳步巩固。",
      promptToAsk: "请孩子挑一道最拿手的题，当小老师把思路讲给你听。",
      actionLabel: "查看练习回执",
      nextStep: "保持轻松节奏，按课程进度推进或隔天换新题巩固。",
      example: toExample(pick),
    };
  }

  if (poems.count > 0) {
    return {
      kind: "poem_only",
      headline: `本周完成 ${poems.count} 次古诗背诵，暂无做题记录`,
      summary: `语音背诵 ${poems.voiceCount} 次、诗句接龙 ${poems.choiceCount} 次，平均准确率 ${Math.round(poems.averageAccuracy * 100)}%。`,
      evidenceNote:
        "古诗背诵按次数与完成方式统计，和做题正确率分开记录，不混算为学科做题数。",
      promptToAsk: `可以请孩子再完整背一遍《${poems.titles[0]}》，夸夸背得顺畅的诗句。`,
      actionLabel: "安排一次短练热身",
      nextStep: "若想补充语数练习，可从下方选一组 3 题短练发到今日清单。",
      example: null,
    };
  }

  return {
    kind: "empty",
    headline: "这一周还没有做题或背诵记录",
    summary: "当前统计期间内没有自选闯关、家长安排练习、纸笔归档或古诗背诵记录。",
    evidenceNote: "只有全部学习来源都没有记录时才会显示空状态。",
    promptToAsk: "可以从孩子最喜欢的口算热身或一次 3 题闯关轻松开始。",
    actionLabel: "选一组短练发到今日清单",
    nextStep: "先发 3 题短练建立节奏，完成后这里会展示真实原题与证据。",
    example: null,
  };
}

function buildTrend(
  current: WeeklyStats,
  previous: WeeklyStats,
  prevStart: string,
  prevEnd: string,
): WeeklyTrend {
  const firstDelta = current.first - previous.first;
  const accuracyDelta =
    current.first > 0 && previous.first > 0
      ? current.accuracy - previous.accuracy
      : null;

  let summary: string;
  if (current.first === 0 && current.corrected === 0) {
    if (previous.first > 0) {
      summary = `上周练了 ${previous.first} 题（首答正确率 ${Math.round(previous.accuracy * 100)}%），本周尚未开始做题。`;
    } else if (current.poemCount > 0 || previous.poemCount > 0) {
      summary = `本周背诗 ${current.poemCount} 次，上周背诗 ${previous.poemCount} 次。`;
    } else {
      summary = "连续两周暂无做题记录。";
    }
  } else if (previous.first === 0) {
    summary =
      current.first > 0
        ? `上周暂无做题记录，本周完成了 ${current.first} 题（首答正确率 ${Math.round(current.accuracy * 100)}%）。`
        : `上周暂无做题记录，本周完成了 ${current.corrected} 题订正。`;
  } else {
    const countText =
      firstDelta > 0
        ? `比上周多练 ${firstDelta} 题`
        : firstDelta < 0
          ? `比上周少练 ${Math.abs(firstDelta)} 题`
          : `题量与上周持平（${current.first} 题）`;
    const pctDelta = Math.round((accuracyDelta ?? 0) * 100);
    const accText =
      pctDelta > 2
        ? `首答正确率提升 ${pctDelta}%`
        : pctDelta < -2
          ? `首答正确率下降 ${Math.abs(pctDelta)}%`
          : `首答正确率基本持平（${Math.round(current.accuracy * 100)}%）`;
    summary = `${countText}，${accText}。`;
  }

  return {
    previousRange: { start: prevStart, end: prevEnd },
    previousFirst: previous.first,
    previousCorrect: previous.correct,
    previousAccuracy: previous.accuracy,
    previousIndependent: previous.independent,
    previousCorrected: previous.corrected,
    previousPoemCount: previous.poemCount,
    firstDelta,
    accuracyDelta,
    summary,
  };
}

export function buildWeeklyReport(
  db: DatabaseSync,
  childId: string,
  start: string,
  end: string,
  grade: number,
  now = Date.now(),
) {
  const startMs = Date.parse(start + "T00:00:00+08:00");
  const endMs = Date.parse(end + "T00:00:00+08:00") + 86400000;
  const spanDays = Math.max(1, Math.round((endMs - startMs) / 86400000));
  const prevStart = shiftDate(start, -spanDays);
  const prevEnd = shiftDate(end, -spanDays);
  const prevStartMs = Date.parse(prevStart + "T00:00:00+08:00");
  const prevEndMs = Date.parse(prevEnd + "T00:00:00+08:00") + 86400000;

  const unifiedTasks = loadUnifiedTasks(db, childId);
  const annotated = annotateAttempts(unifiedTasks);
  const allRecitations = recitations(db, childId);

  const current = summarizeWindow(
    db,
    childId,
    grade,
    annotated,
    allRecitations,
    startMs,
    endMs,
  );
  const previous = summarizeWindow(
    db,
    childId,
    grade,
    annotated,
    allRecitations,
    prevStartMs,
    prevEndMs,
  );
  const today = dayOf(now);
  const focus = buildFocus(current);
  const trend = buildTrend(current.stats, previous.stats, prevStart, prevEnd);

  return {
    range: {
      start,
      end,
      isCurrentWeek: today >= start && today <= end,
    },
    stats: current.stats,
    sources: current.sources,
    poems: current.poems,
    trend,
    focus,
    targets: current.targets,
  };
}
