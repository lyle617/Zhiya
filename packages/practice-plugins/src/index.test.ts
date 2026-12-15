import test from "node:test";
import assert from "node:assert/strict";
import { registry } from "./index.ts";
test("同步词表与算术插件判分，选项唯一，保留错因", () => {
  assert.equal(registry.size, 3);
  for (const p of registry.values()) {
    const input = {
      words: ["老师", "老实", "同学", "学校"],
      expression: "3+4×5",
      seed: 0,
    };
    const q = p.generate(input);
    assert.deepEqual(p.generate(input), q);
    assert.equal(q.options.length, new Set(q.options).size);
    assert.equal(q.options.filter((x) => p.verify(q, x).correct).length, 1);
    const wrong = q.options.find((s) => s !== q.answer)!;
    assert.equal(p.toMistakeRecord(q, wrong, "kid").lifecycleState, "red_bud");
  }
  const calc = registry.get("math.calc_choice")!;
  const r = calc.generate({ expression: "17÷5", remainder: true });
  assert.equal(calc.verify(r, "2...7").errorTag, "math.remainder_ge_divisor");
  assert.equal(
    calc.generate({ expression: "3+4×5" }).errors["35"],
    "math.order",
  );
  assert.equal(
    calc.generate({ expression: "30+20" }).errors["5"],
    "math.missing_zero",
  );
});
