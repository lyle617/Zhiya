import { pinyin } from "pinyin-pro";
const clean = (s: string) =>
  s.normalize("NFKC").replace(/[^\p{Script=Han}]/gu, "");
const syllables = (text: string) =>
  pinyin(text, { type: "array", toneType: "none" });
export function matchPoemRecitation(lines: string[], spoken: string) {
  const verses = lines.map(clean);
  const chars = Array.from(verses.join(""));
  const target = verses.flatMap((s) => syllables(s));
  const heard = syllables(clean(spoken));
  const totalChars = chars.length;
  const dp = Array.from(
    { length: target.length + 1 },
    () => new Uint16Array(heard.length + 1),
  );
  for (let i = target.length - 1; i >= 0; i--) {
    for (let j = heard.length - 1; j >= 0; j--) {
      dp[i][j] =
        target[i] === heard[j]
          ? 1 + dp[i + 1][j + 1]
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const matchedIndices: number[] = [];
  let i = 0,
    j = 0;
  while (i < target.length && j < heard.length) {
    if (target[i] === heard[j]) {
      matchedIndices.push(i);
      i++;
      j++;
    } else if (dp[i][j + 1] >= dp[i + 1][j]) j++;
    else i++;
  }
  const missing = chars.findIndex(
    (_, index) => matchedIndices[index] !== index,
  );
  let end = 0;
  const nextLineIndex = verses.findIndex(
    (line) => (end += Array.from(line).length) > missing,
  );
  const accuracy = totalChars ? matchedIndices.length / totalChars : 0;
  return {
    matchedIndices,
    totalChars,
    accuracy,
    passed: accuracy >= 0.85,
    ...(missing >= 0 ? { nextHintChar: chars[missing], nextLineIndex } : {}),
  };
}
