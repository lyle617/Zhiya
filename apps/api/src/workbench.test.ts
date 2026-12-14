import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./workbench.ts";

test("家长派单、孩子断点与提交、权限和回执", async () => {
  const { app, close } = createApp(":memory:", null);
  let cookie = "";
  const post = async (path: string, data: unknown) => {
    const resp = await app.request("http://localhost/api/" + path, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "X-Zhiya": "1" },
      body: JSON.stringify(data),
    });
    cookie = resp.headers.get("set-cookie")?.split(";")[0] || cookie;
    return resp;
  };
  try {
    const state = await (await post("state", {})).json();
    const id = state.children[0].id;
    const req = {
      child: id,
      key: crypto.randomUUID(),
      items: [{ unit: "cnm_p039", count: 3, kind: "sync", mode: "bank" }],
    };
    assert.equal((await post("plan", req)).status, 200);
    assert.equal((await post("plan", req)).status, 200);
    assert.equal(
      (await post("switch", { child: id, pin: "321987" })).status,
      200,
    );
    assert.equal((await post("plan", req)).status, 403);
    const current = await (await post("state", {})).json();
    assert.equal(current.tasks.length, 1);
    const task = current.tasks[0];
    assert.equal(task.items[0].answer, undefined);
    assert.equal((await post("hint", { task: task.id, index: 0 })).status, 200);
    assert.equal(
      (await post("answer", { task: task.id, index: 0, value: "0" })).status,
      200,
    );
    assert.equal(
      (await post("answer", { task: task.id, index: 0, value: "0" })).status,
      200,
    );
    assert.equal(
      (await (await post("state", {})).json()).tasks[0].progress.length,
      1,
    );
    assert.equal(
      (await (await post("state", {})).json()).tasks[0].progress[0].help,
      true,
    );
    for (const index of [1, 2])
      assert.equal(
        (await post("answer", { task: task.id, index, value: "0" })).status,
        200,
      );
    const own = await (await post("self", { kind: "challenge" })).json();
    assert.ok(own.id);
    assert.equal(
      (await (await post("self", { kind: "challenge" })).json()).id,
      own.id,
    );
    assert.equal((await post("unlock", { pin: "000000" })).status, 403);
    assert.equal((await post("unlock", { pin: "321987" })).status, 200);
    const latest = await (await post("state", {})).json();
    assert.equal(
      latest.tasks.find((t: { id: string }) => t.id === task.id).progress
        .length,
      3,
    );
  } finally {
    close();
  }
});
