import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { database } from "./db/client.ts";
import { createContext, courses, dateKey } from "./context.ts";
import { auth, type Env } from "./middleware/auth.ts";
import { createRouter } from "./ai/router.ts";
import { dictation, dictationStatus } from "./modules/dictation.ts";
import { dictationItem, summarize } from "./growth.ts";
import { saveProgress } from "./db/task-history.ts";

function setup() {
  const store = database(":memory:");
  const provider = createRouter(store.db, {});
  const security = auth(store.db, null);
  const ctx = createContext(store, security, provider, null, false);

  let role: string | null = null;
  const app = new Hono<Env>()
    .use("/api/*", async (c, next) => {
      c.set("child", role);
      c.set("token", "test-token");
      await next();
    })
    .route("/", dictation(ctx));

  const childId = String(
    store.db.prepare("SELECT id FROM children LIMIT 1").get()?.id,
  );
  const siblingId = randomUUID();
  store.db
    .prepare(
      "INSERT INTO children(id,name,grade,term,minutes,interests) VALUES(?,?,?,?,?,?)",
    )
    .run(siblingId, "小满", 1, "上", 15, "");

  const chineseUnit = courses.find(
    (u: { subject: string; grade: number; term: string; terms?: string[] }) =>
      u.subject === "语文" &&
      u.grade === 2 &&
      u.term === "上" &&
      (u.terms?.length ?? 0) >= 3,
  );
  assert.ok(chineseUnit, "expected grade 2 Chinese unit with terms");
  const words: string[] = chineseUnit.terms.slice(0, 3);

  function insertTask(kind: string, child = childId) {
    const id = randomUUID();
    const items =
      kind === "dictation"
        ? words.map((w, i) => dictationItem(chineseUnit.id, w, i))
        : [
            {
              stem: "3＋5＝□",
              answer: "8",
              unit: "cnm_p039",
              key: "k1",
              type: "填空",
              explanation: "3+5=8",
            },
          ];
    store.db
      .prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)")
      .run(
        id,
        child,
        dateKey(),
        kind,
        chineseUnit.title,
        JSON.stringify(items),
        "[]",
        Date.now(),
      );
    return { id, items };
  }

  async function req(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<Response> {
    return app.request("http://localhost" + path, {
      method,
      headers: {
        "content-type": "application/json",
        "X-Zhiya": "1",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  return {
    db: store.db,
    ctx,
    childId,
    siblingId,
    words,
    insertTask,
    req,
    asParent: () => {
      role = null;
    },
    asChild: (id = childId) => {
      role = id;
    },
    close: () => store.close(),
  };
}

test("纸笔听写完整闭环：顺序记录、幂等、隐藏孩子答案、家长核对与学情错题", async (t) => {
  const env = setup();
  t.after(env.close);

  const { id: taskId } = env.insertTask("dictation");

  // 初始状态：无纸面记录
  assert.equal(dictationStatus(env.db, taskId), 0);

  // 孩子查询状态：不得包含答案/word
  env.asChild();
  const initialRes = await env.req("GET", `/api/dictate?task=${taskId}`);
  assert.equal(initialRes.status, 200);
  const initialBody = await initialRes.json();
  assert.equal(initialBody.written, 0);
  assert.equal(initialBody.total, 3);
  assert.equal(initialBody.waitingReview, false);
  assert.equal(initialBody.status, "pending");
  assert.equal(initialBody.items, undefined);
  for (const word of env.words) {
    assert.equal(JSON.stringify(initialBody).includes(word), false);
  }

  // 不能跳题写第 2 个字词
  const skipRes = await env.req("POST", "/api/dictate", {
    task: taskId,
    index: 1,
  });
  assert.equal(skipRes.status, 409);
  assert.equal(dictationStatus(env.db, taskId), 0);

  // 按顺序录入第 0 个，且支持幂等重放
  const firstRes = await env.req("POST", "/api/dictate", {
    task: taskId,
    index: 0,
  });
  assert.equal(firstRes.status, 200);
  const firstBody = await firstRes.json();
  assert.equal(firstBody.written, 1);
  assert.equal(firstBody.waitingReview, false);
  assert.equal(firstBody.status, "writing");
  assert.equal(dictationStatus(env.db, taskId), 1);

  const replayRes = await env.req("POST", "/api/dictate", {
    task: taskId,
    index: 0,
  });
  assert.equal(replayRes.status, 200);
  assert.equal((await replayRes.json()).written, 1);

  // 孩子还没写完时，家长无法提前提交核对
  env.asParent();
  const earlyCheck = await env.req("POST", "/api/checkDictation", {
    task: taskId,
    results: [{ correct: true }, { correct: true }, { correct: true }],
  });
  assert.equal(earlyCheck.status, 409);

  // 家长可读 /api/dictate 状态并看到标准字词
  const parentRead = await env.req("GET", `/api/dictate?task=${taskId}`);
  assert.equal(parentRead.status, 200);
  const parentReadBody = await parentRead.json();
  assert.equal(parentReadBody.written, 1);
  assert.equal(parentReadBody.items.length, 3);
  assert.equal(parentReadBody.items[0].word, env.words[0]);

  // 孩子继续完成第 1、2 个字词
  env.asChild();
  assert.equal(
    (await env.req("POST", "/api/dictate", { task: taskId, index: 1 })).status,
    200,
  );
  const lastRes = await env.req("POST", "/api/dictate", {
    task: taskId,
    index: 2,
  });
  assert.equal(lastRes.status, 200);
  const lastBody = await lastRes.json();
  assert.equal(lastBody.written, 3);
  assert.equal(lastBody.waitingReview, true);
  assert.equal(lastBody.status, "ready");
  assert.equal(dictationStatus(env.db, taskId), 3);

  // 孩子不得调用 checkDictation
  assert.equal(
    (
      await env.req("POST", "/api/checkDictation", {
        task: taskId,
        results: [{ correct: true }, { correct: true }, { correct: true }],
      })
    ).status,
    403,
  );

  // 家长核对：第 1 题错（填原答「错字」）、第 2/3 题对
  env.asParent();
  const checkPayload = {
    task: taskId,
    results: [
      { correct: false, value: "错字" },
      { correct: true },
      { correct: true, value: env.words[2] },
    ],
  };
  const checkRes = await env.req("POST", "/api/checkDictation", checkPayload);
  assert.equal(checkRes.status, 200);
  const checkBody = await checkRes.json();
  assert.equal(checkBody.ok, true);
  assert.equal(checkBody.progress.length, 3);
  assert.equal(checkBody.progress[0].correct, false);
  assert.equal(checkBody.progress[0].value, "错字");
  assert.equal(checkBody.progress[0].help, null);
  assert.equal(checkBody.progress[1].correct, true);
  assert.equal(checkBody.progress[1].value, env.words[1]);

  // 幂等重复提交返回 200 且不重复创建错题或反思
  const repeatCheck = await env.req(
    "POST",
    "/api/checkDictation",
    checkPayload,
  );
  assert.equal(repeatCheck.status, 200);
  assert.equal((await repeatCheck.json()).idempotent, true);

  // 用不同结果再次提交返回 409 冲突
  const conflictCheck = await env.req("POST", "/api/checkDictation", {
    task: taskId,
    results: [{ correct: true }, { correct: true }, { correct: true }],
  });
  assert.equal(conflictCheck.status, 409);

  // 验证复用常规错题记录、FSRS 卡片、学情反思与每日清单触发器
  const mistakes = env.db
    .prepare("SELECT * FROM mistakes WHERE child_id=?")
    .all(env.childId);
  assert.equal(mistakes.length, 1);
  assert.equal(mistakes[0].id, `${taskId}:0`);
  assert.equal(mistakes[0].item_kind, "dictation_word");
  assert.equal(mistakes[0].wrong_answer, "错字");
  assert.equal(mistakes[0].correct_answer, env.words[0]);

  const fsrs = env.db
    .prepare("SELECT * FROM fsrs_cards WHERE child_id=?")
    .all(env.childId);
  assert.equal(fsrs.length, 1);

  const reflections = env.db
    .prepare("SELECT * FROM media_jobs WHERE job_type='profile_reflect'")
    .all();
  assert.equal(reflections.length, 3);

  const checklistItem = env.db
    .prepare("SELECT status FROM daily_checklist_items WHERE id=?")
    .get(taskId);
  assert.equal(checklistItem?.status, "completed");

  const goals = summarize(env.ctx.tasks(env.childId), courses, Date.now());
  assert.equal(goals.length, 1);
  assert.equal(goals[0].dictation, true);
  assert.equal(goals[0].pending, 1);
  assert.equal(goals[0].evidence.length, 3);

  // 已核对后孩子不能再 POST /api/dictate
  env.asChild();
  const afterCheck = await env.req("POST", "/api/dictate", {
    task: taskId,
    index: 0,
  });
  assert.equal(afterCheck.status, 409);
});

test("权限隔离、任务类型限制、输入校验与防常规答题冲突", async (t) => {
  const env = setup();
  t.after(env.close);

  const { id: syncTaskId } = env.insertTask("sync");
  const { id: dictationId, items } = env.insertTask("dictation");

  // 限制 task.kind === "dictation"
  env.asChild();
  assert.equal(
    (await env.req("GET", `/api/dictate?task=${syncTaskId}`)).status,
    400,
  );
  assert.equal(
    (await env.req("POST", "/api/dictate", { task: syncTaskId, index: 0 }))
      .status,
    400,
  );
  env.asParent();
  assert.equal(
    (
      await env.req("POST", "/api/checkDictation", {
        task: syncTaskId,
        results: [{ correct: true }],
      })
    ).status,
    400,
  );

  // 另一名孩子不得访问或写入
  env.asChild(env.siblingId);
  assert.equal(
    (await env.req("GET", `/api/dictate?task=${dictationId}`)).status,
    403,
  );
  assert.equal(
    (await env.req("POST", "/api/dictate", { task: dictationId, index: 0 }))
      .status,
    403,
  );

  // 家长不能代替孩子 POST /api/dictate
  env.asParent();
  assert.equal(
    (await env.req("POST", "/api/dictate", { task: dictationId, index: 0 }))
      .status,
    403,
  );

  // 若常规键盘答题已经写入 progress，纸面听写和家长核对均应 409 冲突
  const row = env.ctx.getTask(dictationId)!;
  saveProgress(
    env.db,
    row,
    [{ value: items[0].answer, correct: true, help: false, at: Date.now() }],
    0,
  );

  env.asChild();
  assert.equal(
    (await env.req("POST", "/api/dictate", { task: dictationId, index: 0 }))
      .status,
    409,
  );
  const kbStatus = await (
    await env.req("GET", `/api/dictate?task=${dictationId}`)
  ).json();
  assert.equal(kbStatus.status, "keyboard");

  env.asParent();
  assert.equal(
    (
      await env.req("POST", "/api/checkDictation", {
        task: dictationId,
        results: [{ correct: true }, { correct: true }, { correct: true }],
      })
    ).status,
    409,
  );

  // 校验错误原答不能为空或与标准词相同
  const { id: secondId } = env.insertTask("dictation");
  env.asChild();
  for (const index of [0, 1, 2]) {
    assert.equal(
      (await env.req("POST", "/api/dictate", { task: secondId, index })).status,
      200,
    );
  }
  env.asParent();
  assert.equal(
    (
      await env.req("POST", "/api/checkDictation", {
        task: secondId,
        results: [
          { correct: false, value: "" },
          { correct: true },
          { correct: true },
        ],
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await env.req("POST", "/api/checkDictation", {
        task: secondId,
        results: [
          { correct: false, value: env.words[0] },
          { correct: true },
          { correct: true },
        ],
      })
    ).status,
    400,
  );
});
