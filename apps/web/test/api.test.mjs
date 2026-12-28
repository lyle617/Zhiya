import { renderQrSvg, decodeQrFromCanvas } from "../src/qr.ts";
import assert from "node:assert/strict";
import test from "node:test";
import { encodeAsrWav } from "@zhiya/shared";
import { uuid, firstLesson, lessonLabel } from "../src/api.ts";
import { spokenAnswer } from "../src/spoken-answer.ts";

test("口答只转换完整的数学数字，保留词语和单位", () => {
  assert.equal(spokenAnswer("答案是十二。", true), "12");
  assert.equal(spokenAnswer("二十", true), "20");
  assert.equal(spokenAnswer("两", true), "2");
  assert.equal(spokenAnswer("三十六", true), "36");
  assert.equal(spokenAnswer("十月。", false), "十月");
  assert.equal(spokenAnswer("五厘米", true), "五厘米");
});

test("一上默认从识字第一课开始，入学教育保留原顺序", () => {
  const intro = {
    id: "zh1a.intro-01",
    section: "我上学了",
    title: "我是中国人",
    category: "入学教育",
  };
  const first = {
    id: "zh1a.u01-literacy-01",
    section: "第一单元",
    title: "天地人",
    category: "识字 1",
  };
  const lessons = [intro, first];
  assert.equal(firstLesson(lessons), first);
  assert.equal(lessonLabel(first), "第一单元 · 识字 1 天地人");
  assert.equal(lessons[0], intro);
  assert.equal(
    firstLesson([{ id: "chinese.u01-reading-01", title: "小蝌蚪找妈妈" }])
      .title,
    "小蝌蚪找妈妈",
  );
  assert.equal(firstLesson([]), undefined);
});

test("HTTP 环境缺少 randomUUID 时仍生成合法且独立的 v4 UUID", (t) => {
  const original = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
  Object.defineProperty(crypto, "randomUUID", {
    configurable: true,
    value: undefined,
  });
  t.after(() => {
    if (original) Object.defineProperty(crypto, "randomUUID", original);
    else delete crypto.randomUUID;
  });
  const ids = new Set(Array.from({ length: 64 }, uuid));
  assert.equal(ids.size, 64);
  for (const id of ids)
    assert.match(
      id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
});

test("语音 WAV 使用单声道 16kHz PCM16 小端序，限制采样峰值", () => {
  const bytes = Buffer.from(encodeAsrWav(Float32Array.of(-2, -0.5, 0, 0.5, 2)));
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.readUInt32LE(4), bytes.length - 8);
  assert.equal(bytes.toString("ascii", 8, 16), "WAVEfmt ");
  assert.equal(bytes.readUInt16LE(20), 1);
  assert.equal(bytes.readUInt16LE(22), 1);
  assert.equal(bytes.readUInt32LE(24), 16000);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.readUInt32LE(40), 10);
  assert.deepEqual(
    Array.from({ length: 5 }, (_, i) => bytes.readInt16LE(44 + i * 2)),
    [-32768, -16384, 0, 16384, 32767],
  );
});

test("卷号 SVG 栅格化后扫码，忽略非知芽二维码", () => {
  function scan(text, hit = 1) {
    const svg = renderQrSvg(text);
    const scale = 6;
    const width = Number(svg.match(/viewBox="0 0 (\d+)/)[1]) * scale;
    const data = new Uint8ClampedArray(width * width * 4).fill(255);
    for (const [, col, row] of svg.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
      for (let y = 0; y < scale; y++)
        for (let x = 0; x < scale; x++) {
          const offset =
            ((Number(row) * scale + y) * width + Number(col) * scale + x) * 4;
          data.fill(0, offset, offset + 3);
        }
    }
    const calls = [];
    const result = decodeQrFromCanvas({
      width: width * 2,
      height: width * 3,
      getContext: () => ({
        getImageData(x, y, w, h) {
          calls.push([x, y, w, h]);
          const pixels = new Uint8ClampedArray(w * h * 4).fill(255);
          if (calls.length === hit) {
            for (let i = 0; i < width; i++)
              pixels.set(
                data.subarray(i * width * 4, (i + 1) * width * 4),
                i * w * 4,
              );
          }
          return { data: pixels };
        },
      }),
    });
    const areas = [
      [0, 0, width * 2, width * 3],
      [width, 0, width, Math.ceil(width * 3 * 0.4)],
      [0, 0, width * 2, Math.ceil(width * 3 * 0.38)],
    ];
    assert.deepEqual(calls, areas.slice(0, result ? hit : 3));
    return result;
  }
  for (const hit of [1, 2, 3])
    assert.equal(scan("ZHIYA:ZY-23ABCD", hit), "ZY-23ABCD");
  assert.equal(scan("ZY-23ABCD"), null);
  assert.equal(scan("ZHIYA:ZY-OOABCD"), null);
});
