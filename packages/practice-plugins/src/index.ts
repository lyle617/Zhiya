import { pinyin, convert } from "pinyin-pro";
import { gameMode } from "@zhiya/shared";
import { evaluate, format, normalize, verify } from "@zhiya/math-sandbox";
import type { PracticePluginMeta, MistakeRecord } from "@zhiya/shared";

export type Input = {
  words?: string[];
  grade?: number;
  term?: string;
  expression?: string;
  remainder?: boolean;
  seed?: number;
};
export type Payload = {
  stem: string;
  options: string[];
  answer: string;
  errors: Record<string, string>;
};
export interface PracticePlugin<TPayload, TAnswer> extends PracticePluginMeta {
  generate(input: Input): TPayload;
  verify(
    payload: TPayload,
    answer: TAnswer,
  ): { correct: boolean; errorTag?: string };
  toMistakeRecord(
    payload: TPayload,
    answer: TAnswer,
    childId: string,
  ): MistakeRecord;
}
export const registry = new Map<string, PracticePlugin<Payload, string>>();
export function register(plugin: PracticePlugin<Payload, string>) {
  if (registry.has(plugin.type)) throw Error("插件已注册");
  registry.set(plugin.type, plugin);
}
function choice(
  type: string,
  subject: PracticePluginMeta["subject"],
  generate: (input: Input) => Payload,
) {
  register({
    type,
    subject,
    gradeRange: [1, 6],
    supportedSkins: ["card", "river", "tower", ...gameMode.options],
    generate,
    verify(p, answer) {
      return p.answer === answer
        ? { correct: true }
        : { correct: false, errorTag: p.errors[answer] || "unknown" };
    },
    toMistakeRecord(p, answer, childId) {
      return {
        childId,
        pluginType: type,
        drillPayload: p,
        answer,
        lifecycleState: "red_bud",
        errorTag: p.errors[answer] || "unknown",
      };
    },
  });
}
function question(
  stem: string,
  answer: string,
  choices: Map<string, string>,
  seed = 0,
): Payload {
  choices.delete(answer);
  const errors = Object.fromEntries([...choices].slice(0, 3));
  const options = Object.keys(errors);
  if (options.length < 1) throw Error("干扰项不足");
  options.splice(seed % (options.length + 1), 0, answer);
  return { stem, answer, options, errors };
}
function wordAt({ words, grade = 2, seed = 0 }: Input) {
  const list = words?.length ? words : fallbackWords[grade];
  return list[seed % list.length];
}
const fallbackWords: Record<number, string[]> = {
  1: ["太阳", "月亮", "大山", "小鸟", "田地", "雨水"],
  2: ["森林", "清晨", "眼睛", "天空", "朋友", "黄河"],
  3: ["蜡烛", "旅行", "观察", "诚实", "清凉", "勇敢", "准备", "窗户"],
  4: ["灿烂", "痕迹", "宽阔", "沸腾", "探索", "灌溉", "昆虫", "茂盛"],
  5: ["吩咐", "珍珠", "酬谢", "协调", "爱慕", "繁殖", "迟延", "叮嘱"],
  6: ["幽雅", "朦胧", "慷慨", "沮丧", "抵御", "陶醉", "屹立", "凝视"],
};
export const briefTips: Record<string, string> = {
  "cn.retroflex": "读一读声母，分清平舌 z、c、s 和翘舌 zh、ch、sh。",
  "cn.nasal": "读到韵尾，留意前鼻音 n 和后鼻音 ng。",
  "cn.initial": "再读声母，分辨鼻音 n 和边音 l。",
  "cn.tone": "从头慢读一次，听听每个字的声调。",
  "cn.similar_shape": "比较形近字的偏旁和笔画，再联系词义。",
  "cn.word": "逐字拼读，把每个音节和汉字对起来。",
  "math.carry": "个位相加满十要进一，个位不够减要从十位退一。",
  "math.missing_zero": "从个位往左检查，数位上的 0 也要写。",
  "math.order": "先算括号里的，再算乘除，最后算加减。",
  "math.remainder_ge_divisor": "余数必须比除数小，看看还能不能再分一份。",
  "math.remainder": "用被除数减去商和除数的积，再检查余数。",
  "math.quotient": "用除数乘商再加上余数，看能否回到被除数。",
  "math.calculation": "先看清运算符号，再算一遍。",
};
const pairs = [
  "晴睛清情请",
  "日目",
  "土士",
  "大小太",
  "己已",
  "河何",
  "近进",
  "木本",
  "在再",
  "人入",
  "问间",
  "座坐",
  "白百",
  "里理",
  "鸟乌",
  "园圆",
];
choice("cn.pinyin_to_word", "语文", (input) => {
  const word = wordAt(input);
  const pronunciation = pinyin(word);
  const validWords = new Set([
    ...(input.words ?? []),
    ...Object.values(fallbackWords).flat(),
  ]);
  const wrong = new Map<string, string>();
  for (const char of word) {
    for (const group of pairs.filter((s) => s.includes(char))) {
      for (const c of group) {
        const alternative = word.replace(char, c);
        if (alternative !== word && !validWords.has(alternative))
          wrong.set(alternative, "cn.similar_shape");
      }
    }
  }
  for (const other of [
    ...(input.words ?? []),
    ...fallbackWords[input.grade ?? 2],
  ]) {
    if (wrong.size >= 3) break;
    if (pinyin(other) === pronunciation) continue;
    wrong.set(
      other,
      pinyin(other, { toneType: "none" }) === pinyin(word, { toneType: "none" })
        ? "cn.tone"
        : "cn.word",
    );
  }
  return question(
    "选出 " + pronunciation + " 对应的字词",
    word,
    wrong,
    input.seed,
  );
});
choice("cn.word_to_pinyin", "语文", (input) => {
  const word = wordAt(input);
  const parts = pinyin(word, { type: "array", toneType: "num" });
  const wrong = new Map<string, string>();
  for (const [i, s] of parts.entries()) {
    function add(change: string, tag: string) {
      if (change === s) return;
      const list = parts.slice();
      list[i] = change;
      wrong.set(convert(list).join(" "), tag);
    }
    add(
      s.replace(/^([zcs])h?/, (m, c) => (m.length === 1 ? c + "h" : c)),
      "cn.retroflex",
    );
    add(
      s.replace(/([aei])ng?(?=\d?$)/, (m) =>
        m.endsWith("g") ? m.slice(0, -1) : m + "g",
      ),
      "cn.nasal",
    );
    add(
      s.replace(/^[nl]/, (m) => (m === "n" ? "l" : "n")),
      "cn.initial",
    );
    for (let n = 1; n <= 4; n++) add(s.replace(/\d?$/, String(n)), "cn.tone");
  }
  return question(
    "选出「" + word + "」的拼音",
    convert(parts).join(" "),
    wrong,
    input.seed,
  );
});
function mathExercise(
  grade: number,
  seed: number,
  term = "下",
  remainder?: boolean,
) {
  let state = seed >>> 0;
  function draw(min: number, max: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return min + Math.floor((state / 4294967296) * (max - min + 1));
  }
  const op = seed % 6;
  const allowExactDivision = grade >= 2;
  const allowRemainder = grade >= 3 || (grade === 2 && term === "下");
  if (remainder || (remainder === undefined && allowRemainder && op === 5)) {
    const divisor = draw(2, grade >= 4 ? 36 : 9);
    const quotient = draw(2, grade >= 4 ? 49 : 9);
    return {
      expression: quotient * divisor + draw(1, divisor - 1) + "÷" + divisor,
      remainder: true,
    };
  }
  if (grade === 1 || op < 2) {
    if (grade === 1 && term === "上") {
      draw(0, 1);
      if (seed % 2) {
        const minuend = draw(2, 10);
        const subtrahend = draw(1, minuend - 1);
        return {
          expression: minuend + "−" + subtrahend,
          remainder: false,
        };
      }
      const a = draw(5, 9);
      const b = draw(10 - a, 9);
      return { expression: a + "+" + b, remainder: false };
    }
    const a =
      draw(1, grade === 1 ? 6 : grade === 2 ? 7 : 70) * 10 + draw(5, 9);
    const b = draw(10 - (a % 10), 9) + (grade >= 2 ? draw(0, 1) * 10 : 0);
    return {
      expression: seed % 2 ? a + b + "−" + b : a + "+" + b,
      remainder: false,
    };
  }
  const a = draw(2, grade >= 5 ? 199 : grade >= 3 ? 99 : 9);
  const b = draw(2, grade >= 4 ? 29 : 9);
  if (op === 3 && allowExactDivision)
    return { expression: a * b + "÷" + b, remainder: false };
  if (op === 4 && grade >= 3)
    return { expression: draw(2, 99) + "+" + a + "×" + b, remainder: false };
  return { expression: a + "×" + b, remainder: false };
}
choice("math.calc_choice", "数学", (input) => {
  const { seed = 0, grade = 2 } = input;
  const { expression, remainder } = input.expression
    ? { expression: input.expression, remainder: input.remainder }
    : mathExercise(grade, seed, input.term, input.remainder);
  const stem = normalize(expression);
  const wrong = new Map<string, string>();
  let answer: string;
  if (remainder) {
    const m = /^(\d+)\/(\d+)$/.exec(stem);
    if (!m || !BigInt(m[2])) throw Error("带余除法算式无效");
    const a = BigInt(m[1]),
      b = BigInt(m[2]),
      q = a / b,
      r = a % b;
    answer = q + "..." + r;
    const invalid = (q > 0n ? q - 1n : 0n) + "..." + (r + b);
    wrong.set(invalid, verify(stem, invalid).errorTag!);
    wrong.set(q + 1n + "..." + r, "math.quotient");
    wrong.set(q + "..." + ((r + 1n) % b), "math.remainder");
  } else {
    const { numerator: n, denominator: d } = evaluate(stem);
    answer = format({ numerator: n, denominator: d });
    const mixed = /^(\d+)([+-])(\d+)([*/])(\d+)$/.exec(stem);
    if (mixed)
      wrong.set(
        format(
          evaluate(
            "(" + mixed[1] + mixed[2] + mixed[3] + ")" + mixed[4] + mixed[5],
          ),
        ),
        "math.order",
      );
    if (d === 1n && /0/.test(answer))
      wrong.set(
        String(BigInt(answer.replace("0", "") || "0")),
        "math.missing_zero",
      );
    for (const delta of [-10n, 10n, -1n, 1n, 2n]) {
      const value = n + delta * d;
      if (value >= 0n || n < 0n) {
        const candidate = format({ numerator: value, denominator: d });
        if (!wrong.has(candidate))
          wrong.set(
            candidate,
            (delta === 10n || delta === -10n) && /^\d+[+-]\d+$/.test(stem)
              ? "math.carry"
              : "math.calculation",
          );
      }
    }
  }
  return question(
    stem.replaceAll("*", "×").replaceAll("/", "÷") +
      (remainder ? "＝（商和余数）" : "＝□"),
    answer,
    wrong,
    seed,
  );
});

export { matchPoemRecitation } from "./poems.ts";
