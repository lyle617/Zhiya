export { bank, fingerprint } from "../../../practice/bank.mjs";
export { generate, publicItem } from "../../../practice/engine.mjs";
import { grade as compare } from "../../../practice/engine.mjs";
import { equivalent, verify } from "@zhiya/math-sandbox";
export function grade(
  item: { answer: string; stem: string; options?: string[] },
  value: string,
) {
  if (item.options) return compare(item, value);
  if (/余|\.\.|…/.test(value) && /余|\.\.|…/.test(item.answer))
    return verify(item.stem, value).correct;
  return compare(item, value) || equivalent(item.answer, value);
}
