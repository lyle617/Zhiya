import { testAccounts, testParent } from "./test-accounts.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "./workbench.ts";
import { reconcile } from "./paper.ts";

test("双读冲突、模糊笔迹、参考答案错误均须人工核对", () => {
  const q = {
    number: "1",
    stem: "3×4＝□",
    value: "11",
    answer: "12",
    clear: true,
  };
  assert.equal(reconcile([q], [q])[0].status, "accept");
  for (const other of [
    [],
    [{ ...q, value: "12" }],
    [{ ...q, clear: false }],
    [q, q],
  ]) {
    assert.equal(reconcile([q], other)[0].status, "pending");
  }
  const bad = { ...q, answer: "11" };
  assert.equal(reconcile([bad], [bad])[0].status, "pending");
});

test("原卷暂存、分批归档、重复请求与原卷权限", async (t) => {
  const { post, close } = family();
  t.after(close);
  const state = async () => {
    const summary = await (await post("state", {})).json();
    const history = await (
      await post("history?childId=" + summary.childId, undefined)
    ).json();
    return { ...summary, ...history };
  };
  const child = (await state()).children[0].id;
  const homePapers = async () =>
    (
      await (
        await post("history?view=recent&childId=" + child, undefined)
      ).json()
    ).papers;
  const id = crypto.randomUUID();
  const first = {
    number: "1",
    stem: "3×4＝□",
    value: "11",
    answer: "12",
    unit: "cnm_p039",
    reason: "",
    status: "accept",
  };
  const second = {
    ...first,
    number: "2",
    stem: "6×5＝□",
    value: "30",
    answer: "30",
    status: "pending",
  };
  const save = {
    child,
    id,
    version: 0,
    publish: false,
    image: "data:image/png;base64,YQ==",
    rows: [first, second],
  };
  assert.equal((await post("archive", save)).status, 200);
  assert.equal((await state()).tasks.length, 0);
  assert.equal(
    (await (await post("archive", { ...save, id: crypto.randomUUID() })).json())
      .paperId,
    id,
  );
  const archive = { ...save, version: 1, publish: true };
  for (let i = 0; i < 2; i++)
    assert.equal((await post("archive", archive)).status, 200);
  const page = await (await post("paper", { id, child })).json();
  assert.equal(page.rows[0].archived, true);
  assert.equal((await state()).papers[0].pending, 1);
  assert.deepEqual(await homePapers(), (await state()).papers);
  const next = {
    ...archive,
    version: page.version,
    rows: [first, { ...second, status: "accept" }],
  };
  assert.equal((await post("archive", next)).status, 200);
  assert.equal((await post("archive", archive)).status, 409);
  const parent = await state();
  assert.deepEqual(await homePapers(), []);
  assert.equal(parent.tasks.length, 2);
  assert.equal(parent.growth[0].pending, 1);
  assert.deepEqual(parent.growth[0].days, []);
  await post("switch", { child });
  assert.equal((await post("paper", { id, child })).status, 403);
  assert.equal((await post("archive", next)).status, 403);
  assert.deepEqual((await state()).papers, []);
  const task = parent.tasks.find(
    (r: { progress: { correct: boolean }[] }) => !r.progress[0].correct,
  );
  assert.equal(
    (await post("correct", { task: task.id, index: 0, value: "12" })).status,
    200,
  );
  assert.equal((await state()).growth[0].corrected, 1);
});

test("朗读只接受当前题与已给提示，合成失败允许设备回退", async (t) => {
  const texts: string[] = [];
  const { post, close } = family(async (text) => {
    texts.push(text);
    if (texts.length > 2) throw Error("timeout");
    return new Uint8Array([1, 2, 3]);
  });
  t.after(close);
  const state = async () => {
    const summary = await (await post("state", {})).json();
    const history = await (
      await post("history?childId=" + summary.childId, undefined)
    ).json();
    return { ...summary, ...history };
  };
  const child = (await state()).children[0].id;
  await post("plan", {
    key: crypto.randomUUID(),
    child,
    items: [{ unit: "cnm_p039", count: 3, kind: "sync", mode: "bank" }],
  });
  const task = (await state()).tasks[0];
  const input = { task: task.id, index: 0, kind: "read" };
  assert.equal((await post("speech", input)).status, 403);
  await post("switch", { child });
  assert.equal((await post("speech", { ...input, index: 1 })).status, 403);
  assert.equal((await post("speech", { ...input, text: "test" })).status, 400);
  assert.equal((await post("speech", { ...input, kind: "hint" })).status, 404);
  const audio = await post("speech", input);
  assert.equal(audio.headers.get("content-type"), "audio/mpeg");
  const prompt = await (await post("hint", { task: task.id, index: 0 })).json();
  assert.equal((await post("speech", { ...input, kind: "hint" })).status, 200);
  assert.deepEqual(texts, [task.items[0].stem, prompt.hint]);
  assert.deepEqual(await (await post("speech", input)).json(), {
    fallbackText: task.items[0].stem,
  });
});

function family(speech: Parameters<typeof createApp>[2] = null) {
  const { app, close } = createApp(":memory:", null, speech, testAccounts);
  let cookie = "";
  const post = async (path: string, data: unknown): Promise<Response> => {
    if (!cookie && path !== "login") await post("login", testParent);
    const resp = await app.request("http://localhost/api/" + path, {
      method: data === undefined ? "GET" : "POST",
      headers: { cookie, "content-type": "application/json", "X-Zhiya": "1" },
      body: JSON.stringify(data),
    });
    cookie = resp.headers.get("set-cookie")?.split(";")[0] || cookie;
    return resp;
  };
  return { post, close, app };
}

test("独立学生账号只显示绑定档案，家长改密后旧会话失效", async (t) => {
  const { post, close, app } = family();
  t.after(close);
  const primary = (await (await post("state", {})).json()).children[0].id;
  const { id } = await (
    await post("profile", {
      name: "小满",
      grade: 1,
      term: "上",
      minutes: 10,
      interests: "",
    })
  ).json();
  const credentials = {
    username: "second_child",
    password: crypto.randomUUID(),
  };
  const setLogin = (child: string, password: string) =>
    post("studentLogins", { child, username: credentials.username, password });
  assert.equal((await setLogin(primary, credentials.password)).status, 422);
  assert.ok((await setLogin(id, credentials.password)).ok);
  const login = await app.request("http://localhost/api/login", {
    method: "POST",
    headers: { "content-type": "application/json", "X-Zhiya": "1" },
    body: JSON.stringify(credentials),
  });
  assert.ok(login.ok);
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const read = (path: string) =>
    app.request("http://localhost/api/" + path, {
      method: path === "state" ? "POST" : "GET",
      headers: { cookie, "X-Zhiya": "1" },
    });
  const state = await (await read("state")).json();
  assert.equal(state.childId, id);
  assert.equal(state.children.length, 1);
  assert.equal((await read("history?childId=" + primary)).status, 403);
  assert.equal((await read("studentLogins")).status, 403);
  assert.ok((await setLogin(id, crypto.randomUUID())).ok);
  assert.equal((await (await read("state")).json()).locked, true);
});

test("家长派单、孩子断点与提交、权限和回执", async () => {
  const { post, close } = family();
  try {
    const state = await (await post("state", {})).json();
    const id = state.children[0].id;
    assert.equal(state.needsConfirmation, true);
    assert.equal(
      (
        await post("profile", {
          id,
          name: "小禾",
          grade: 2,
          term: "上",
          minutes: 15,
          interests: "",
        })
      ).status,
      200,
    );
    assert.equal(
      (await (await post("state", {})).json()).needsConfirmation,
      false,
    );
    const req = {
      child: id,
      key: crypto.randomUUID(),
      items: [{ unit: "cnm_p039", count: 3, kind: "sync", mode: "bank" }],
    };
    const sent = await (await post("plan", req)).json();
    assert.deepEqual(await (await post("plan", req)).json(), sent);
    assert.equal((await post("switch", { child: id })).status, 200);
    assert.equal((await post("plan", req)).status, 403);
    const current = await (await post("state", {})).json();
    assert.equal(current.tasks.length, 1);
    const task = current.tasks[0];
    assert.deepEqual(sent.taskIds, [task.id]);
    assert.equal(task.items[0].answer, undefined);
    const ref = { task: task.id, index: 0 };
    assert.equal((await post("diagnose", ref)).status, 403);
    assert.equal((await post("hint", { ...ref, level: 2 })).status, 409);
    assert.equal((await post("hint", { task: task.id, index: 0 })).status, 200);
    const second = await (await post("hint", { ...ref, level: 2 })).json();
    assert.equal(second.level, 2);
    assert.equal(second.via, "local");
    assert.deepEqual(await (await post("hint", ref)).json(), second);
    assert.equal((await post("hint", { ...ref, level: 3 })).status, 409);
    const saved = await (await post("state", {})).json();
    assert.deepEqual(saved.tasks[0].items[0].guide, second);
    assert.equal(saved.tasks[0].items[0].answer, undefined);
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
    assert.equal(
      (await post("login", { ...testParent, password: "wrong" })).status,
      403,
    );
    assert.equal((await post("login", testParent)).status, 200);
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

test("原题订正保留首答，跨日复习只发一道新题，孩子之间隔离", async (t) => {
  const { post, close } = family();
  t.after(close);
  let now = Date.parse("2026-12-14T15:50:00Z");
  t.mock.method(Date, "now", () => now);
  const state = async () => {
    const summary = await (await post("state", {})).json();
    const history = await (
      await post("history?childId=" + summary.childId, undefined)
    ).json();
    return { ...summary, ...history };
  };
  const child = (await state()).children[0].id;
  const sibling = (
    await (
      await post("profile", {
        name: "小满",
        grade: 2,
        term: "上",
        minutes: 10,
        interests: "",
      })
    ).json()
  ).id;
  const unit = "cnm_p039";

  await post("plan", {
    key: crypto.randomUUID(),
    child,
    items: [{ unit, count: 3, mode: "bank", kind: "sync" }],
  });
  const task = (await state()).tasks[0];
  const fix = { task: task.id, index: 0, value: task.items[0].answer };
  assert.equal((await post("correct", fix)).status, 403);
  await post("switch", { child });
  const wrong = {
    ...fix,
    value: task.items[0].options?.find((s: string) => s !== fix.value) ?? "999",
  };
  const feedback = await (await post("answer", wrong)).json();
  assert.equal(feedback.answer, undefined);
  assert.equal(feedback.explanation, undefined);
  const pending = await state();
  assert.equal(pending.tasks[0].items[0].answer, undefined);
  assert.equal(pending.tasks[0].items[0].explanation, undefined);
  assert.equal((await post("correct", { ...fix, index: 1 })).status, 409);
  assert.equal((await (await post("correct", wrong)).json()).correct, false);
  assert.equal((await state()).growth[0].pending, 1);
  await post("login", testParent);
  await post("switch", { child: sibling });
  assert.deepEqual((await state()).growth, []);
  assert.equal((await post("correct", fix)).status, 403);
  await post("login", testParent);
  await post("switch", { child });
  for (const index of [1, 2])
    await post("answer", {
      task: task.id,
      index,
      value: task.items[index].answer,
    });
  assert.equal((await post("correct", fix)).status, 200);
  now += 1000;
  assert.equal((await post("correct", fix)).status, 200);
  assert.equal((await post("correct", wrong)).status, 409);
  const result = await state();
  assert.equal(result.growth[0].corrected, 1);
  assert.equal(result.growth[0].pending, 0);
  assert.equal(result.growth[0].days.length, 1);
  assert.equal(result.tasks[0].progress[0].value, wrong.value);
  assert.equal(result.tasks[0].progress[0].correction.at, now - 1000);
  assert.equal((await post("revisit", { unit })).status, 409);
  now += 600000;
  const revisit = async () => (await post("revisit", { unit })).json();
  assert.equal((await post("revisit", { unit, childId: sibling })).status, 403);
  await post("login", testParent);
  assert.equal((await post("revisit", { unit })).status, 403);
  const assign = async () =>
    (await post("revisit", { unit, childId: child })).json();
  const { id } = await assign();
  assert.equal((await assign()).id, id);
  await post("switch", { child });
  assert.ok(id);
  assert.equal((await revisit()).id, id);
  const fresh = (await state()).tasks[0];
  assert.equal(fresh.id, id);
  assert.equal(fresh.items.length, 1);
  assert.equal(fresh.items[0].answer, undefined);
  assert.ok(
    !task.items.some((q: { stem: string }) => q.stem === fresh.items[0].stem),
  );
  await post("login", testParent);
  const value = (await state()).tasks[0].items[0].answer;
  await post("switch", { child });
  await post("answer", { task: id, index: 0, value });
  const goal = (await state()).growth[0];
  assert.equal(goal.evidence[0].reviewed, true);
  assert.equal(goal.mastered, true);
  assert.ok(goal.due > "2026-12-15");
});

test("互动派单和听写在孩子端隐藏答案，订正通过后解锁", async (t) => {
  const { post, close } = family();
  t.after(close);
  const state = async () => (await post("state", {})).json();
  const child = (await state()).childId;
  const book = await (await post("courses?childId=" + child, undefined)).json();
  const chinese = book.courses.find(
    (c: { subject: string; terms: string[] }) =>
      c.subject === "语文" && c.terms.length >= 3,
  );
  const plan = {
    key: crypto.randomUUID(),
    child,
    items: [
      { kind: "interactive_drill", mode: "bank", unit: "cnm_p039", count: 3 },
      { kind: "dictation", mode: "bank", unit: chinese.id, count: 3 },
    ],
  };
  assert.equal((await post("plan", plan)).status, 200);
  const parent = await state();
  const task = parent.tasks.find(
    (t: { kind: string }) => t.kind === "interactive_drill",
  );
  const item = task.items[0];
  await post("switch", { child });
  const dictation = (await state()).tasks.find(
    (t: { kind: string }) => t.kind === "dictation",
  );
  assert.equal(dictation.items[0].dictation, true);
  assert.equal(dictation.items[0].voice, undefined);
  assert.equal(dictation.items[0].answer, undefined);
  const speech = await post("speech", {
    task: dictation.id,
    index: 0,
    kind: "read",
  });
  assert.equal(speech.status, 200);
  const word = parent.tasks.find((t: { id: string }) => t.id === dictation.id)
    .items[0].voice;
  assert.deepEqual(await speech.json(), { fallbackText: word });
  assert.equal(
    (await post("speech", { task: dictation.id, index: 1, kind: "read" }))
      .status,
    403,
  );
  const ref = { task: task.id, index: 0 };
  const wrong = item.options.find((v: string) => v !== item.answer);
  const reply = await (await post("answer", { ...ref, value: wrong })).json();
  assert.equal(reply.reply.correct, false);
  assert.equal(reply.answer, undefined);
  assert.equal(reply.explanation, undefined);
  for (const snapshot of [
    await state(),
    await (await post("history?childId=" + child, undefined)).json(),
  ]) {
    const q = snapshot.tasks.find((t: { id: string }) => t.id === task.id)
      .items[0];
    assert.equal(q.answer, undefined);
    assert.equal(q.explanation, undefined);
  }
  assert.equal(
    (await post("correct", { ...ref, value: item.answer })).status,
    200,
  );
  const q = (await state()).tasks.find((t: { id: string }) => t.id === task.id)
    .items[0];
  assert.equal(q.answer, item.answer);
});
