import assert from "node:assert/strict";
import test from "node:test";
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
