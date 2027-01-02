import { testAccounts, testParent } from "./test-accounts.ts";
import { reconcile } from "./paper.ts";
import { createServer } from "node:http";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { createApp } from "./workbench.ts";
import { guard, tracePrerequisiteGap } from "./ai/tutor-agent.ts";
import { createRouter, routeSchema, unseal } from "./ai/router.ts";
import { addChunk, search, rrf } from "./modules/kb.ts";
import { seed } from "./context.ts";
import { sampleBank } from "../../../practice/sample.mjs";
import { encodePack } from "../../../practice/resources.mjs";
import { readMeta } from "@zhiya/data-packs";
import { compile, enqueueReflection } from "./modules/profiles.ts";

async function mock(
  t: TestContext,
  requests: string[] = [],
  messages: string[] = [],
  tools: string[] = [],
  reflection?: string,
) {
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    if (req.url?.endsWith("/embeddings")) {
      assert.equal(typeof input.input, "string");
      if (input.model === "bad") {
        res.writeHead(402);
        res.end();
        return;
      }
      res.end(
        JSON.stringify({
          data: [{ embedding: Array(768).fill(1) }],
          usage: { total_tokens: 8 },
        }),
      );
      return;
    }
    const content = JSON.stringify(input.messages);
    messages.push(content);
    for (const tool of input.tools ?? []) tools.push(tool.function.name);
    requests.push(
      input.messages
        .filter((m: { role: string }) => m.role === "system")
        .map((m: { content: string }) => m.content)
        .join("\n"),
    );
    if (input.model === "text-only" && content.includes("image_url")) {
      res.writeHead(400);
      res.end();
      return;
    }
    if (input.model === "bad") {
      res.writeHead(503);
      res.end();
      return;
    }
    const reply = content.includes("30秒学情周报")
      ? (reflection ?? "{}")
      : content.includes("仅客观转写")
        ? "个位的数字写在十位下面。"
        : content.includes("请看看竖式")
          ? "检查个位对齐了吗？"
          : content.includes("根据小学教材范围出题")
            ? JSON.stringify({
                items: [2, 3, 4].map((n) => ({
                  unit: "cnm_p039",
                  type: "填空",
                  stem: "有" + n + "组卡片，每组有5张，一共多少张？",
                  answer: String(n * 5),
                  explanation: "用每组张数乘组数来计算。",
                })),
              })
            : content.includes("逐题独立求解")
              ? JSON.stringify({
                  items: [2, 3, 4].map((n) => ({
                    valid: true,
                    result: String(n * 5),
                  })),
                })
              : content.includes("生字词")
                ? '["春天","月亮","天空"]'
                : content.includes("box")
                  ? '[{"number":"1","stem":"3×4＝□","value":"11","answer":"12","clear":true,"box":[10,20,60,20]}]'
                  : content.includes("confidence")
                    ? (reflection ??
                      '{"label":"注意按顺序检查计算步骤","confidence":0.8,"dimension":"error_pattern"}')
                    : content.includes("追问测试")
                      ? "从右往左看看。"
                      : content.includes("辅导") || content.includes("伴学老师")
                        ? "先找出题目里的条件。"
                        : "OK";
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    function send(delta: object, finish_reason: string | null = null) {
      res.write(
        "data: " +
          JSON.stringify({
            id: "test",
            object: "chat.completion.chunk",
            model: input.model,
            created: 1234,
            choices: [{ index: 0, delta, finish_reason }],
          }) +
          "\n\n",
      );
    }
    send({ role: "assistant", content: reply });
    if (reply.startsWith("从右")) send({ content: "接着试试" });
    const end = () => {
      send({}, "stop");
      res.end("data: [DONE]\n\n");
    };
    if (reply.startsWith("先找出")) {
      const timer = setTimeout(end, 5000);
      res.on("close", () => clearTimeout(timer));
    } else end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base =
    "http://127.0.0.1:" + (server.address() as { port: number }).port + "/v1";
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return base;
}
function setup(t: TestContext, base?: string, verifier?: string) {
  const root = mkdtempSync(join(tmpdir(), "step3-"));
  const file = join(root, "family.db");
  const original = process.env.MASTER_SECRET;
  process.env.MASTER_SECRET = "unit-test-secret";
  const start = () =>
    createApp(
      file,
      base
        ? {
            OPENAI_API_KEY: "mock",
            OPENAI_BASE_URL: base,
            OPENAI_MODEL: "mock",
            OPENAI_VERIFIER_MODEL: verifier,
          }
        : null,
      null,
      testAccounts,
    );
  let instance = start();
  const db = new DatabaseSync(file);
  t.after(() => {
    instance.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
    if (original) process.env.MASTER_SECRET = original;
    else delete process.env.MASTER_SECRET;
  });
  let cookie = "";
  async function req(
    path: string,
    data?: unknown,
    method = data ? "POST" : "GET",
  ): Promise<Response> {
    if (!cookie && path !== "login") await req("login", testParent);
    const r = await instance.app.request("http://localhost/api/" + path, {
      method,
      headers: { cookie, "X-Zhiya": "1", "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    cookie = r.headers.get("set-cookie")?.split(";")[0] || cookie;
    return r;
  }
  const child = String(db.prepare("SELECT id FROM children").get()?.id);
  return {
    req,
    db,
    child,
    root,
    tick: () => instance.worker.tick(),
    restart: () => {
      instance.close();
      instance = start();
      cookie = "";
    },
  };
}
test("阶段门禁：全角和等价数、低年级方程", () => {
  assert.ok(guard("填写６２", "62", 1, 1).blocked);
  assert.ok(guard("结果 0.5", "1/2", 5, 2).blocked);
  assert.ok(guard("设x为未知数", "8", 4, 2).blocked);
  assert.ok(!guard("先看看个位。", "62", 2, 1).blocked);
});
test("Pi Agent SSE 打断写入可见片段、释放并追问、断点重入", async (t) => {
  const requests: string[] = [];
  const toolNames: string[] = [];
  const { req, db, child } = setup(t, await mock(t, requests, [], toolNames));
  await req(
    "children/" + child + "/profile",
    { parent_notes: "喜欢画图再思考" },
    "PATCH",
  );
  await req("plan", {
    child,
    key: randomUUID(),
    items: [{ unit: "cnm_p039", kind: "sync", count: 3, mode: "bank" }],
  });
  const task = String(db.prepare("SELECT id FROM tasks").get()?.id);
  await req("switch", { child });
  const { sid } = await (
    await req("tutor/sessions", { task, index: 0 })
  ).json();
  const path = "tutor/sessions/" + sid + "/";
  const runId = randomUUID();
  const response = await req(path + "stream", { runId, prompt: "我需要帮助" });
  const reader = response.body!.getReader();
  const first = new TextDecoder().decode((await reader.read()).value);
  assert.match(first, /先找出/);
  const profile = db
    .prepare("SELECT compact_summary_md FROM student_profiles WHERE child_id=?")
    .get(child)!;
  const item = JSON.parse(
    String(db.prepare("SELECT items FROM tasks WHERE id=?").get(task)?.items),
  )[0];
  const card = JSON.parse(requests[0].slice(requests[0].indexOf('{"profile"')));
  assert.equal(card.profile, profile.compact_summary_md);
  assert.match(card.profile, /喜欢画图/);
  assert.equal(card.stem, item.stem);
  assert.equal(card.stage, 1);
  assert.match(card.method, /校内口诀：二三得六/);
  assert.match(card.method, /实物类比：给每辆小车/);
  assert.ok(toolNames.includes("trace_prerequisite_gap"));
  await req(path + "interrupt", { runId, rendered: "先找出" });
  assert.equal(
    db.prepare("SELECT content FROM tutor_messages WHERE interrupted=1").get()
      ?.content,
    "先找出",
  );
  const follow = await req(path + "stream", {
    runId: randomUUID(),
    prompt: "追问测试",
  });
  const streamed = await follow.text();
  assert.match(streamed, /从右往左[\s\S]*接着试试[\s\S]*event: done/);
  assert.match(requests[1], /先找出/);
  assert.equal(
    db
      .prepare(
        "SELECT block_reason FROM ai_telemetry_logs ORDER BY rowid DESC LIMIT 1",
      )
      .get()?.block_reason,
    null,
  );
  await req(path + "suspend", {});
  assert.equal(
    (await (await req("tutor/sessions", { task, index: 0 })).json()).sid,
    sid,
  );
  db.exec("UPDATE tutor_sessions SET updated_at='2000-01-01'");
  assert.notEqual(
    (await (await req("tutor/sessions", { task, index: 0 })).json()).sid,
    sid,
  );
});
test("异步双读、重复页复用、僵尸任务恢复", async (t) => {
  const { req, db, child, restart, tick } = setup(
    t,
    await mock(t),
    "independent",
  );
  const body = { child, kind: "photo", image: "data:image/png;base64,YQ==" };
  const { jobId } = await (await req("photo", body)).json();
  assert.ok(jobId);
  db.exec("UPDATE media_jobs SET status='processing'");
  restart();
  await tick();
  const job = await (await req("media-jobs/" + jobId)).json();
  assert.equal(job.status, "done");
  assert.equal(
    db.prepare("SELECT count(*) n FROM ai_telemetry_logs").get()?.n,
    2,
  );
  assert.equal((await (await req("photo", body)).json()).paperId, job.paperId);
  assert.equal(
    (await (await req("paper", { child, id: job.paperId })).json()).rows[0]
      .answer,
    "12",
  );
});
test("同模型仅识读一次，失败图片重传复用任务并恢复排队", async (t) => {
  const calls: string[] = [];
  const { req, db, child, tick } = setup(t, await mock(t, calls), "mock");
  const body = { child, kind: "photo", image: "data:image/png;base64,YQ==" };
  const { jobId } = await (await req("photo", body)).json();
  db.prepare(
    "UPDATE media_jobs SET status='failed',attempt_count=3,error_message='timeout' WHERE id=?",
  ).run(jobId);
  assert.equal((await (await req("photo", body)).json()).jobId, jobId);
  const job = db.prepare("SELECT * FROM media_jobs WHERE id=?").get(jobId)!;
  assert.equal(job.status, "queued");
  assert.equal(job.attempt_count, 0);
  assert.equal(job.error_message, null);
  await tick();
  assert.equal(
    (await (await req("media-jobs/" + jobId)).json()).status,
    "done",
  );
  assert.equal(calls.length, 1);
});
test("家庭画像证据、校准和连续三次成功后归档", async (t) => {
  const { req, db, child, tick } = setup(t);
  const path = "children/" + child + "/profile";
  async function add(correct: boolean) {
    enqueueReflection(db, child, {
      topic: "x",
      ref: randomUUID(),
      label: correct ? "通过" : "留意进位",
      correct,
    });
    await tick();
  }
  await add(false);
  const info = await (await req(path)).json();
  const eid = info.evidences[0].id;
  assert.ok(info.compact_summary_md.includes("留意进位"));
  await req(path + "/evidences/" + eid, { status: "confirmed" }, "PATCH");
  assert.equal(
    (await (await req(path)).json()).evidences[0].status,
    "confirmed",
  );
  for (let i = 0; i < 3; i++) await add(true);
  assert.equal(
    db
      .prepare("SELECT parent_status FROM student_profile_evidences WHERE id=?")
      .get(eid)?.parent_status,
    "archived",
  );
  assert.ok(
    !(await (await req(path)).json()).compact_summary_md.includes("留意进位"),
  );
});
test("FTS5 和 int8 向量的 RRF 排名与孩子、年级隔离", async (t) => {
  const { db, child } = setup(t);
  assert.equal(
    rrf([
      [1, 2],
      [2, 3],
    ])[0][0],
    2,
  );
  await addChunk(
    db,
    false,
    child,
    "personal_memory",
    "进位加法",
    "进位加法摆小棒",
  );
  const other = randomUUID();
  db.prepare("INSERT INTO children(id,grade) VALUES(?,?)").run(other, 2);
  await addChunk(
    db,
    false,
    other,
    "personal_memory",
    "进位加法",
    "进位加法私有内容",
  );
  const result = await search({ db, native: false }, 2, "进位加法", child);
  assert.equal(result.length, 1);
  assert.equal(
    (await search({ db, native: false }, 1, "进位加法", child)).length,
    0,
  );
  assert.ok(
    (await search(seed, 2, "进位加法")).some(
      (r) => r.track === "pedagogy_playbook",
    ),
  );
  for (let i = 0; i < 22; i++)
    await addChunk(
      db,
      false,
      child,
      "personal_memory",
      "记录" + i,
      "进位加法" + i,
    );
  const local = { db, native: false };
  const recent = await search(local, 2, "", child);
  assert.equal(recent.length, 20);
  assert.equal(recent[0].title, "记录21");
  assert.equal((await search(local, 2, "进位加法", child)).length, 10);
  assert.equal((await search(local, 2, "进位加法", child, 5)).length, 5);
  assert.throws(() => seed.db.exec("DELETE FROM kb_chunks"));
});
test("路由密钥加密、故障切换、日额度熔断、快照解密校验", async (t) => {
  const base_url = await mock(t);
  const { req, db, child, root } = setup(t);
  const config = {
    provider_type: "custom",
    base_url,
    model_id: "bad",
    api_key: "private-token",
    fallback_model: "mock",
  };
  const saved = await req("admin/ai-routes/variant_gen", config, "PUT");
  assert.equal(saved.status, 200);
  assert.ok(!(await saved.text()).includes(config.api_key));
  assert.ok(
    !JSON.stringify(
      db.prepare("SELECT * FROM ai_route_configs").all(),
    ).includes(config.api_key),
  );
  assert.equal(
    (await req("admin/ai-routes/test", { taskKey: "variant_gen" })).status,
    200,
  );
  await req("admin/telemetry", { calls: 2, tokens: 0 }, "PUT");
  assert.equal(
    (await req("admin/ai-routes/test", { taskKey: "variant_gen" })).status,
    422,
  );
  await req("uploads", {
    childId: child,
    kind: "crop",
    image: "data:image/png;base64,YQ==",
  });
  const snapshot = await req("admin/backup/snapshot", {});
  const encrypted = Buffer.from(await snapshot.arrayBuffer());
  const hash = (data: Buffer) =>
    createHash("sha256").update(data).digest("hex");
  assert.equal(hash(encrypted), snapshot.headers.get("X-SHA256"));
  const archive = JSON.parse(
    gunzipSync(
      unseal(process.env.MASTER_SECRET!, encrypted, "zhiya-snapshot-v1"),
    ).toString(),
  );
  assert.equal(archive.files.length, 2);
  for (const f of archive.files)
    assert.equal(hash(Buffer.from(f.data, "base64")), f.sha256);
  const copy = join(root, "verify.db");
  writeFileSync(copy, Buffer.from(archive.files[0].data, "base64"));
  const check = new DatabaseSync(copy, { readOnly: true });
  assert.equal(
    check.prepare("PRAGMA integrity_check").get()?.integrity_check,
    "ok",
  );
  check.close();
});
test("第三次受阻才示范，反复请求只派发一份新巩固题", async (t) => {
  const { req, child, db } = setup(t);
  await req("plan", {
    child,
    key: randomUUID(),
    items: [
      { unit: "cnm_p039", kind: "interactive_drill", count: 3, mode: "bank" },
    ],
  });
  const task = String(db.prepare("SELECT id FROM tasks").get()?.id);
  await req("switch", { child });
  const { sid } = await (
    await req("tutor/sessions", { task, index: 0 })
  ).json();
  for (let i = 1; i <= 4; i++) {
    const r = await req("tutor/sessions/" + sid + "/stream", {
      runId: randomUUID(),
      prompt: "还不懂",
      stuck: true,
    });
    assert.match(await r.text(), /event: done/);
    assert.equal(
      db.prepare("SELECT count(*) n FROM tasks WHERE kind='transfer'").get()?.n,
      i >= 3 ? 1 : 0,
    );
  }
});
test("向量扩展恢复时为降级期间的内容补建索引", async (t) => {
  const { db, child, restart, req } = setup(t);
  await addChunk(
    db,
    false,
    child,
    "personal_memory",
    "乘法口诀",
    "乘法口诀练习",
  );
  restart();
  const response = await req("children/" + child + "/kb/search", {
    track: "B",
    query: "口诀乘法",
  });
  assert.equal((await response.json()).items[0].title, "乘法口诀");
});

test("更新路由后立即使用新密钥，缺少主密钥时明确报错", (t) => {
  const { db } = setup(t);
  const router = createRouter(db);
  const key = "vision_grade";
  const config = routeSchema.parse({
    provider_type: "custom",
    model_id: "mock",
    base_url: "https://example.invalid/v1",
    api_key: "first",
  });
  router.save(key, config);
  assert.equal(router.connect(key).options.apiKey, "first");
  assert.equal(router.connect(key).options.apiKey, "first");
  router.save(key, { ...config, api_key: "second" });
  assert.equal(router.connect(key).options.apiKey, "second");
  delete process.env.MASTER_SECRET;
  assert.throws(() => createRouter(db).connect(key), /MASTER_SECRET/);
});

test("加密视觉路由支持独立复核，同名或留空时仅识读一次", async (t) => {
  const base_url = await mock(t);
  const { req, child, db, tick } = setup(t);
  const path = "admin/ai-routes/vision_grade";
  for (const [i, verifier_model] of ["reviewer", "mock", ""].entries()) {
    const saved = await req(
      path,
      {
        provider_type: "custom",
        base_url,
        model_id: "mock",
        api_key: i === 0 ? "secret" : undefined,
        verifier_model,
      },
      "PUT",
    );
    assert.equal(saved.status, 200);
    const config = await (await req(path)).json();
    assert.ok(config.encrypted);
    assert.equal(config.verifier_model, verifier_model);
    const image =
      "data:image/png;base64," + Buffer.from("sheet" + i).toString("base64");
    const { jobId } = await (
      await req("photo", { child, kind: "photo", image })
    ).json();
    await tick();
    assert.equal(
      (await (await req("media-jobs/" + jobId)).json()).status,
      "done",
    );
  }
  const logs = db
    .prepare(
      "SELECT model_id FROM ai_telemetry_logs WHERE task_key='vision_grade' ORDER BY rowid",
    )
    .all();
  assert.deepEqual(
    logs.map((r) => r.model_id),
    ["mock", "reviewer", "mock", "mock"],
  );
});

test("校本分段、加密向量路由重索引、失败回滚和无密钥词法检索", async (t) => {
  const { child, req, db } = setup(t);
  const notes = "children/" + child + "/kb/";
  const r = await req(notes + "notes", {
    title: "笔算",
    subject: "数学",
    content: "个位相加要进位\n十位相加别漏进位",
  });
  assert.equal((await r.json()).count, 2);
  const base_url = await mock(t);
  const path = "admin/ai-routes/embedding";
  const data = {
    base_url,
    provider_type: "custom",
    api_key: "fake-secret",
    model_id: "gemini-embedding-2",
  };
  const result = await req(path, data, "PUT");
  assert.equal(result.status, 200);
  assert.ok(!(await result.text()).includes(data.api_key));
  assert.equal(
    (await req("admin/ai-routes/test", { taskKey: "embedding" })).status,
    200,
  );
  const rebuild = await req("admin/kb/reindex", {});
  assert.deepEqual(await rebuild.json(), {
    count: 2,
    model: data.model_id,
    dims: 768,
  });
  const hit = await req(notes + "search", { track: "B", query: "十进制" });
  assert.equal((await hit.json()).items.length, 2);
  assert.equal(
    (await search({ db, native: false }, 2, "十进制", child)).length,
    0,
  );
  assert.equal(
    (await search({ db, native: false }, 2, "个位相加", child)).length,
    1,
  );
  await req(path, { ...data, model_id: "bad" }, "PUT");
  assert.equal((await req("admin/kb/reindex", {})).status, 422);
  assert.equal(
    db.prepare("SELECT value FROM kb_meta WHERE key='embedding_model'").get()
      ?.value,
    data.model_id,
  );
  assert.equal(
    db
      .prepare(
        "SELECT block_reason FROM ai_telemetry_logs ORDER BY rowid DESC LIMIT 1",
      )
      .get()?.block_reason,
    "embedding_http_402",
  );
  const offline = await req(notes + "notes", {
    title: "停机期间",
    subject: "数学",
    content: "小棒捆成十",
  });
  assert.equal(offline.status, 200);
  assert.equal(
    (
      await (
        await req(notes + "search", { track: "B", query: "小棒捆" })
      ).json()
    ).items.length,
    1,
  );
  assert.equal(db.prepare("SELECT count(*) n FROM kb_embeddings").get()?.n, 2);
});
test("按科编译画像与订正顿悟沉淀", async (t) => {
  const { child, db, req, tick } = setup(t);
  for (const [topic, label] of [
    ["cn.word_to_pinyin", "声调"],
    ["cnm_p039", "口诀"],
  ]) {
    enqueueReflection(db, child, {
      topic,
      label,
      correct: false,
      ref: randomUUID(),
    });
    await tick();
  }
  assert.deepEqual(compile(db, child, "数学").errors, ["口诀"]);
  assert.deepEqual(compile(db, child, "语文").errors, ["声调"]);
  await req("plan", {
    child,
    key: randomUUID(),
    items: [
      { unit: "cnm_p039", kind: "interactive_drill", count: 3, mode: "bank" },
    ],
  });
  const [task] = (await (await req("state", {})).json()).tasks;
  const item = task.items[0];
  await req("switch", { child });
  const ref = { task: task.id, index: 0 };
  await req("answer", {
    ...ref,
    value: item.options.find((o: string) => o !== item.answer),
  });
  await tick();
  const { sid } = await (await req("tutor/sessions", ref)).json();
  db.prepare(
    "INSERT INTO tutor_messages(id,session_id,role,content) VALUES(?,?,'assistant',?)",
  ).run(randomUUID(), sid, "画点阵看每排数量");
  assert.equal(
    (await req("correct", { ...ref, value: item.answer })).status,
    200,
  );
  await tick();
  assert.match(
    String(
      db
        .prepare(
          "SELECT content FROM kb_chunks WHERE title='订正顿悟' AND child_id=?",
        )
        .get(child)?.content,
    ),
    /画点阵/,
  );
});
test("兴趣和微错因仅注入变式生成，独立求解不带画像", async (t) => {
  const messages: string[] = [];
  const { req, child, db } = setup(t, await mock(t, [], messages));
  db.prepare("UPDATE children SET interests=? WHERE id=?").run(
    "太空探索",
    child,
  );
  db.prepare(
    "INSERT INTO student_profile_evidences(id,child_id,dimension,trait_key,trait_label) VALUES(?,?,'error_pattern','cnm_p039','口诀串行')",
  ).run(randomUUID(), child);
  const result = await req("plan", {
    child,
    key: randomUUID(),
    items: [{ unit: "cnm_p039", kind: "sync", count: 3, mode: "ai" }],
  });
  assert.equal(result.status, 200);
  assert.match(messages[0], /太空探索/);
  assert.match(messages[0], /口诀串行/);
  assert.match(messages[1], /逐题独立求解/);
  assert.doesNotMatch(messages[1], /太空探索|口诀串行/);
});
test("从乘法口诀回溯相同加数连加的教研讲法", async (t) => {
  const { root } = setup(t);
  const { buildSeed, seedAt, poems } = await import("@zhiya/data-packs");
  const file = join(root, "mini.db");
  const source = join(root, "sample.json");
  writeFileSync(source, encodePack("sample", sampleBank()));
  await buildSeed(file, { source, config: null });
  const library = seedAt(file);
  try {
    const rows = library.db
      .prepare("SELECT title,lines_json FROM poems ORDER BY id")
      .all();
    assert.equal(rows.length, 20);
    assert.deepEqual(
      rows.map((row) => [row.title, JSON.parse(String(row.lines_json))]),
      poems.map((p) => [p.title, p.lines]),
    );
    assert.equal(
      library.db
        .prepare("SELECT 1 FROM knowledge_nodes WHERE id='cnm_p038'")
        .get(),
      undefined,
    );
    assert.ok(
      library.db
        .prepare(
          "SELECT 1 FROM playbook_nodes WHERE node_id='cnm_p017' AND playbook_id='play:math-9'",
        )
        .get(),
    );
    const steps = tracePrerequisiteGap(library.db, "cnm_p039", 2);
    assert.ok(
      steps.some(
        (r) =>
          r.id === "cnm_p038" &&
          !!r.title &&
          String(r.content).includes("相同"),
      ),
    );
  } finally {
    library.db.close();
  }
});

test("多密钥路由去重加密、留空保留与重启解密", async (t) => {
  const { req, db, root } = setup(t);
  const { savedEmbedding, embeddingKeys } = await import("@zhiya/data-packs");
  const path = "admin/ai-routes/embedding";
  const config = {
    base_url: "https://test.invalid",
    model_id: "gemini-embedding-2",
    provider_type: "custom",
  };
  const response = await req(
    path,
    { ...config, api_key: "abc_test1,abc_test2,abc_test1" },
    "PUT",
  );
  assert.equal((await response.json()).key_count, 2);
  assert.equal((await (await req(path, config, "PUT")).json()).key_count, 2);
  assert.ok(!(await (await req(path)).text()).includes("abc_test"));
  assert.ok(
    !JSON.stringify(
      db.prepare("select * from ai_route_configs").all(),
    ).includes("abc_test"),
  );
  assert.deepEqual(
    embeddingKeys(savedEmbedding(join(root, "family.db"))!.apiKey),
    ["abc_test1", "abc_test2"],
  );
});

test("一年级课次 cnm_p010 通过剧本第二个映射注入真实提示词", async (t) => {
  const requests: string[] = [];
  const { req, db, child } = setup(t, await mock(t, requests));
  db.prepare("UPDATE children SET grade=1,term='上' WHERE id=?").run(child);
  const plan = await req("plan", {
    child,
    key: randomUUID(),
    items: [{ unit: "cnm_p010", kind: "sync", count: 3, mode: "bank" }],
  });
  assert.equal(plan.status, 200);
  const task = String(db.prepare("SELECT id FROM tasks").get()?.id);
  await req("switch", { child });
  const { sid } = await (
    await req("tutor/sessions", { task, index: 0 })
  ).json();
  const stream = await req("tutor/sessions/" + sid + "/stream", {
    runId: randomUUID(),
    prompt: "追问测试",
  });
  assert.match(await stream.text(), /event: done/);
  assert.match(requests[0], /校内口诀：两部分合起来求总数/);
  assert.match(requests[0], /实物类比：把红蓝两盘积木/);
});
test("代码块画像提炼有效讲法，异常 JSON 标记并回退", async (t) => {
  for (const valid of [true, false]) {
    const text = valid
      ? '说明\n```json\n{"insight":"用小棒补十","label":"主动拆数","confidence":0.9,"dimension":"milestone"}\n```'
      : "```json\n{bad}\n```";
    const { req, db, child, tick } = setup(t, await mock(t, [], [], [], text));
    enqueueReflection(db, child, {
      topic: "cnm_unknown",
      correct: true,
      label: "订正完成",
      ref: randomUUID(),
      coaching: "摆好小棒",
    });
    await tick();
    const info = await (await req("children/" + child + "/profile")).json();
    assert.equal(info.evidences[0].label, valid ? "主动拆数" : "订正完成");
    const memory = db
      .prepare("SELECT content,subject FROM kb_chunks WHERE child_id=?")
      .get(child);
    assert.equal(memory?.content, valid ? "用小棒补十" : "摆好小棒");
    assert.equal(memory?.subject, "数学");
    assert.equal(
      db
        .prepare(
          "SELECT block_reason FROM ai_telemetry_logs WHERE task_key='profile_reflect'",
        )
        .get()?.block_reason,
      valid ? null : "invalid_evidence",
    );
  }
});
test("题包之外的主题按学科过滤", async (t) => {
  const { child, db, tick } = setup(t);
  for (const topic of [
    "zh9x",
    "chinese.test",
    "sample.zh.test",
    "cnm_unknown",
  ]) {
    enqueueReflection(db, child, {
      topic,
      ref: randomUUID(),
      correct: false,
      label: topic,
    });
    await tick();
  }
  assert.deepEqual(compile(db, child, "数学").errors, ["cnm_unknown"]);
  assert.equal(compile(db, child, "语文").errors.length, 3);
});
test("读取与保存额度都返回种子库和家庭库索引", async (t) => {
  const { req, db } = setup(t);
  for (const r of [
    await req("admin/telemetry"),
    await req("admin/telemetry", { calls: 10, tokens: 0 }, "PUT"),
  ]) {
    const data = await r.json();
    assert.deepEqual(data.seedIndex, readMeta(seed.db));
    assert.equal(data.index.embedding_model, readMeta(db).embedding_model);
  }
});

test("家长仅能删除当前孩子的校本段落，清理正文、全文和向量索引", async (t) => {
  const { req, child, db, root } = setup(t);
  const path = "children/" + child + "/kb/notes";
  const result = await (
    await req(path, {
      title: "数学课",
      subject: "数学",
      content: "进位练习本\n课后观察",
    })
  ).json();
  assert.equal(result.count, 2);
  const { items } = await (
    await req("children/" + child + "/kb/search", { track: "B", query: "" })
  ).json();
  const id = items.find(
    (r: { content: string }) => r.content === "进位练习本",
  ).id;
  const remainingId = items.find(
    (r: { content: string }) => r.content === "课后观察",
  ).id;
  const lookup = () =>
    db.prepare("SELECT rowid AS idx FROM kb_chunks WHERE id=?").get(id);
  const idx = lookup()!.idx;
  const remove = () => req(path + "/" + id, undefined, "DELETE");
  const other = randomUUID();
  db.prepare("INSERT INTO children(id,grade) VALUES(?,?)").run(other, 2);
  assert.equal(
    (await req("children/" + other + "/kb/notes/" + id, undefined, "DELETE"))
      .status,
    404,
  );
  const personal = await addChunk(
    db,
    false,
    child,
    "personal_memory",
    "顿悟",
    "数位对齐",
  );
  assert.equal(
    (await req(path + "/" + personal, undefined, "DELETE")).status,
    404,
  );
  db.exec(
    "CREATE TRIGGER fail_delete BEFORE DELETE ON kb_embeddings BEGIN SELECT RAISE(ABORT,'rollback'); END",
  );
  assert.equal((await remove()).status, 422);
  db.exec("DROP TRIGGER fail_delete");
  const match = () =>
    db
      .prepare("SELECT rowid FROM kb_fts WHERE kb_fts MATCH '进位练习本'")
      .get();
  assert.ok(lookup());
  assert.ok(match());
  assert.equal((await remove()).status, 200);
  assert.equal(lookup(), undefined);
  assert.equal(match(), undefined);
  assert.equal(
    db.prepare("SELECT 1 FROM kb_embeddings WHERE id=?").get(idx),
    undefined,
  );
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='kb_vec'").get()) {
    const { initIndex } = await import("@zhiya/data-packs");
    const reader = new DatabaseSync(join(root, "family.db"), {
      allowExtension: true,
    });
    try {
      assert.ok(initIndex(reader, true).native);
      assert.equal(
        reader.prepare("SELECT 1 FROM kb_vec WHERE rowid=?").get(idx),
        undefined,
      );
    } finally {
      reader.close();
    }
  }
  assert.equal((await remove()).status, 404);
  await req("switch", { child });
  assert.equal(
    (await req(path + "/" + remainingId, undefined, "DELETE")).status,
    403,
  );
  assert.equal(db.prepare("SELECT count(*) n FROM kb_chunks").get()?.n, 2);
});
test("云端过滤弱向量匹配且保留全文命中", async (t) => {
  const { db, child } = setup(t);
  const id = await addChunk(
    db,
    false,
    child,
    "school_private",
    "校本",
    "课堂笔记",
  );
  const vector = new Int8Array(768);
  vector[0] = 1;
  const stored = new Int8Array(768);
  stored[0] = 1;
  stored[1] = 4;
  db.prepare("UPDATE kb_embeddings SET embedding=?").run(Buffer.from(stored));
  const model = "gemini-embedding-2";
  db.prepare("UPDATE kb_meta SET value=? WHERE key='embedding_model'").run(
    model,
  );
  const ctx = {
    db,
    native: false,
    provider: { embedText: async () => ({ model, vector }) },
  };
  assert.equal((await search(ctx, 2, "无关内容", child)).length, 0);
  assert.equal((await search(ctx, 2, "课堂笔记", child))[0].id, id);
  stored[1] = 2;
  db.prepare("UPDATE kb_embeddings SET embedding=?").run(Buffer.from(stored));
  assert.equal((await search(ctx, 2, "语义相关", child))[0].id, id);
});

for (const fallback of [false, true]) {
  test(
    fallback ? "草稿转写后由纯文本模型辅导" : "多模态辅导直接读取草稿",
    async (t) => {
      const requests: string[] = [],
        messages: string[] = [];
      const base_url = await mock(t, requests, messages);
      const { req, child, db } = setup(t, base_url);
      if (fallback)
        await req(
          "admin/ai-routes/socratic_tutor",
          {
            provider_type: "custom",
            base_url,
            model_id: "text-only",
            api_key: "test",
          },
          "PUT",
        );
      await req("plan", {
        child,
        key: randomUUID(),
        items: [{ unit: "cnm_p039", kind: "sync", count: 3, mode: "bank" }],
      });
      const task = String(db.prepare("SELECT id FROM tasks").get()?.id);
      await req("switch", { child });
      const { sid } = await (
        await req("tutor/sessions", { task, index: 0 })
      ).json();
      const scratchImage =
        "data:image/jpeg;base64," +
        Buffer.from("test-scratch").toString("base64");
      const res = await req("tutor/sessions/" + sid + "/stream", {
        runId: randomUUID(),
        prompt: "请看看竖式",
        scratchImage,
      });
      const stream = await res.text();
      assert.match(stream, /个位对齐/);
      assert.match(requests[0], /进退位/);
      assert.ok(messages[0].includes(scratchImage));
      if (fallback) {
        assert.match(messages[1], /仅客观转写/);
        assert.match(messages[2], /个位的数字写在十位下面/);
        assert.ok(!messages[2].includes("image_url"));
      }
      const saved = JSON.stringify(
        db.prepare("SELECT * FROM tutor_messages").all(),
      );
      assert.match(saved, /附竖式草稿/);
      assert.ok(!saved.includes(scratchImage.split(",")[1]));
    },
  );
}
test(
  "打断草稿转写会断开视觉请求并跳过备用模型",
  { timeout: 8000 },
  async (t) => {
    const { req, db, child } = setup(t);
    let calls = 0;
    const vision = createServer((request) => {
      calls++;
      request.resume();
    });
    vision.listen(0, "127.0.0.1");
    await once(vision, "listening");
    t.after(() => {
      vision.closeAllConnections();
      vision.close();
    });
    const port = (vision.address() as { port: number }).port;
    const base_url = await mock(t);
    for (const [key, config] of [
      ["socratic_tutor", { base_url, model_id: "text-only" }],
      [
        "vision_grade",
        {
          base_url: "http://127.0.0.1:" + port + "/v1",
          model_id: "vision",
          fallback_model: "backup",
        },
      ],
    ] as const) {
      const saved = await req(
        "admin/ai-routes/" + key,
        {
          provider_type: "custom",
          api_key: "test",
          ...config,
        },
        "PUT",
      );
      assert.ok(saved.ok);
    }
    await req("plan", {
      child,
      key: randomUUID(),
      items: [{ unit: "cnm_p039", kind: "sync", count: 3, mode: "bank" }],
    });
    const task = String(db.prepare("SELECT id FROM tasks").get()?.id);
    await req("switch", { child });
    const { sid } = await (
      await req("tutor/sessions", { task, index: 0 })
    ).json();
    const path = "tutor/sessions/" + sid + "/";
    const runId = randomUUID();
    const started = once(vision, "request");
    const stream = await req(path + "stream", {
      runId,
      prompt: "请看看竖式",
      scratchImage:
        "data:image/jpeg;base64," +
        Buffer.from("test-scratch").toString("base64"),
    });
    const [, response] = await started;
    const closed = once(response, "close");
    assert.ok((await req(path + "interrupt", { runId, rendered: "" })).ok);
    await Promise.all([stream.text(), closed]);
    assert.equal(calls, 1);
    assert.equal(
      db
        .prepare(
          "SELECT block_reason FROM ai_telemetry_logs WHERE task_key='vision_grade'",
        )
        .get()?.block_reason,
      "interrupted",
    );
  },
);
test("ASR 加密配置、静音探测、孩子上传中文语音与额度", async (t) => {
  const uploads: FormData[] = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.url, "/v1/audio/transcriptions");
    assert.equal(req.headers.authorization, "Bearer private-asr");
    const parts: Buffer[] = [];
    for await (const chunk of req) parts.push(chunk);
    const form = await new Response(Buffer.concat(parts), {
      headers: { "content-type": req.headers["content-type"]! },
    }).formData();
    uploads.push(form);
    res.end(
      JSON.stringify({
        text: "  我该从哪里算起？ ",
        usage: { total_tokens: 9 },
      }),
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { req, child, db } = setup(t);
  const config = {
    base_url:
      "http://127.0.0.1:" + (server.address() as { port: number }).port + "/v1",
    model_id: "mock-asr",
    provider_type: "custom",
    api_key: "private-asr",
  };
  const saved = await req("admin/ai-routes/asr", config, "PUT");
  assert.equal(saved.status, 200);
  assert.ok(!(await saved.text()).includes(config.api_key));
  assert.ok(
    !String(
      db.prepare("SELECT encrypted_api_key FROM ai_route_configs").get()
        ?.encrypted_api_key,
    ).includes(config.api_key),
  );
  assert.equal(
    (await req("admin/ai-routes/test", { taskKey: "asr" })).status,
    200,
  );
  const wav = Buffer.from(await (uploads[0].get("file") as File).arrayBuffer());
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.readUInt32LE(24), 16000);
  await req("admin/telemetry", { calls: 2, tokens: 0 }, "PUT");
  await req("switch", { child });
  assert.equal((await (await req("state", {})).json()).features.asr, true);
  const audio = {
    audio: "data:audio/webm;codecs=opus;base64,YQ==",
    hint: "咏鹅",
  };
  assert.equal(
    (await (await req("asr", audio)).json()).text,
    "我该从哪里算起？",
  );
  assert.equal(uploads[1].get("model"), config.model_id);
  assert.equal(uploads[1].get("language"), "zh");
  assert.equal(uploads[1].get("prompt"), audio.hint);
  assert.equal((await req("asr", audio)).status, 422);
  assert.equal(
    db
      .prepare(
        "SELECT sum(input_tokens) n FROM ai_telemetry_logs WHERE task_key='asr'",
      )
      .get()?.n,
    18,
  );
});

test("硅基流动识别只发音频和模型，通用端点 400 后精简字段重试一次", async (t) => {
  const { db } = setup(t);
  const forms: FormData[] = [];
  const urls: string[] = [];
  const statuses = [200, 400, 200, 400, 400, 400];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    const snapshot = new FormData();
    form.forEach((value, key) => snapshot.append(key, value));
    forms.push(snapshot);
    urls.push(url);
    return Response.json({ text: "个位进一" }, { status: statuses.shift() });
  });
  const config = {
    ASR_API_KEY: "mock",
    ASR_BASE_URL: "https://api.siliconflow.cn/v1/",
    ASR_MODEL: "FunAudioLLM/SenseVoiceSmall",
  };
  const audio = new Uint8Array([3, 4]);
  const silicon = createRouter(db, config);
  assert.equal(
    await silicon.transcribeAudio(audio, "audio/wav", "数学"),
    "个位进一",
  );
  assert.equal(urls[0], "https://api.siliconflow.cn/v1/audio/transcriptions");
  assert.deepEqual([...forms[0].keys()], ["file", "model"]);
  const groq = createRouter(db, {
    ...config,
    ASR_BASE_URL: "https://api.groq.com/openai/v1",
    ASR_MODEL: "whisper-large-v3-turbo",
  });
  assert.equal(
    await groq.transcribeAudio(audio, "audio/wav", "古诗"),
    "个位进一",
  );
  assert.equal(forms[1].get("language"), "zh");
  assert.equal(forms[1].get("prompt"), "古诗");
  assert.deepEqual([...forms[2].keys()], ["file", "model"]);
  assert.deepEqual(
    new Uint8Array(await (forms[2].get("file") as File).arrayBuffer()),
    audio,
  );
  assert.equal(forms[2].get("model"), "whisper-large-v3-turbo");
  await assert.rejects(groq.transcribeAudio(audio, "audio/wav"));
  assert.equal(forms.length, 5);
  db.prepare("INSERT OR REPLACE INTO setting VALUES('ai_limits',?)").run(
    JSON.stringify({ calls: 6, tokens: 0 }),
  );
  await assert.rejects(groq.transcribeAudio(audio, "audio/wav"), /额度/);
  assert.equal(forms.length, 6);
  assert.equal(
    db
      .prepare("SELECT count(*) n FROM ai_telemetry_logs WHERE task_key='asr'")
      .get()?.n,
    6,
  );
});

test("扫码识读以原卷为准，发布原子更新错题、复习卡和卷状态", async (t) => {
  const messages: string[] = [];
  const { req, db, child, tick } = setup(t, await mock(t, [], messages));
  const taskId = randomUUID(),
    other = randomUUID();
  db.prepare(
    "INSERT INTO children(id,name,grade,term,minutes,interests) VALUES(?,'另一位',2,'上',15,'')",
  ).run(other);
  const stem = "6＋5＝□";
  db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
    taskId,
    child,
    "2026-06-01",
    "print",
    "纸笔练习",
    JSON.stringify([
      { stem, unit: "cnm_p039", answer: "11", explanation: "秘密讲解" },
      { stem: "3×4＝□", unit: "cnm_p039", answer: "12" },
      { stem: "3×5＝□", unit: "cnm_p039", answer: "15" },
    ]),
    "[]",
    Date.now(),
  );
  db.prepare(
    "INSERT INTO mistakes(id,child_id,subject,item_kind,node_id,stem_text,correct_answer) VALUES('old',?,'数学','question','cnm_p039',?,'11')",
  ).run(child, stem);
  const { paperCode } = await (
    await req("generated-papers", { taskId, layoutMode: "large" })
  ).json();
  const data = {
    child,
    kind: "photo",
    image: "data:image/png;base64,YQ==",
    paperCode,
  };
  assert.equal((await req("photo", { ...data, child: other })).status, 422);
  const { jobId } = await (await req("photo", data)).json();
  await tick();
  assert.ok(messages[0].includes(stem));
  assert.ok(!messages[0].includes("秘密讲解"));
  const { paperId: id } = await (await req("media-jobs/" + jobId)).json();
  const page = await (await req("paper", { id, child })).json();
  assert.equal(page.paperCode, paperCode);
  const row = page.rows[0];
  assert.deepEqual(
    page.rows.map((r: { number: string }) => r.number),
    ["1", "2", "3"],
  );
  assert.equal(page.rows[1].value, "");
  assert.equal(page.rows[1].status, "pending");
  assert.equal(
    page.rows[1].reason,
    "已对齐原卷标准答案，未识读到作答，请核对或忽略",
  );
  assert.equal(row.stem, stem);
  assert.equal(row.answer, "11");
  assert.match(row.reason, /已对齐原卷标准答案/);
  const archive = {
    id,
    child,
    paperCode,
    version: 1,
    rows: [
      { ...row, answer: "99", status: "accept" },
      page.rows[1],
      page.rows[2],
    ],
    publish: true,
  };
  assert.equal((await req("archive", archive)).status, 200);
  assert.equal((await req("archive", archive)).status, 200);
  assert.equal(
    db.prepare("SELECT status FROM generated_papers").get()?.status,
    "partial",
  );
  assert.equal(
    db.prepare("SELECT reps FROM fsrs_cards WHERE mistake_id='old'").get()
      ?.reps,
    1,
  );
  const second = {
    ...archive,
    id: randomUUID(),
    version: 0,
    image: "data:image/png;base64,Yg==",
    rows: [{ ...page.rows[1], value: "12", status: "pending" }],
  };
  assert.ok((await req("archive", second)).ok);
  const progress = async () =>
    (await (await req("history?childId=" + child)).json()).papers[0];
  assert.equal((await progress()).pending, 2);
  assert.equal((await progress()).id, second.id);
  const duplicate = await req("archive", {
    ...second,
    version: 1,
    rows: [{ ...second.rows[0], status: "accept" }, archive.rows[0]],
  });
  assert.equal(duplicate.status, 422);
  assert.equal((await progress()).archived, 1);
  assert.equal((await progress()).pending, 2);
  assert.ok(
    (
      await req("archive", {
        ...second,
        version: 1,
        rows: [{ ...second.rows[0], status: "ignore" }],
      })
    ).ok,
  );
  const rest = {
    ...archive,
    version: 2,
    rows: [
      row,
      { ...page.rows[1], status: "ignore" },
      { ...page.rows[2], status: "ignore" },
    ],
  };
  assert.ok((await req("archive", rest)).ok);
  assert.equal(
    db.prepare("SELECT status FROM generated_papers").get()?.status,
    "graded",
  );
  assert.equal(
    db
      .prepare(
        "SELECT count(*) n FROM fsrs_review_logs WHERE channel='paper_qr'",
      )
      .get()?.n,
    1,
  );
  assert.equal(
    db.prepare("SELECT reps FROM fsrs_cards WHERE mistake_id='old'").get()
      ?.reps,
    1,
  );
});
test("白话周报解析代码块，过滤越册建议并统计重复错因", async (t) => {
  const response = {
    highlights: "完成了一次订正。",
    diagnosis: "再练口诀。",
    advice: "先摆一摆。",
    draft: [
      { unit: "fake", kind: "sync", count: 3, reason: "无效" },
      {
        unit: "cnm_p039",
        kind: "interactive_drill",
        pluginType: "math.calc_choice",
        count: 4,
        reason: "巩固口诀",
      },
    ],
  };
  const { req, child, db } = setup(
    t,
    await mock(t, [], [], [], "```json\n" + JSON.stringify(response) + "\n```"),
  );
  const at = Date.parse("2026-06-02");
  const item = { unit: "cnm_p039", stem: "3×4", answer: "12" };
  db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
    randomUUID(),
    child,
    "2026-06-02",
    "sync",
    "乘法",
    JSON.stringify([item, item]),
    JSON.stringify([
      { correct: false, at, correction: { at } },
      { correct: false, at },
    ]),
    at,
  );
  const report = await (
    await req("children/" + child + "/weekly-summary", {
      start: "2026-06-01",
      end: "2026-06-07",
    })
  ).json();
  assert.equal(report.via, "ai");
  assert.equal(report.stats.method, 2);
  assert.equal(report.stats.corrected, 1);
  assert.equal(report.draft.length, 1);
  assert.equal(report.draft[0].unit, "cnm_p039");
});

test("两次视觉读数归一化到原题序，整页没有匹配时拒绝", () => {
  const items = ["1", "2", "3"].map((number) => ({
    number,
    id: number,
    mistakeId: null,
    stem: "1+1",
    answer: "2",
    unit: "cnm_p039",
  }));
  const paper = {
    id: "test",
    paperCode: "ZY-ABC234",
    status: "printed",
    title: "测试",
    items,
  };
  const read = (number: string) => ({
    number,
    stem: "",
    answer: "",
    value: "2",
    clear: true,
  });
  const rows = reconcile(
    [read("3、"), read("第　１ 题.")],
    [read("1）"), read("3)")],
    paper,
  );
  assert.deepEqual(
    rows.map((r) => [r.number, r.status]),
    [
      ["1", "accept"],
      ["2", "pending"],
      ["3", "accept"],
    ],
  );
  assert.throws(
    () => reconcile([read("第11题")], [], paper),
    /没有识读到对应的原卷题号/,
  );
});
test("有前置关系的偶发错误只有存在同孩薄弱证据时才计入方法问题", async (t) => {
  const { req, db, child } = setup(t);
  const at = Date.parse("2026-06-02");
  const record = (unit: string) =>
    db
      .prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)")
      .run(
        randomUUID(),
        child,
        "2026-06-02",
        "sync",
        "练习",
        JSON.stringify([{ unit, stem: "2×3", answer: "6" }]),
        JSON.stringify([{ correct: false, at }]),
        at,
      );
  record("cnm_p039");
  async function check(careless: number, method: number) {
    const result = await (
      await req("children/" + child + "/weekly-summary", {
        start: "2026-06-01",
        end: "2026-06-07",
      })
    ).json();
    assert.equal(result.stats.careless, careless);
    assert.equal(result.stats.method, method);
  }
  await check(1, 0);
  const other = randomUUID();
  db.prepare(
    "INSERT INTO children(id,name,grade,term,minutes,interests) VALUES(?,'另一位',2,'上',15,'')",
  ).run(other);
  const add = db.prepare(
    "INSERT INTO mistakes(id,child_id,subject,item_kind,node_id,stem_text,correct_answer) VALUES(?,?,'数学','question','cnm_p038','2+2','4')",
  );
  add.run("other", other);
  await check(1, 0);
  add.run("mine", child);
  await check(0, 1);
  db.exec("UPDATE mistakes SET lifecycle_state='green_leaf' WHERE id='mine'");
  await check(1, 0);
  record("cnm_p038");
  await check(1, 1);
});
for (const reply of ["本周很好", "前缀 {坏数据} 后缀"]) {
  test("周报非法响应标记遥测并返回本地草案：" + reply, async (t) => {
    const { req, db, child } = setup(t, await mock(t, [], [], [], reply));
    const result = await (
      await req("children/" + child + "/weekly-summary", {
        start: "2026-06-01",
        end: "2026-06-07",
      })
    ).json();
    assert.equal(result.via, "local");
    assert.ok(result.draft.length);
    assert.equal(
      db
        .prepare(
          "SELECT block_reason FROM ai_telemetry_logs WHERE task_key='profile_reflect'",
        )
        .get()?.block_reason,
      "invalid_weekly",
    );
  });
}
