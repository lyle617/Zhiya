import assert from "node:assert/strict";
import test from "node:test";
import { encodeAsrWav } from "@zhiya/shared";
import { uuid } from "../src/api.ts";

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
