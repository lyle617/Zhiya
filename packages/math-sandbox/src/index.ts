export type Rational = { numerator: bigint; denominator: bigint };
function fraction(n: bigint, d = 1n): Rational {
  if (!d) throw new RangeError("除数不能为零");
  if (d < 0n) {
    n = -n;
    d = -d;
  }
  let a = n < 0n ? -n : n,
    b = d;
  while (b) {
    [a, b] = [b, a % b];
  }
  return { numerator: n / a, denominator: d / a };
}
export function format({ numerator: n, denominator: d }: Rational) {
  return d === 1n ? String(n) : n + "/" + d;
}
export function normalize(raw: string) {
  if (raw.length > 512) throw new RangeError("算式过长");
  return raw
    .normalize("NFKC")
    .trim()
    .replace(/^计算:?/, "")
    .replace(/\s+/g, "")
    .replaceAll("−", "-")
    .replaceAll("×", "*")
    .replaceAll("÷", "/")
    .replace(/=[□_?]*$/, "")
    .replace(
      /(?:千米|厘米|毫米|平方米|平方厘米|米|元|角|分|秒|分钟|小时|个|只|本|人|辆|克|千克|升|毫升|cm|kg|km|mm|ml|m|g|l|m2|cm2)$/i,
      "",
    );
}
export function evaluate(input: string): Rational {
  const text = normalize(input);
  let pos = 0;
  function atom(): Rational {
    const ch = text[pos];
    if (ch === "+" || ch === "-") {
      pos++;
      const v = atom();
      return ch === "-" ? fraction(-v.numerator, v.denominator) : v;
    }
    if (ch === "(") {
      pos++;
      const v = expression(0);
      if (text[pos++] !== ")") throw new SyntaxError("括号未配对");
      return v;
    }
    const token = /^(?:\d+(?:\.\d+)?|\.\d+)/.exec(text.slice(pos))?.[0];
    if (!token) throw new SyntaxError("需要数字");
    pos += token.length;
    return fraction(
      BigInt(token.replace(".", "")),
      10n ** BigInt(token.split(".")[1]?.length ?? 0),
    );
  }
  function expression(min: number): Rational {
    let v = atom();
    while (pos < text.length) {
      const op = text[pos];
      const precedence =
        op === "+" || op === "-" ? 1 : op === "*" || op === "/" ? 2 : 0;
      if (precedence <= min) break;
      pos++;
      const { numerator: a, denominator: b } = v;
      const { numerator: c, denominator: d } = expression(precedence);
      if (op === "*") v = fraction(a * c, b * d);
      else if (op === "/") v = fraction(a * d, b * c);
      else v = fraction(a * d + (op === "+" ? c : -c) * b, b * d);
    }
    return v;
  }
  const result = expression(0);
  if (pos !== text.length) throw new SyntaxError("无法解析算式");
  return result;
}
export function equivalent(a: string, b: string) {
  try {
    return format(evaluate(a)) === format(evaluate(b));
  } catch {
    return false;
  }
}
export function verifyRemainder(
  a: bigint | number,
  b: bigint | number,
  q: bigint | number,
  r: bigint | number,
) {
  const [n, d, x, y] = [a, b, q, r].map(BigInt);
  if (d <= 0n || n < 0n || x < 0n || y < 0n)
    return { correct: false, errorTag: "math.invalid_division" };
  if (y >= d) return { correct: false, errorTag: "math.remainder_ge_divisor" };
  return x * d + y === n
    ? { correct: true }
    : { correct: false, errorTag: "math.wrong_quotient" };
}
export function verify(expression: string, answer: string) {
  try {
    const div = /^(\d+)\/(\d+)$/.exec(normalize(expression));
    const qr = /^(\d+)(?:\.{2,}|余|⋯+)(-?\d+)$/.exec(normalize(answer));
    if (qr && div)
      return verifyRemainder(
        BigInt(div[1]),
        BigInt(div[2]),
        BigInt(qr[1]),
        BigInt(qr[2]),
      );
    return equivalent(expression, answer)
      ? { correct: true }
      : { correct: false, errorTag: "math.incorrect" };
  } catch {
    return { correct: false, errorTag: "math.invalid" };
  }
}
// 仅为按两个操作数生成的教学提示提供安全整数。
export function arithmetic(stem: string) {
  const m = /^(\d{1,4})([+*/-])(\d{1,4})$/.exec(normalize(stem));
  if (!m || (m[2] === "/" && BigInt(m[3]) === 0n)) return null;
  const value = evaluate(stem);
  return {
    a: Number(m[1]),
    b: Number(m[3]),
    op: m[2] === "*" ? "×" : m[2] === "/" ? "÷" : m[2],
    value: Number(value.numerator) / Number(value.denominator),
  };
}
