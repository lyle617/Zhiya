import { matchPoemRecitation } from "./poems.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { verify } from "@zhiya/math-sandbox";
import { registry, briefTips } from "./index.ts";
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

test("拼音使用标准声调符号，单词表也有四个不同选项", () => {
  const plugin = registry.get("cn.word_to_pinyin")!;
  assert.equal(plugin.generate({ words: ["森林"] }).answer, "sēn lín");
  for (let grade = 1; grade <= 6; grade++) {
    for (let seed = 0; seed < 8; seed++)
      assert.equal(new Set(plugin.generate({ grade, seed }).options).size, 4);
  }
  for (const word of ["森林", "朋友", "绿", "的"]) {
    const q = plugin.generate({ words: [word] });
    assert.doesNotMatch(q.stem, /数字表示声调/);
    assert.doesNotMatch(q.options.join(" "), /[0-9]/);
    assert.equal(new Set(q.options).size, 4);
  }
});
test("分年级动态计算，进退位、乘除、混合及带余除法由沙盒复核", () => {
  const calc = registry.get("math.calc_choice")!;
  for (let grade = 1; grade <= 6; grade++) {
    const stems = new Set<string>();
    for (let seed = 0; seed < 120; seed++) {
      const q = calc.generate({ grade, seed, term: "下" });
      stems.add(q.stem);
      assert.equal(new Set(q.options).size, 4);
      assert.ok(
        verify(q.stem.split("＝")[0], q.answer).correct,
        q.stem + q.answer,
      );
      for (const tag of Object.values(q.errors)) assert.ok(briefTips[tag]);
    }
    const all = [...stems].join(" ");
    assert.ok(stems.size > 12);
    assert.match(all, /\+/);
    assert.match(all, /-/);
    if (grade === 1) assert.doesNotMatch(all, /[×÷]/);
    if (grade >= 2) assert.match(all, /÷\d+＝（商和余数）/);
    if (grade >= 3) assert.match(all, /\+\d+×/);
  }
});

test("一上不出退位减法，二上包含表内除法且不出带余除法", () => {
  const calc = registry.get("math.calc_choice")!;

  const g1UpperStems = new Set<string>();
  let g1UpperSub = 0;
  let g1UpperAdd = 0;
  for (let seed = 0; seed < 120; seed++) {
    const q = calc.generate({ grade: 1, term: "上", seed });
    const expr = q.stem.split("＝")[0];
    g1UpperStems.add(q.stem);
    assert.equal(new Set(q.options).size, 4);
    assert.ok(verify(expr, q.answer).correct, q.stem + q.answer);
    for (const tag of Object.values(q.errors)) assert.ok(briefTips[tag]);
    assert.doesNotMatch(expr, /[×÷]/);
    const sub = /^(\d+)-(\d+)$/.exec(expr);
    if (sub) {
      g1UpperSub++;
      const left = Number(sub[1]);
      const right = Number(sub[2]);
      assert.ok(left <= 10, "一上减法不应超出10以内退位范围: " + expr);
      assert.ok(right >= 1 && right < left, "一上减法算式应合理: " + expr);
    }
    const add = /^(\d+)\+(\d+)$/.exec(expr);
    if (add) {
      g1UpperAdd++;
      assert.ok(Number(add[1]) + Number(add[2]) <= 20, "一上加法应在20以内: " + expr);
    }
  }
  assert.ok(g1UpperStems.size > 20);
  assert.ok(g1UpperAdd > 0 && g1UpperSub > 0);

  const g2UpperStems = new Set<string>();
  let g2UpperExactDiv = 0;
  for (let seed = 0; seed < 120; seed++) {
    const q = calc.generate({ grade: 2, term: "上", seed });
    const expr = q.stem.split("＝")[0];
    g2UpperStems.add(q.stem);
    assert.equal(new Set(q.options).size, 4);
    assert.ok(verify(expr, q.answer).correct, q.stem + q.answer);
    for (const tag of Object.values(q.errors)) assert.ok(briefTips[tag]);
    assert.doesNotMatch(q.stem, /商和余数/);
    assert.doesNotMatch(expr, /\+\d+×/);
    const div = /^(\d+)÷(\d+)$/.exec(expr);
    if (div) {
      g2UpperExactDiv++;
      const dividend = Number(div[1]);
      const divisor = Number(div[2]);
      assert.equal(dividend % divisor, 0, "二上除法应为表内整除: " + expr);
      assert.ok(divisor >= 2 && divisor <= 9);
      assert.ok(dividend / divisor >= 2 && dividend / divisor <= 9);
    }
  }
  assert.ok(g2UpperStems.size > 20);
  assert.ok(g2UpperExactDiv > 0, "二上应包含表内除法题");
});

test("同音形近错词可辨析，同音合法词不同时出现在选项中", () => {
  const plugin = registry.get("cn.pinyin_to_word")!;
  for (const [word, wrong] of [
    ["再见", "在见"],
    ["附近", "附进"],
    ["花园", "花圆"],
  ]) {
    const q = plugin.generate({ words: [word] });
    assert.equal(q.answer, word);
    assert.ok(q.options.includes(wrong));
    assert.deepEqual(plugin.verify(q, wrong), {
      correct: false,
      errorTag: "cn.similar_shape",
    });
  }
  const q = plugin.generate({ words: ["在", "再"] });
  assert.equal(q.options.length, 4);
  assert.ok(!q.options.includes("再"));
});

test("古诗按无调拼音有序匹配，漏字定位且保留后续命中", () => {
  const lines = ["白毛浮绿水，", "红掌拨清波。"];
  const pass = matchPoemRecitation(lines, "白猫服绿水！红掌拨清波");
  assert.ok(pass.passed);
  assert.equal(pass.accuracy, 1);
  assert.equal(pass.nextHintChar, undefined);
  const partial = matchPoemRecitation(lines, "白毛浮绿水红拨波");
  assert.deepEqual(partial.matchedIndices, [0, 1, 2, 3, 4, 5, 7, 9]);
  assert.equal(partial.accuracy, 0.8);
  assert.equal(partial.passed, false);
  assert.equal(partial.nextHintChar, "掌");
  assert.equal(partial.nextLineIndex, 1);
});
