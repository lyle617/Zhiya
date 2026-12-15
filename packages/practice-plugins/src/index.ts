import { pinyin } from "pinyin-pro";
import { evaluate, format, normalize, verify } from "@zhiya/math-sandbox";
import type { PracticePluginMeta, MistakeRecord } from "@zhiya/shared";

export type Input = {
  words?: string[];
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
    supportedSkins: ["card", "river", "tower"],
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
function wordAt({ words = [], seed = 0 }: Input) {
  const word = words[seed % words.length];
  if (!word) throw Error("本课没有同步词表");
  return word;
}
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
  const wrong = new Map<string, string>();
  for (const char of word) {
    for (const group of pairs.filter((s) => s.includes(char))) {
      for (const c of group) {
        const alternative = word.replace(char, c);
        if (pinyin(alternative) !== pronunciation)
          wrong.set(alternative, "cn.similar_shape");
      }
    }
  }
  for (const other of input.words ?? []) {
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
      wrong.set(list.join(" "), tag);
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
    "选出「" + word + "」的拼音（数字表示声调）",
    parts.join(" "),
    wrong,
    input.seed,
  );
});
choice(
  "math.calc_choice",
  "数学",
  ({ expression = "34＋28", remainder, seed }) => {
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
        if (value >= 0n || n < 0n)
          wrong.set(
            format({ numerator: value, denominator: d }),
            delta === 10n || delta === -10n ? "math.carry" : "math.calculation",
          );
      }
    }
    return question(
      stem.replaceAll("*", "×").replaceAll("/", "÷") +
        (remainder ? "＝（商和余数）" : "＝□"),
      answer,
      wrong,
      seed,
    );
  },
);
