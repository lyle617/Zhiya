import { arithmetic } from "../../../practice/arithmetic.mjs";
import { InputError } from "../../../practice/engine.mjs";
import type { Provider } from "./provider.ts";

type Question = {
  stem: string;
  answer: string;
  type?: string;
  options?: string[];
};
type Course = {
  title: string;
  subject: string;
  grade: number;
  term: string;
  method: string;
};
export type Guide = {
  level: number;
  hint: string;
  via: "local" | "ai";
  at: number;
  ones?: [number, number];
};

function firstQuestion(q: Question, u: Course) {
  if (u.subject === "语文")
    return q.type === "选拼音"
      ? "再读一遍句子，要找的是哪个字的读音？"
      : "读一读空格前后，句子在说谁或什么？";
  const calc = arithmetic(q.stem);
  if (calc) return "看看两个数中间的符号，要做什么运算？";
  return "把题目读给自己听，最后一句要你找什么？";
}

function prompts(q: Question, u: Course) {
  if (u.subject === "语文") {
    if (q.type === "选拼音")
      return [
        "先轻声读一遍，声音是平的、上扬的、拐弯的还是往下的？",
        "把每个读音放回词里，哪个读起来最熟悉？",
      ];
    if (q.type === "形近字")
      return [
        "看看两个字不同的地方，哪个部件和句子的意思有关？",
        "试着给每个字组个词，哪个放进句子更合适？",
      ];
    return [
      "把每个词放回原句，哪一句读起来更通顺？",
      "找找句子里和它有关的词，你找到了哪个？",
    ];
  }
  const calc = arithmetic(q.stem);
  if (calc) {
    if (calc.op === "+")
      return [
        "先看个位，两个数的个位合起来够一个十吗？",
        "用小圆点摆出两个数的个位，能凑满一格十吗？",
      ];
    if (["−", "-"].includes(calc.op))
      return [
        "看看个位，前一个数的个位够减吗？",
        "画一排小棒，要从中拿走几根？",
      ];
    if (["×", "*"].includes(calc.op))
      return [
        "画几个一样大的圈，每个圈里可以放几个点？",
        "读读这两个数，你想到了哪句乘法口诀？",
      ];
    return [
      "把小棒平均分，每份要一样多吗？",
      "想想乘法口诀，哪个数和除数相乘能得到被分的数？",
    ];
  }
  const questions = [
    "圈出题里的数量，每个数分别表示什么？",
    "画一幅小图，已知的量和要找的量有什么关系？",
  ];
  if (/每|几组|几行/.test(q.stem))
    questions.unshift("画出其中一组，哪一个数表示每组有多少？");
  if (/还剩|相差|一共/.test(q.stem))
    questions.push("要找的是合起来的数量，还是相差的数量？");
  return questions;
}

// 只展示预设的问题。模型负责选取适合本题的一步。
export async function guide(
  q: Question,
  u: Course,
  level: number,
  provider: Provider | null,
): Promise<Guide> {
  const local = (hint: string): Guide => ({
    level,
    hint,
    via: "local",
    at: Date.now(),
  });
  if (level === 1) return local(firstQuestion(q, u));
  if (level === 3) {
    const example = exampleFor(q);
    if (!example)
      throw new InputError("这道题暂时没有合适的例子，可以请家长一起看。");
    return local(example);
  }
  const candidates = prompts(q, u);
  const calc = arithmetic(q.stem);
  function step(i: number): Guide {
    const prompt = local(candidates[i]);
    if (calc?.op === "+") prompt.ones = [calc.a % 10, calc.b % 10];
    return prompt;
  }
  if (provider) {
    try {
      const result = await provider.call("coach", {
        subject: u.subject,
        grade: u.grade,
        term: u.term,
        lesson: u.title,
        method: u.method,
        stem: q.stem,
        previous: firstQuestion(q, u),
        candidates,
      });
      const choice = result?.[0]?.choice;
      if (Number.isInteger(choice) && choice >= 0 && choice < candidates.length)
        return { ...step(choice), via: "ai" };
    } catch {
      /* 连接失败时立即使用同一组本地提问。 */
    }
  }
  return step(0);
}

export function exampleFor(q: Question) {
  const calc = arithmetic(q.stem);
  if (!calc) return;
  const { a, b, op, value } = calc;
  const examples =
    op === "+"
      ? (a % 10) + (b % 10) >= 10
        ? ["8＋5", "7＋4", "9＋6", "6＋6"]
        : ["2＋3", "4＋1", "3＋5", "1＋2"]
      : ["−", "-"].includes(op)
        ? a % 10 < b % 10
          ? ["12－5", "13－7", "15－6", "11－3"]
          : ["5－2", "8－3", "7－1", "9－5"]
        : ["×", "*"].includes(op)
          ? ["2×3", "3×4", "2×2", "4×5"]
          : ["6÷2", "8÷4", "12÷3", "10÷2"];
  for (const stem of examples) {
    const ex = arithmetic(stem)!;
    if (
      [a, b].includes(ex.a) ||
      [a, b].includes(ex.b) ||
      [ex.a, ex.b, ex.value].includes(value)
    )
      continue;
    return (
      "换个例子，" +
      stem +
      "＝" +
      ex.value +
      "。把这个例子里的数换回原题，你想先算哪一步？"
    );
  }
}

export async function analyze(
  q: Question,
  u: Course,
  value: string,
  provider: Provider,
) {
  const checks: Record<string, string> =
    u.subject === "数学"
      ? {
          进位遗漏: "个位相加后，十位有没有多一个十？",
          退位遗漏: "借走一个十以后，十位还剩几个十？",
          乘法口诀: "能把用到的那句口诀说一遍吗？",
          运算选择: "为什么选这个运算？",
          数量关系: "题里的每个数各表示什么？",
          单位或书写: "写下的数和题目要求的单位一致吗？",
        }
      : {
          读音和声调: "把这个字放回词里，会怎么读？",
          形近字辨认: "两个字中哪一笔或哪个偏旁不同？",
          词义理解: "换一个词放回句子，意思会怎样变？",
          阅读理解: "能在原文里找到支持答案的那句话吗？",
        };
  checks["尚不确定"] = "能说一说刚才是怎么想的吗？";
  const result = await provider.call("diagnose", {
    subject: u.subject,
    grade: u.grade,
    term: u.term,
    lesson: u.title,
    stem: q.stem,
    options: q.options,
    answer: q.answer,
    value,
    causes: Object.keys(checks),
  });
  const cause = result?.[0]?.cause;
  if (typeof cause !== "string" || !Object.hasOwn(checks, cause))
    throw new InputError("暂时无法判断，请和孩子一起核对。");
  return { cause, question: checks[cause] };
}
