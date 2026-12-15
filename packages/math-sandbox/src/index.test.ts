import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluate,
  equivalent,
  format,
  verify,
  verifyRemainder,
} from "./index.ts";
test("精确通分、负数、括号、单位与 NFKC", () => {
  for (const [a, b] of [
    ["（３＋５）×２－３÷２", "29/2"],
    ["0.1+0.2", "3/10"],
    ["0.5米", "1/2"],
    ["1/6+1/3", "1/2"],
    ["-1/-2", "1/2"],
    ["9007199254740993+1", "9007199254740994"],
    ["9÷3×2", "6"],
    ["计算：３×４＝□", "12"],
  ])
    assert.equal(format(evaluate(a)), b);
  assert.ok(equivalent("2/4", "0.50 kg"));
  for (const x of [
    "",
    "1÷0",
    "1/0",
    "1+",
    "1..5",
    "1)",
    "(3",
    "2**3",
    "eval(1)",
    "9".repeat(513),
  ])
    assert.throws(() => evaluate(x));
});
test("带余除法须同时满足范围与恒等式", () => {
  for (const s of ["3...2", "３……２", "3余2"])
    assert.ok(verify("17÷5", s).correct);
  assert.equal(verify("17÷5", "2...7").errorTag, "math.remainder_ge_divisor");
  assert.equal(
    verifyRemainder(15, 5, 2, 5).errorTag,
    "math.remainder_ge_divisor",
  );
  assert.ok(!verify("17÷5", "3...1").correct);
  assert.ok(!verify("17÷5", "4...-3").correct);
  assert.ok(!verifyRemainder(12, 0, 1, 0).correct);
});
