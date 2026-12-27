import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createApp } from "./workbench.ts";
import { testAccounts, testParent, testStudent } from "./test-accounts.ts";

function fixture(
  t: TestContext,
  accounts: Parameters<typeof createApp>[3] = testAccounts,
) {
  const { app, close } = createApp(":memory:", null, null, accounts);
  t.after(close);
  const origin = "https://localhost";
  return (path: string, body: unknown = {}, cookie = "") =>
    app.request(origin + "/api/" + path, {
      method: body === null ? "GET" : "POST",
      headers: {
        origin,
        cookie,
        "X-Zhiya": "1",
        "Content-Type": "application/json",
      },
      body: body === null ? undefined : JSON.stringify(body),
    });
}
function token(r: Response) {
  assert.equal(r.status, 200);
  const cookie = r.headers.get("set-cookie")!;
  assert.match(cookie, /Secure/i);
  return cookie.split(";")[0];
}

test("匿名访问锁定，配置缺失、注册和旧 PIN 无法建立会话", async (t) => {
  const request = fixture(t, null);
  assert.equal((await request("login", testParent)).status, 503);
  assert.deepEqual(await (await request("state")).json(), { locked: true });
  for (const path of ["register", "unlock", "profile", "switch", "plan"]) {
    assert.equal((await request(path, { pin: "123456" })).status, 401);
  }
  assert.equal((await request("admin/telemetry", null)).status, 401);
});
test("家长和学生会话轮换，学生仅可使用绑定档案，退出即时失效", async (t) => {
  const request = fixture(t);
  const p = token(await request("login", testParent));
  const { role, childId } = await (await request("state", {}, p)).json();
  assert.equal(role, "parent");
  assert.equal((await request("register", testStudent, p)).status, 404);
  const student = token(await request("login", testStudent, p));
  assert.notEqual(student, p);
  assert.deepEqual(await (await request("state", {}, p)).json(), {
    locked: true,
  });
  const state = await (await request("state", {}, student)).json();
  assert.equal(state.role, "child");
  assert.deepEqual(
    state.children.map((c: { id: string }) => c.id),
    [childId],
  );
  assert.equal(
    (await request("state?childId=" + crypto.randomUUID(), {}, student)).status,
    403,
  );
  assert.equal((await request("admin/telemetry", null, student)).status, 403);
  assert.equal(
    (await request("switch", { child: childId }, student)).status,
    403,
  );
  assert.equal((await request("logout", {}, student)).status, 200);
  assert.deepEqual(await (await request("state", {}, student)).json(), {
    locked: true,
  });
  const stale = fixture(t, { ...testAccounts, childId: crypto.randomUUID() });
  assert.equal((await stale("login", testStudent)).status, 403);
});
test("账号密码不可互换，连续失败限流按账号隔离", async (t) => {
  const request = fixture(t);
  assert.equal(
    (await request("login", { ...testParent, username: "other" })).status,
    403,
  );
  for (let i = 0; i < 5; i++)
    assert.equal(
      (
        await request("login", {
          ...testParent,
          password: testStudent.password,
        })
      ).status,
      403,
    );
  assert.equal((await request("login", testParent)).status, 429);
  assert.equal((await request("login", testStudent)).status, 200);
});
