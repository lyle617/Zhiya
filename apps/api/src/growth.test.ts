import test from "node:test";
import assert from "node:assert/strict";
import { summarize, dayOf, evaluateGrowth } from "./growth.ts";

test("同课听写另计，换选项顺序和提示后成功不增加独立日", () => {
  const start = Date.parse("2026-12-01T06:00:00Z");
  const unit = "cn";
  const q = { unit, stem: "选出正确的字", options: ["日", "月"] };
  const items = [
    q,
    { ...q, options: ["月", "日"] },
    { unit, stem: "读句子" },
    { unit, stem: "第 1 个字词", voice: "日" },
  ];
  const progress = items.map((_, i) => ({
    at: start + i * 86400000,
    value: "日",
    correct: true,
    help: i === 2,
  }));
  const rows = [
    {
      id: "1",
      child: "A",
      title: "日月",
      items: JSON.stringify(items),
      progress: JSON.stringify(progress),
    },
  ];
  const units = [
    {
      id: unit,
      title: "日月",
      grade: 1,
      term: "上",
      subject: "语文",
      items: [q],
      terms: ["日", "月"],
    },
  ];
  const [words, lesson] = evaluateGrowth(rows, units, start + 4 * 86400000);
  assert.equal(words.goal.dictation, true);
  assert.equal(words.next?.voice, "月");
  assert.deepEqual(lesson.goal.days, ["2026-12-01"]);
  assert.equal(lesson.goal.hasNew, false);
  assert.ok(lesson.goal.due! > "2026-12-03");
});

test("订正不增加独立日，跨日不同新题才计掌握，再错重新计算", () => {
  const start = Date.parse("2026-12-14T15:50:00Z");
  assert.equal(dayOf(start + 600000), "2026-12-15");
  const rows = [
    {
      id: "task",
      child: "A",
      title: "乘法",
      items: JSON.stringify(
        ["A", "B", "B", "C", "D", "E"].map((key) => ({
          key,
          stem: key,
          unit: "math",
        })),
      ),
      progress: "[]",
    },
  ];
  const history: unknown[] = [];
  function add(
    minutes: number,
    correct = true,
    help = false,
    corrected = false,
  ) {
    history.push({
      value: "0",
      at: start + minutes * 60000,
      correct,
      help,
      ...(corrected ? { correction: { at: start + 60000, value: "6" } } : {}),
    });
    rows[0].progress = JSON.stringify(history);
    return summarize(rows, [], start + minutes * 60000)[0];
  }
  const first = add(0, false, false, true);
  assert.equal(first.pending, 0);
  assert.equal(first.corrected, 1);
  assert.equal(first.due, "2026-12-15");
  assert.equal(add(12).days.length, 1);
  assert.equal(add(1452).days.length, 1);
  assert.equal(add(1453, true, true).days.length, 1);
  assert.equal(add(1454).mastered, true);
  const reopened = add(1455, false);
  assert.equal(reopened.days.length, 0);
  assert.equal(reopened.evidence[0].reviewed, false);
  assert.equal(reopened.due, null);
});

test("晚些订正后由 FSRS 复习，掌握后仍有排期", () => {
  const start = Date.parse("2026-12-01T06:00:00Z");
  const at = (days: number) => start + days * 86400000;
  const items = ["A", "B", "C", "D", "E"].map((stem) => ({ unit: "u", stem }));
  const course = {
    id: "u",
    title: "加法",
    grade: 1,
    term: "上",
    subject: "数学",
    items,
  };
  const attempts = [
    {
      correct: false,
      help: false,
      value: "1",
      at: start,
      correction: { at: at(2), value: "2" },
    },
    ...[3, 5, 9, 10].map((d) => ({
      correct: true,
      help: d === 10,
      value: "2",
      at: at(d),
    })),
  ];
  function after(n: number, day: number) {
    const rows = [
      {
        id: "1",
        child: "A",
        title: "加法",
        items: JSON.stringify(items.slice(0, n)),
        progress: JSON.stringify(attempts.slice(0, n)),
      },
    ];
    return summarize(rows, [course], at(day))[0];
  }
  assert.equal(after(1, 2).due, "2026-12-04");
  assert.ok(after(2, 3).due! > dayOf(at(3)));
  assert.equal(after(3, 5).mastered, true);
  assert.equal(after(3, 9).dueNow, after(3, 9).due! <= dayOf(at(9)));
  assert.ok(after(4, 9).due! > dayOf(at(9)));
  assert.ok(after(5, 10).due! > dayOf(at(10)));
  assert.equal(after(5, 10).hasNew, false);
});
