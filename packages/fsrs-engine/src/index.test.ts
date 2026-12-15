import test from "node:test";
import assert from "node:assert/strict";
import { mapBehaviorToRating, schedule, releaseDue, Rating } from "./index.ts";
test("无感评分和可重放排期", () => {
  const normal = {
    correct: true,
    hintsUsed: 0,
    durationMs: 1000,
    isQuickOral: false,
  };
  for (const [i, b] of [
    { correct: false },
    { hintsUsed: 1 },
    {},
    { isQuickOral: true },
  ].entries())
    assert.equal(mapBehaviorToRating({ ...normal, ...b }), i + 1);
  const now = Date.now();
  const first = schedule(undefined, now, Rating.Good);
  assert.ok(first.card.due.getTime() > now);
  assert.deepEqual(schedule(undefined, now, Rating.Good), first);
  assert.ok(
    schedule(undefined, now, Rating.Good, true).card.due <= first.card.due,
  );
  const next = schedule(
    JSON.parse(JSON.stringify(first.card)),
    +first.card.due,
    Rating.Good,
  );
  assert.equal(next.card.reps, 2);
});
test("学段限额和长假积压", () => {
  const list = Array.from({ length: 20 }, (_, due) => ({ due }));
  assert.equal(releaseDue(list, 3, 19).length, 5);
  assert.equal(releaseDue(list, 4, 19, 1).length, 7);
  assert.equal(releaseDue(list, 6, 1e9).length, 4);
  assert.equal(releaseDue(list, 3, 1e9, 4).length, 0);
});
