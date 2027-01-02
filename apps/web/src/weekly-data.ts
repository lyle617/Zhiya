import type { Goal, State, Task } from "./api";

export type ExtendedTask = Task & {
  origin?: "free_drill" | "assigned_drill";
};

export type RecitationRecord = State["recitations"][number];

export type SourceKey = "free_drill" | "assigned" | "self_practice" | "paper";

export type ClientSourceStat = {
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

export type ClientWeeklyRecord = {
  taskId: string;
  index: number;
  subject: string;
  unit: string;
  unitTitle: string;
  stem: string;
  sourceKey: SourceKey;
  sourceLabel: string;
  at: number;
  answered: boolean;
  correct: boolean;
  help: boolean | null;
  independent: boolean;
  repeat: boolean;
  studentValue: string;
  correctValue?: string;
  correctionValue?: string;
  fixedInWeekAt?: number;
  fixedLaterAt?: number;
  crossWeekFixed: boolean;
  pending: boolean;
};

export type ClientSubjectGroup = {
  subject: string;
  attempts: number;
  correct: number;
  independent: number;
  repeatCorrect: number;
  hinted: number;
  paperUnknown: number;
  paperUnknownCorrect: number;
  wrong: number;
  corrected: number;
  crossWeekCorrected: number;
  pending: number;
  records: ClientWeeklyRecord[];
};

export type ClientWeeklyStats = {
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
};

export type ClientPoemSummary = {
  count: number;
  averageAccuracy: number;
  voiceCount: number;
  choiceCount: number;
  passedCount: number;
  titles: string[];
  records: RecitationRecord[];
};

export type ClientWeeklyTrend = {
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

export type ClientWeeklyFocus = {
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
  example: ClientWeeklyRecord | null;
};

export type ClientWeeklyReport = {
  range: { start: string; end: string; isCurrentWeek: boolean };
  hasActivity: boolean;
  stats: ClientWeeklyStats;
  sources: ClientSourceStat[];
  poems: ClientPoemSummary;
  trend: ClientWeeklyTrend;
  focus: ClientWeeklyFocus;
  subjects: ClientSubjectGroup[];
  records: ClientWeeklyRecord[];
};

export type CachedSummaryEntry<T = unknown> = {
  data: T;
  excluded: number[];
  sent: boolean;
  sentDay?: string;
  sentItemCount?: number;
  sentQuestionCount?: number;
  planKey: string;
};

export type WeeklyUiState<T = unknown> = {
  offset: number;
  openSubjects: Record<string, string[]>;
  summaries: Record<string, CachedSummaryEntry<T>>;
  pendingScrollY: number | null;
};

const shanghaiDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Shanghai",
});

export function dayKey(at: number) {
  return shanghaiDay.format(at);
}

export function weekOf(today: string, offset: number) {
  const date = new Date(today + "T00:00:00Z");
  date.setUTCDate(
    date.getUTCDate() - ((date.getUTCDay() + 6) % 7) - offset * 7,
  );
  const start = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() + 6);
  return { start, end: date.toISOString().slice(0, 10) };
}

export function formatWeekRange(start: string, end: string) {
  const [sy, sm, sd] = start.split("-");
  const [ey, em, ed] = end.split("-");
  if (sy === ey) {
    return `${sy} 年 ${Number(sm)} 月 ${Number(sd)} 日至 ${Number(em)} 月 ${Number(ed)} 日`;
  }
  return `${sy} 年 ${Number(sm)} 月 ${Number(sd)} 日至 ${ey} 年 ${Number(em)} 月 ${Number(ed)} 日`;
}

function inferSubject(unit?: string, pluginType?: string, explicit?: string) {
  if (explicit && explicit !== "历史记录") return explicit;
  const key = pluginType || unit || "";
  if (
    key.startsWith("cn.") ||
    key.startsWith("chinese.") ||
    key.startsWith("zh")
  )
    return "语文";
  if (key.startsWith("math.") || key.startsWith("cnm_")) return "数学";
  if (key.startsWith("en.")) return "英语";
  return "综合";
}

function classifySource(
  task: ExtendedTask,
  help: boolean | null,
): { key: SourceKey; label: string } {
  if (task.kind === "paper" || help === null)
    return { key: "paper", label: "纸笔批改" };
  if (task.origin === "free_drill")
    return { key: "free_drill", label: "自选闯关" };
  if (task.self) return { key: "self_practice", label: "自选练习" };
  return { key: "assigned", label: "家长安排" };
}

const sourceOrder: { key: SourceKey; label: string }[] = [
  { key: "free_drill", label: "自选闯关" },
  { key: "assigned", label: "家长安排" },
  { key: "self_practice", label: "自选练习" },
  { key: "paper", label: "纸笔批改" },
];

type FlatAttempt = {
  task: ExtendedTask;
  index: number;
  unit: string;
  unitTitle: string;
  subject: string;
  stem: string;
  correctValue?: string;
  at: number;
  studentValue: string;
  correct: boolean;
  help: boolean | null;
  independent: boolean;
  repeat: boolean;
  correction?: { at: number; value: string };
  sourceKey: SourceKey;
  sourceLabel: string;
};

function flattenAttempts(tasks: ExtendedTask[], goals: Goal[]): FlatAttempt[] {
  const goalMeta = new Map<
    string,
    {
      subject: string;
      title: string;
      independent: boolean;
      repeat: boolean;
    }
  >();
  for (const goal of goals) {
    for (const ev of goal.evidence) {
      goalMeta.set(ev.task + ":" + ev.index, {
        subject: goal.subject,
        title: goal.title,
        independent: ev.independent,
        repeat: !!ev.repeat,
      });
    }
  }

  const flat: FlatAttempt[] = [];
  for (const task of tasks) {
    task.progress.forEach((attempt, index) => {
      const item = task.items[index];
      if (!attempt || !item) return;
      const meta = goalMeta.get(task.id + ":" + index);
      const source = classifySource(task, attempt.help);
      const subject = inferSubject(
        item.unit,
        task.pluginType,
        meta?.subject ?? item.subject,
      );
      const independent =
        meta?.independent ?? (attempt.correct && attempt.help === false);
      const repeat = meta?.repeat ?? false;
      flat.push({
        task,
        index,
        unit: item.unit,
        unitTitle: meta?.title || task.title,
        subject,
        stem: item.stem,
        correctValue: item.answer,
        at: attempt.at,
        studentValue: attempt.value,
        correct: attempt.correct,
        help: attempt.help,
        independent,
        repeat,
        correction: attempt.correction,
        sourceKey: source.key,
        sourceLabel: source.label,
      });
    });
  }
  return flat;
}

function summarizeWindow(
  flat: FlatAttempt[],
  recitations: RecitationRecord[],
  start: string,
  end: string,
) {
  const during = (at: number) => {
    const day = dayKey(at);
    return day >= start && day <= end;
  };
  const sourceMap = new Map<SourceKey, ClientSourceStat>(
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

  const records: ClientWeeklyRecord[] = [];
  const unitErrorCounts = new Map<string, number>();

  for (const item of flat) {
    const answered = during(item.at);
    const fixedInWeekAt =
      item.correction && during(item.correction.at)
        ? item.correction.at
        : undefined;
    const fixedLaterAt =
      item.correction && !fixedInWeekAt && dayKey(item.correction.at) > end
        ? item.correction.at
        : undefined;
    const crossWeekFixed = !!fixedInWeekAt && !answered;

    if (!answered && !fixedInWeekAt) continue;

    const bucket = sourceMap.get(item.sourceKey)!;
    if (fixedInWeekAt) {
      corrected++;
      bucket.corrected++;
      if (crossWeekFixed) {
        crossWeekCorrected++;
        bucket.crossWeekCorrected++;
      }
    }

    if (answered) {
      first++;
      bucket.first++;
      if (!item.correct) {
        wrong++;
        bucket.wrong++;
        unitErrorCounts.set(
          item.unit,
          (unitErrorCounts.get(item.unit) ?? 0) + 1,
        );
        if (item.help === null) {
          paperUnknown++;
          bucket.paperUnknown++;
        }
        if (!fixedInWeekAt) {
          pending++;
          bucket.pending++;
        }
      } else {
        correct++;
        bucket.correct++;
        if (item.help === null) {
          paperUnknown++;
          paperUnknownCorrect++;
          bucket.paperUnknown++;
        } else if (item.help === true) {
          hinted++;
          bucket.hinted++;
        } else if (item.independent) {
          independent++;
          bucket.independent++;
        } else {
          repeatCorrect++;
        }
      }
    }

    records.push({
      taskId: item.task.id,
      index: item.index,
      subject: item.subject,
      unit: item.unit,
      unitTitle: item.unitTitle,
      stem: item.stem,
      sourceKey: item.sourceKey,
      sourceLabel: item.sourceLabel,
      at: item.at,
      answered,
      correct: item.correct,
      help: item.help,
      independent: item.independent,
      repeat: item.repeat,
      studentValue: item.studentValue,
      correctValue: item.correctValue,
      correctionValue: item.correction?.value,
      fixedInWeekAt,
      fixedLaterAt,
      crossWeekFixed,
      pending: answered && !item.correct && !fixedInWeekAt,
    });
  }

  records.sort((a, b) => (b.fixedInWeekAt ?? b.at) - (a.fixedInWeekAt ?? a.at));

  const poemsInRange = recitations.filter((r) => during(r.createdAt));
  const poemCount = poemsInRange.length;
  const poemAverage = poemCount
    ? poemsInRange.reduce((n, r) => n + r.accuracy, 0) / poemCount
    : 0;
  const poems: ClientPoemSummary = {
    count: poemCount,
    averageAccuracy: poemAverage,
    voiceCount: poemsInRange.filter((r) => r.mode === "voice").length,
    choiceCount: poemsInRange.filter((r) => r.mode !== "voice").length,
    passedCount: poemsInRange.filter((r) => r.accuracy >= 0.85).length,
    titles: [...new Set(poemsInRange.map((r) => r.title))],
    records: poemsInRange,
  };

  const stats: ClientWeeklyStats = {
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
    poemCount,
    poemAverage,
  };

  const sources = [...sourceMap.values()].filter(
    (s) => s.first > 0 || s.corrected > 0,
  );

  const subjectNames = [...new Set(records.map((r) => r.subject))];
  const subjects: ClientSubjectGroup[] = subjectNames.map((subject) => {
    const all = records.filter((r) => r.subject === subject);
    const attempts = all.filter((r) => r.answered);
    const right = attempts.filter((r) => r.correct);
    return {
      subject,
      attempts: attempts.length,
      correct: right.length,
      independent: right.filter((r) => r.independent).length,
      repeatCorrect: right.filter((r) => r.help === false && !r.independent)
        .length,
      hinted: right.filter((r) => r.help === true).length,
      paperUnknown: attempts.filter((r) => r.help === null).length,
      paperUnknownCorrect: right.filter((r) => r.help === null).length,
      wrong: attempts.filter((r) => !r.correct).length,
      corrected: all.filter((r) => !!r.fixedInWeekAt).length,
      crossWeekCorrected: all.filter((r) => r.crossWeekFixed).length,
      pending: attempts.filter((r) => r.pending).length,
      records: all,
    };
  });

  return { stats, sources, poems, records, subjects, unitErrorCounts };
}

function promptQuestionFor(record: ClientWeeklyRecord) {
  if (record.subject === "语文") {
    return "先请孩子把题目和选项逐字读一遍，听听读音、声调或字形哪里容易混。";
  }
  if (record.subject === "数学") {
    return "先请孩子把题读一遍，说说题目给了哪些信息、第一步打算怎么算？";
  }
  return "先请孩子说说自己当时是怎么想的，再一起核对题目条件。";
}

function buildFocus(
  current: ReturnType<typeof summarizeWindow>,
  historical: boolean,
): ClientWeeklyFocus {
  const { stats, records, poems, unitErrorCounts } = current;
  const pendingRecords = records
    .filter((r) => r.pending)
    .sort((a, b) => {
      const diff =
        (unitErrorCounts.get(b.unit) ?? 0) - (unitErrorCounts.get(a.unit) ?? 0);
      return diff !== 0 ? diff : b.at - a.at;
    });

  if (pendingRecords.length > 0) {
    const pick =
      pendingRecords.find((record) => !record.fixedLaterAt) ??
      pendingRecords[0];
    if (pick.fixedLaterAt) {
      return {
        kind: "pending_mistake",
        headline: `该周末待订正的 ${stats.pending} 题，后续已订正`,
        summary: `该周首答 ${stats.first} 题，答对 ${stats.correct} 题。后续订正计入实际完成的那一周。`,
        evidenceNote: "可以请孩子讲讲，第二次做题时换了什么方法。",
        promptToAsk: promptQuestionFor(pick),
        actionLabel: "查看原题和订正",
        nextStep: "查看累计成长，确认孩子后来能否独立完成同类新题。",
        example: pick,
      };
    }
    const errCount = unitErrorCounts.get(pick.unit) ?? 1;
    return {
      kind: "pending_mistake",
      headline: historical
        ? `该周末有 ${stats.pending} 题待订正，先看「${pick.unitTitle}」`
        : stats.pending === 1
          ? `今晚只需回看一道「${pick.unitTitle}」待订正题`
          : `今晚先回看这 1 道「${pick.unitTitle}」待订正题（本周共 ${stats.pending} 题待订正）`,
      summary: `${historical ? "该周" : "本周"}练了 ${stats.first} 题，首答正确 ${stats.correct} 题，首答错误 ${stats.wrong} 题，期间订正 ${stats.corrected} 题，${historical ? "截至周末" : "目前"}有 ${stats.pending} 题待订正。`,
      evidenceNote:
        errCount >= 2
          ? `「${pick.unitTitle}」本周出现 ${errCount} 次错答，值得和孩子一起把第一步理清。`
          : "目前只有单次失误记录，暂不直接归因为粗心或方法问题，先看原题听孩子讲思路。",
      promptToAsk: promptQuestionFor(pick),
      actionLabel: "打开待订正原题",
      nextStep: "订正后，次日安排一道不同的新题，确认孩子能否独立完成。",
      example: pick,
    };
  }

  const fixedRecords = records.filter((r) => !!r.fixedInWeekAt);
  if (fixedRecords.length > 0) {
    const pick = fixedRecords[0];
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
      example: pick,
    };
  }

  const hintedRecords = records.filter(
    (r) => r.answered && r.correct && r.help === true,
  );
  if (hintedRecords.length > 0) {
    const pick = hintedRecords[0];
    return {
      kind: "needed_hint",
      headline: `本周作答全对，有 ${stats.hinted} 题首答前用过提示`,
      summary: `本周练了 ${stats.first} 题全部答对，其中独立答对新题 ${stats.independent} 题、提示后答对 ${stats.hinted} 题。`,
      evidenceNote:
        "这次需要提示才顺利完成，不说明方法有问题；用提示答对的题不计入独立掌握日，可换新题确认。",
      promptToAsk: "回看这一题时，温和地问问孩子刚才哪一步有点拿不准。",
      actionLabel: "查看用过提示的原题",
      nextStep: "明天不给提示做一道同类新题，检验能否独立完成。",
      example: pick,
    };
  }

  const paperCorrect = records.filter(
    (r) => r.answered && r.correct && r.help === null,
  );
  if (paperCorrect.length > 0) {
    const pick = paperCorrect[0];
    return {
      kind: "paper_confirm",
      headline: `本周纸笔作答对 ${stats.paperUnknownCorrect} 题，独立性待确认`,
      summary: `本周归档纸笔练习 ${stats.paperUnknown} 题，首答正确 ${stats.paperUnknownCorrect} 题；纸面作答不自动计入独立掌握日。`,
      evidenceNote:
        "纸笔回传无法自动判断作答时是否借助提示，建议结合现场观察判断孩子是否独立完成。",
      promptToAsk: "回忆一下这份纸笔练习，孩子是不是全程自己读题、独立写完的？",
      actionLabel: "查看纸笔原题回执",
      nextStep: "如需确认独立掌握，可安排 3 题同课屏幕短练做验证。",
      example: pick,
    };
  }

  const answered = records.filter((r) => r.answered);
  if (answered.length > 0) {
    const pick = answered.find((r) => r.independent) ?? answered[0];
    return {
      kind: "all_good",
      headline: `本周 ${stats.first} 题全部一次答对，状态很稳`,
      summary: `本周练了 ${stats.first} 题，独立答对新题 ${stats.independent} 题${stats.repeatCorrect ? `，重复题答对 ${stats.repeatCorrect} 题` : ""}，没有待订正错题。`,
      evidenceNote:
        "掌握度按跨日独立答对新题累计，保持每天 3-4 题短练即可稳步巩固。",
      promptToAsk: "请孩子挑一道最拿手的题，当小老师把思路讲给你听。",
      actionLabel: "查看练习回执",
      nextStep: "保持轻松节奏，按课程进度推进或隔天换新题巩固。",
      example: pick,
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
      nextStep: "若想补充语数练习，可在下方生成巩固草案并发送到今日清单。",
      example: null,
    };
  }

  return {
    kind: "empty",
    headline: "这一周还没有做题或背诵记录",
    summary:
      "当前统计期间内没有自选闯关、家长安排练习、纸笔归档或古诗背诵记录。",
    evidenceNote: "只有全部学习来源都没有记录时才会显示空状态。",
    promptToAsk: "可以从孩子最喜欢的口算热身或一次 3 题闯关轻松开始。",
    actionLabel: "选一组短练发到今日清单",
    nextStep: "先发 3 题短练建立节奏，完成后这里会展示真实原题与证据。",
    example: null,
  };
}

function buildTrend(
  current: ClientWeeklyStats,
  previous: ClientWeeklyStats,
  previousRange: { start: string; end: string },
): ClientWeeklyTrend {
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
    previousRange,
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

export function buildClientWeeklyReport({
  tasks,
  goals,
  recitations = [],
  today,
  offset,
}: {
  tasks: ExtendedTask[];
  goals: Goal[];
  recitations?: RecitationRecord[];
  today: string;
  offset: number;
}): ClientWeeklyReport {
  const { start, end } = weekOf(today, offset);
  const previousRange = weekOf(today, offset + 1);
  const flat = flattenAttempts(tasks, goals);
  const current = summarizeWindow(flat, recitations, start, end);
  const previous = summarizeWindow(
    flat,
    recitations,
    previousRange.start,
    previousRange.end,
  );
  const hasActivity =
    current.stats.first > 0 ||
    current.stats.corrected > 0 ||
    current.poems.count > 0;
  return {
    range: {
      start,
      end,
      isCurrentWeek: today >= start && today <= end,
    },
    hasActivity,
    stats: current.stats,
    sources: current.sources,
    poems: current.poems,
    trend: buildTrend(current.stats, previous.stats, previousRange),
    focus: buildFocus(current, offset > 0),
    subjects: current.subjects,
    records: current.records,
  };
}

// Per-child UI state persistence across Receipt navigation and remounts.
const memoryStore = new Map<string, WeeklyUiState>();

function storageKey(childId: string) {
  const scope =
    typeof sessionStorage !== "undefined"
      ? sessionStorage.getItem("view-scope") || "default"
      : "default";
  return `zhiya-weekly-ui:${scope}:${childId}`;
}

function emptyUiState(): WeeklyUiState {
  return {
    offset: 0,
    openSubjects: {},
    summaries: {},
    pendingScrollY: null,
  };
}

export function readWeeklyUiState<T = unknown>(
  childId: string,
): WeeklyUiState<T> {
  const key = storageKey(childId);
  const cached = memoryStore.get(key);
  if (cached) return cached as WeeklyUiState<T>;
  if (typeof sessionStorage !== "undefined") {
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WeeklyUiState<T>>;
        const hydrated: WeeklyUiState<T> = {
          offset: typeof parsed.offset === "number" ? parsed.offset : 0,
          openSubjects: parsed.openSubjects ?? {},
          summaries: parsed.summaries ?? {},
          pendingScrollY:
            typeof parsed.pendingScrollY === "number"
              ? parsed.pendingScrollY
              : null,
        };
        memoryStore.set(key, hydrated);
        return hydrated;
      }
    } catch {
      /* ignore corrupt storage */
    }
  }
  const fresh = emptyUiState() as WeeklyUiState<T>;
  memoryStore.set(key, fresh);
  return fresh;
}

export function writeWeeklyUiState<T = unknown>(
  childId: string,
  state: WeeklyUiState<T>,
) {
  const key = storageKey(childId);
  memoryStore.set(key, state);
  if (typeof sessionStorage !== "undefined") {
    try {
      sessionStorage.setItem(key, JSON.stringify(state));
    } catch {
      /* ignore storage quota errors */
    }
  }
}

export function updateWeeklyUiState<T = unknown>(
  childId: string,
  updater: (prev: WeeklyUiState<T>) => WeeklyUiState<T>,
): WeeklyUiState<T> {
  const next = updater(readWeeklyUiState<T>(childId));
  writeWeeklyUiState(childId, next);
  return next;
}

export function markWeeklyReturnScroll(childId: string, scrollY: number) {
  updateWeeklyUiState(childId, (prev) => ({
    ...prev,
    pendingScrollY: Math.max(0, Math.round(scrollY)),
  }));
}

export function consumeWeeklyReturnScroll(childId: string): number | null {
  const current = readWeeklyUiState(childId);
  if (current.pendingScrollY === null) return null;
  const y = current.pendingScrollY;
  writeWeeklyUiState(childId, { ...current, pendingScrollY: null });
  return y;
}

export function clearWeeklyUiMemory() {
  memoryStore.clear();
}
