// Keep units and free-form answers intact. Only convert an unambiguous number.
export function spokenAnswer(text: string, math: boolean) {
  const answer = text
    .trim()
    .replace(/[。！？!?，,]+$/, "")
    .trim();
  if (!math) return answer;
  const number = answer
    .normalize("NFKC")
    .replace(/^(?:我的答案是|答案是|等于)\s*/, "");
  if (/^\d+$/.test(number)) return number;
  const digits = number
    .replace(/两/g, "二")
    .replace(/[零一二三四五六七八九]/g, (d) =>
      String("零一二三四五六七八九".indexOf(d)),
    );
  if (/^\d+$/.test(digits)) return digits;
  const tens = digits.match(/^([1-9]?)十([1-9]?)$/);
  if (tens) return (tens[1] || "1") + (tens[2] || "0");
  if (digits === "1百") return "100";
  return answer;
}
