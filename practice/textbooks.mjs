import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 封面审核章与原件指纹绑定，换版后需重新核对目录和插页。
const originals = {
  语文1上: [
    "8028f3c0dd09a34837ca58511c1b97069f8253211ec561e915267dd38d441a6b",
    47,
  ],
  数学1上: [
    "a16eaa0293f618405754ee8a652ec50310e6e41382c4d5a7fee08b95e1901957",
    7,
  ],
  语文1下: [
    "b13b7b71238e2a8c7f748711e79fb77df9900845bbcc2d606521dfa71e2960e2",
    39,
  ],
  数学1下: [
    "9cc1fecffbbeeac440ef54e2ca62b728663665cb73338713390645e62927d86f",
    8,
  ],
  语文2上: [
    "a482d8072e809d0dc869f0b21c9f213ba718bb83d59ec1385154afcf4d1ff6b2",
    39,
  ],
  数学2上: [
    "d0ee4e1d113286cd67c44b3583de1f228ca5ac76db5118e05932c66dbe6cfdd1",
    8,
  ],
  语文2下: [
    "b2d9a9711080382c0f2fde87f421e4b993567c3db852269816b21ad8c6a52a23",
    40,
  ],
  数学2下: [
    "2961a96dc74c01d264be92ed55193b0954338a3f5d3340c0104b9ff739173071",
    7,
  ],
};
const clubs = {
  "1上": "读书真快乐",
  "1下": "读读童谣和儿歌",
  "2上": "读读童话故事",
  "2下": "读读儿童故事",
};
const activities = new Set([
  "数学游戏",
  "欢乐购物街",
  "校园小导游",
  "身体上的尺子",
  "时间在哪里",
  "数学连环画",
]);
const categories = { reading: "阅读", pinyin: "汉语拼音", literacy: "识字" };
const compact = (s) => s.normalize("NFKC").replace(/[.·\s…]/g, "");

export function calibrateBooks(books, db, root) {
  const seen = new Set();
  const get = db.prepare("SELECT text,source FROM page WHERE book=? AND num=?");
  for (const b of books) {
    const code = b.grade + b.term;
    const name = b.subject + code;
    const [digest, count] = originals[name] || [];
    if (
      !digest ||
      b.id !== digest ||
      seen.has(name) ||
      b.entries.length !== count
    )
      throw Error("教材原件或目录变动：" + name);
    seen.add(name);
    const pdf = readFileSync(
      join(root, "textbook-library", "books", digest + ".pdf"),
    );
    if (
      createHash("sha256").update(pdf).digest("hex") !== digest ||
      get.get(digest, 11)?.source !== "quarantined"
    )
      throw Error("教材指纹或隔离页不符：" + name);
    const math = b.subject === "数学";
    const offset = math
      ? code === "2下"
        ? 5
        : 4
      : { "1上": 4, "1下": 3, "2上": 4, "2下": 5 }[code];
    const contents = math
      ? [offset]
      : b.grade === 1
        ? [3, 4, 5]
        : code === "2上"
          ? [3, 4]
          : [4, 5];
    const toc = compact(
      contents.map((num) => get.get(digest, num).text).join(""),
    );
    const last = math
      ? { "1上": 116, "1下": 95, "2上": 105, "2下": 103 }[code]
      : Infinity;
    if (math && !compact(get.get(digest, last).text).includes("自我评价"))
      throw Error("复习页需复核：" + name);
    let previous = 0,
      chapter = 0;
    for (const e of b.entries) {
      e.pages = e.pages.filter((n) => n <= last);
      const physical = e.printed + offset;
      const start = physical + Number(physical >= 11);
      if (e.title === "快乐读书吧") e.subtitle = clubs[code];
      const label = e.title;
      const match = e.key.match(/-(literacy|reading|pinyin)-(\d+)$/);
      const number = match ? Number(match[2]) : "";
      // 一上目录第 4 页文字层漏 k，已对照原图和第 32 页。
      const title =
        e.title === "快乐读书吧"
          ? e.subtitle
          : name === "语文1上" && label === "g k h"
            ? "g h"
            : label;
      const expected = compact(
        math ? e.printed + title : number + title + e.printed,
      );
      if (
        !toc.includes(expected) ||
        (e.subtitle && !toc.includes(e.title)) ||
        e.printed <= previous ||
        e.start !== start ||
        e.pages[0] !== start ||
        e.pages.some((n) => n === 11 || !get.get(digest, n)?.text?.trim())
      )
        throw Error(
          "目录或正文页不符：" + name + " " + label + " " + e.printed,
        );
      previous = e.printed;
      if (math) {
        e.category = activities.has(e.title)
          ? "实践活动"
          : "第" + "一二三四五六七八"[chapter++] + "单元";
      } else {
        e.category = match
          ? categories[match[1]] + " " + number
          : e.key.startsWith("intro-")
            ? "入学教育"
            : e.key.endsWith("garden")
              ? "语文园地"
              : e.section === "附录"
                ? "附录"
                : "整本书阅读";
      }
    }
  }
  if (seen.size !== Object.keys(originals).length)
    throw Error("缺少一二年级教材");
}

export function orderCourses(units) {
  // 只改变同册目标的顺序，保留历史任务和错题使用的 ID。
  return units.sort(
    (a, b) =>
      a.subject.localeCompare(b.subject, "zh-CN") ||
      a.grade - b.grade ||
      Number(a.term === "下") - Number(b.term === "下") ||
      (a.page ?? Infinity) - (b.page ?? Infinity),
  );
}
