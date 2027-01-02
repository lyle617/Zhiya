import test from "node:test";
import assert from "node:assert/strict";
import {
  buildClientWeeklyReport,
  clearWeeklyUiMemory,
  consumeWeeklyReturnScroll,
  markWeeklyReturnScroll,
  readWeeklyUiState,
  updateWeeklyUiState,
  weekOf,
  type ExtendedTask,
} from "./weekly-data.ts";
import type { Goal } from "./api.ts";

test("前端周报聚合：7题混合作答与来源拆解、原题焦点、无空态冲突", () => {
  const t1 = Date.parse("2026-12-29T19:00:00+08:00");
  const t2 = Date.parse("2026-12-30T19:00:00+08:00");
  const tasks: ExtendedTask[] = [
    {
      id: "free-1",
      child: "c1",
      day: "2026-12-29",
      kind: "interactive_drill",
      origin: "free_drill",
      self: true,
      pluginType: "math.calc_choice",
      title: "计算题选答案",
      created: t1,
      items: [
        {
          stem: "7＋5＝□",
          unit: "math.calc_choice",
          subject: "数学",
          answer: "12",
        },
        {
          stem: "8＋4＝□",
          unit: "math.calc_choice",
          subject: "数学",
          answer: "12",
        },
        {
          stem: "9＋6＝□",
          unit: "math.calc_choice",
          subject: "数学",
          answer: "15",
        },
        {
          stem: "6＋8＝□",
          unit: "math.calc_choice",
          subject: "数学",
          answer: "14",
        },
      ],
      progress: [
        { value: "12", at: t1, help: false, correct: true },
        { value: "12", at: t1 + 1000, help: false, correct: true },
        { value: "15", at: t1 + 2000, help: false, correct: true },
        {
          value: "13",
          at: t1 + 3000,
          help: false,
          correct: false,
          correction: { value: "14", at: t1 + 4000 },
        },
      ],
    },
    {
      id: "assigned-1",
      child: "c1",
      day: "2026-12-30",
      kind: "sync",
      title: "分类与整理",
      created: t2,
      items: [
        {
          stem: "红圆片 3 枚加红方片 2 枚共几枚？",
          unit: "cnm_1",
          subject: "数学",
          answer: "5",
        },
        {
          stem: "蓝圆片 4 枚和蓝方片 3 枚共几枚？",
          unit: "cnm_1",
          subject: "数学",
          answer: "7",
        },
        {
          stem: "有红圆片 7 枚、蓝圆片 1 枚、红方片 5 枚。红色共几枚？",
          unit: "cnm_1",
          subject: "数学",
          answer: "12",
        },
      ],
      progress: [
        { value: "5", at: t2, help: true, correct: true },
        {
          value: "6",
          at: t2 + 1000,
          help: false,
          correct: false,
          correction: { value: "7", at: t2 + 2000 },
        },
        { value: "8", at: t2 + 3000, help: false, correct: false },
      ],
    },
  ];
  const goals: Goal[] = [
    {
      child: "c1",
      unit: "math.calc_choice",
      dictation: false,
      title: "计算题选答案",
      subject: "数学",
      grade: 0,
      term: "",
      curriculumBound: false,
      pending: 0,
      corrected: 1,
      days: ["2026-12-29"],
      mastered: false,
      due: null,
      dueNow: false,
      hasNew: false,
      active: null,
      evidence: [
        {
          task: "free-1",
          index: 0,
          at: t1,
          correct: true,
          help: false,
          independent: true,
          corrected: false,
          reviewed: false,
        },
        {
          task: "free-1",
          index: 1,
          at: t1 + 1000,
          correct: true,
          help: false,
          independent: true,
          corrected: false,
          reviewed: false,
        },
        {
          task: "free-1",
          index: 2,
          at: t1 + 2000,
          correct: true,
          help: false,
          independent: true,
          corrected: false,
          reviewed: false,
        },
        {
          task: "free-1",
          index: 3,
          at: t1 + 3000,
          correct: false,
          help: false,
          independent: false,
          corrected: true,
          correctionAt: t1 + 4000,
          reviewed: false,
        },
      ],
    },
    {
      child: "c1",
      unit: "cnm_1",
      dictation: false,
      title: "分类与整理",
      subject: "数学",
      grade: 1,
      term: "上",
      curriculumBound: true,
      pending: 1,
      corrected: 1,
      days: [],
      mastered: false,
      due: null,
      dueNow: false,
      hasNew: true,
      active: null,
      evidence: [
        {
          task: "assigned-1",
          index: 0,
          at: t2,
          correct: true,
          help: true,
          independent: false,
          corrected: false,
          reviewed: false,
        },
        {
          task: "assigned-1",
          index: 1,
          at: t2 + 1000,
          correct: false,
          help: false,
          independent: false,
          corrected: true,
          correctionAt: t2 + 2000,
          reviewed: false,
        },
        {
          task: "assigned-1",
          index: 2,
          at: t2 + 3000,
          correct: false,
          help: false,
          independent: false,
          corrected: false,
          reviewed: false,
        },
      ],
    },
  ];

  const report = buildClientWeeklyReport({
    tasks,
    goals,
    today: "2027-01-02",
    offset: 0,
  });

  assert.equal(report.hasActivity, true);
  assert.equal(report.range.start, "2026-12-28");
  assert.equal(report.range.end, "2027-01-03");
  assert.equal(report.stats.first, 7);
  assert.equal(report.stats.correct, 4);
  assert.equal(report.stats.independent, 3);
  assert.equal(report.stats.hinted, 1);
  assert.equal(report.stats.wrong, 3);
  assert.equal(report.stats.corrected, 2);
  assert.equal(report.stats.pending, 1);

  assert.equal(report.sources.length, 2);
  assert.deepEqual(
    report.sources.map((s) => [
      s.key,
      s.first,
      s.correct,
      s.corrected,
      s.pending,
    ]),
    [
      ["free_drill", 4, 3, 1, 0],
      ["assigned", 3, 1, 1, 1],
    ],
  );
  assert.equal(report.subjects.length, 1);
  assert.equal(report.subjects[0].subject, "数学");
  assert.equal(report.subjects[0].records.length, 7);
  assert.equal(report.focus.kind, "pending_mistake");
  assert.equal(report.focus.example?.taskId, "assigned-1");
  assert.match(report.focus.example?.stem ?? "", /红色共几枚/);
});

test("前端周报：跨周更正、纸面独立性待确认、纯背诵周不空态", () => {
  const week1At = Date.parse("2026-12-22T18:00:00+08:00");
  const week2At = Date.parse("2026-12-29T18:00:00+08:00");
  const tasks: ExtendedTask[] = [
    {
      id: "t-cross",
      child: "c1",
      day: "2026-12-22",
      kind: "sync",
      title: "乘法",
      created: week1At,
      items: [
        { stem: "3×4＝□", unit: "cnm_p039", subject: "数学", answer: "12" },
      ],
      progress: [
        {
          value: "11",
          at: week1At,
          help: false,
          correct: false,
          correction: { value: "12", at: week2At },
        },
      ],
    },
    {
      id: "t-paper",
      child: "c1",
      day: "2026-12-30",
      kind: "paper",
      title: "纸笔作业",
      created: week2At,
      items: [
        { stem: "5×6＝□", unit: "cnm_p039", subject: "数学", answer: "30" },
      ],
      progress: [
        { value: "30", at: week2At + 1000, help: null, correct: true },
      ],
    },
  ];
  const week2 = buildClientWeeklyReport({
    tasks,
    goals: [],
    today: "2027-01-02",
    offset: 0,
  });
  assert.equal(week2.stats.first, 1);
  assert.equal(week2.stats.independent, 0);
  assert.equal(week2.stats.paperUnknown, 1);
  assert.equal(week2.stats.paperUnknownCorrect, 1);
  assert.equal(week2.stats.corrected, 1);
  assert.equal(week2.stats.crossWeekCorrected, 1);
  assert.equal(
    week2.records.find((r) => r.taskId === "t-cross")?.crossWeekFixed,
    true,
  );

  const week1 = buildClientWeeklyReport({
    tasks,
    goals: [],
    today: "2027-01-02",
    offset: 1,
  });
  assert.equal(week1.stats.first, 1);
  assert.equal(week1.stats.corrected, 0);
  assert.equal(week1.stats.pending, 1);
  assert.match(week1.focus.headline, /后续已订正/);
  assert.equal(week1.focus.actionLabel, "查看原题和订正");
  assert.equal(
    week1.records.find((r) => r.taskId === "t-cross")?.fixedLaterAt,
    week2At,
  );

  const poemOnly = buildClientWeeklyReport({
    tasks: [],
    goals: [],
    recitations: [
      {
        id: "p1",
        poemId: "yong-e",
        title: "咏鹅",
        mode: "voice",
        accuracy: 0.96,
        hintsUsed: 0,
        starsEarned: 2,
        createdAt: week2At,
      },
    ],
    today: "2027-01-02",
    offset: 0,
  });
  assert.equal(poemOnly.hasActivity, true);
  assert.equal(poemOnly.poems.count, 1);
  assert.equal(poemOnly.poems.voiceCount, 1);
  assert.equal(poemOnly.focus.kind, "poem_only");
});

test("周报 UI 状态持久：从回执返回保留上一周、展开学科、小结、勾选、发送状态与滚动位置，多孩隔离", () => {
  clearWeeklyUiMemory();
  const { start } = weekOf("2027-01-02", 1);

  updateWeeklyUiState("child-a", (prev) => ({
    ...prev,
    offset: 1,
    openSubjects: { ...prev.openSubjects, [start]: ["数学"] },
    summaries: {
      ...prev.summaries,
      [start]: {
        data: { highlights: "已生成历史小结", via: "local" },
        excluded: [1],
        sent: true,
        sentDay: "2027-01-02",
        sentItemCount: 1,
        sentQuestionCount: 3,
        planKey: "key-1",
      },
    },
  }));
  markWeeklyReturnScroll("child-a", 420);

  // 模拟返回周报重新挂载
  const restored = readWeeklyUiState<{ highlights: string }>("child-a");
  assert.equal(restored.offset, 1);
  assert.deepEqual(restored.openSubjects[start], ["数学"]);
  assert.equal(restored.summaries[start].data.highlights, "已生成历史小结");
  assert.deepEqual(restored.summaries[start].excluded, [1]);
  assert.equal(restored.summaries[start].sent, true);
  assert.equal(restored.summaries[start].sentDay, "2027-01-02");
  assert.equal(consumeWeeklyReturnScroll("child-a"), 420);
  assert.equal(consumeWeeklyReturnScroll("child-a"), null);

  // 另一个孩子状态完全隔离
  const other = readWeeklyUiState("child-b");
  assert.equal(other.offset, 0);
  assert.deepEqual(other.openSubjects, {});
  assert.deepEqual(other.summaries, {});
});
