import { testAccounts, testParent } from "./test-accounts.ts";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./workbench.ts";
function fixture(t: TestContext, seed?: (db: DatabaseSync) => void) {
  const dir = mkdtempSync(join(tmpdir(), "family-"));
  const file = join(dir, "family.sqlite");
  if (seed) {
    const legacy = new DatabaseSync(file);
    try {
      seed(legacy);
    } finally {
      legacy.close();
    }
  }
  const { app, close } = createApp(file, null, null, testAccounts);
  const db = new DatabaseSync(file);
  t.after(() => {
    close();
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  let cookie = "";
  async function request(
    path: string,
    data?: unknown,
    host = "192.168.1.12:3217",
    origin = "http://" + host,
  ): Promise<Response> {
    if (!cookie && path !== "login")
      await request("login", testParent, host, origin);
    const res = await app.request("http://" + host + "/api/" + path, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        cookie,
        Origin: origin,
        "X-Zhiya": "1",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return res;
  }
  return { db, request, app };
}
test("局域网与域名同源访问、Cookie、白名单、缺失档案立即锁屏", async (t) => {
  const original = process.env.ZHIYA_ALLOWED_HOSTS;
  delete process.env.ZHIYA_ALLOWED_HOSTS;
  t.after(() => {
    if (original === undefined) delete process.env.ZHIYA_ALLOWED_HOSTS;
    else process.env.ZHIYA_ALLOWED_HOSTS = original;
  });
  const { request, db, app } = fixture(t);
  const resp = await request("login", testParent);
  assert.equal(resp.status, 200);
  assert.match(resp.headers.get("set-cookie")!, /HttpOnly/i);
  assert.match(resp.headers.get("set-cookie")!, /SameSite=Strict/i);
  const data = await (await request("state", {})).json();
  assert.equal(data.courses, undefined);
  assert.equal(data.growth, undefined);
  assert.equal((await request("state", {}, "school.lan")).status, 200);
  assert.equal(
    (await request("state", {}, "school.lan", "http://other.lan")).status,
    403,
  );
  assert.equal(
    (await app.request("http://school.lan/api/state", { method: "POST" }))
      .status,
    403,
  );
  await request("switch", { child: data.childId });
  db.prepare("DELETE FROM children WHERE id=?").run(data.childId);
  assert.deepEqual(await (await request("state", {})).json(), { locked: true });
  process.env.ZHIYA_ALLOWED_HOSTS = "school.lan,localhost";
  const restricted = fixture(t);
  assert.equal((await restricted.request("state", {})).status, 403);
  assert.equal(
    (await restricted.request("state", {}, "school.lan")).status,
    200,
  );
});
test("升级旧家庭库，原卷落盘、路径鉴权、版本保留", async (t) => {
  const id = crypto.randomUUID(),
    child = crypto.randomUUID();
  const { request, db } = fixture(t, (db) => {
    db.exec(
      "CREATE TABLE children(id TEXT PRIMARY KEY,name TEXT,grade INTEGER,term TEXT,minutes INTEGER,interests TEXT);CREATE TABLE papers(id TEXT PRIMARY KEY,child TEXT,image TEXT,digest TEXT,body TEXT,version INTEGER,created INTEGER,request TEXT)",
    );
    db.prepare("INSERT INTO children VALUES(?, '小河',1,'上',15,'')").run(
      child,
    );
    db.prepare(
      "INSERT INTO papers VALUES(?,?,'data:image/png;base64,YQ==','d','[]',7,1,'r')",
    ).run(id, child);
  });
  assert.equal(db.prepare("PRAGMA journal_mode").get()?.journal_mode, "wal");
  const page = await (await request("paper", { id, child })).json();
  assert.equal(page.version, 7);
  assert.equal(
    db.prepare("SELECT image FROM papers").get()?.image,
    child + "/" + page.file,
  );
  const path = "uploads/" + child + "/" + page.file;
  assert.equal(await (await request(path)).text(), "a");
  for (const kind of ["crop", "erased"]) {
    const res = await request("uploads", {
      childId: child,
      kind,
      image: "data:image/png;base64,Yg==",
    });
    assert.equal(res.status, 200);
  }
  await request("switch", { child });
  assert.equal((await request(path)).status, 403);
});
test("六年级、多孩隔离、互动判分、重复请求和三态 FSRS", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { request, db } = fixture(t);
  const first = await (await request("state", {})).json();
  const profile = {
    name: "木木",
    grade: 6,
    term: "上",
    minutes: 15,
    interests: "",
    policy: { examMode: true },
    textbookVersions: { math: "人教版" },
  };
  const child = (await (await request("profile", profile)).json()).id;
  const selected = await (await request("state?childId=" + child, {})).json();
  assert.equal(selected.childId, child);
  assert.equal(
    selected.children.find((x: { id: string }) => x.id === child).track,
    "中高龄轨",
  );
  await request("switch", { child });
  assert.equal((await request("history?childId=" + first.childId)).status, 403);
  assert.equal((await (await request("plugins")).json()).plugins.length, 3);
  const type = "math.calc_choice";
  const round = await (
    await request("drills/generate", {
      type,
      expression: "17÷5",
      remainder: true,
    })
  ).json();
  assert.ok(round.options.includes("2...7"));
  assert.equal(round.answer, undefined);
  const submit = { id: round.id, answer: "2...7" };
  const result = await (await request("drills/submit", submit)).json();
  assert.equal(result.errorTag, "math.remainder_ge_divisor");
  assert.equal(result.answer, "3...2");
  assert.match(result.briefTip, /余数必须比除数小/);
  assert.equal(result.state, "red_bud");
  assert.deepEqual(
    await (await request("drills/submit", submit)).json(),
    result,
  );
  assert.equal(
    db.prepare("SELECT count(*) n FROM fsrs_review_logs").get()?.n,
    1,
  );
  assert.equal(
    db.prepare("SELECT plugin_type FROM mistakes").get()?.plugin_type,
    type,
  );
  assert.equal(db.prepare("SELECT count(*) n FROM fsrs_cards").get()?.n, 1);
  for (const state of ["yellow_bud", "green_leaf"]) {
    now =
      Date.parse(String(db.prepare("SELECT due FROM fsrs_cards").get()?.due)) +
      1;
    await request("state", {});
    await request("login", testParent);
    await request("switch", { child });
    const due = await (await request("due")).json();
    assert.equal(due.items.length, 1);
    const next = await (
      await request("drills/generate", { type, mistakeId: result.mistakeId })
    ).json();
    const reply = await (
      await request("drills/submit", { id: next.id, answer: "3...2" })
    ).json();
    assert.equal(reply.state, state);
  }
  assert.equal(
    db.prepare("SELECT count(*) n FROM fsrs_review_logs").get()?.n,
    3,
  );
});

test("语文闯关优先使用本课校准词表，高年级无教材也可选答", async (t) => {
  const { request } = fixture(t);
  const child = (await (await request("state", {})).json()).childId;
  const book = await (await request("courses?childId=" + child)).json();
  const unit = book.courses.find(
    (c: { subject: string }) => c.subject === "语文",
  ).id;
  const calibrated = await request("children/" + child + "/kb/calibrate", {
    unit,
    words: ["森林"],
  });
  assert.equal(calibrated.status, 200);
  await request("switch", { child });
  const type = "cn.word_to_pinyin";
  const round = await (
    await request("drills/generate", { type, unit, seed: 0 })
  ).json();
  assert.match(round.stem, /森林/);
  assert.equal(round.answer, undefined);
  assert.ok(round.options.includes("sēn lín"));
  for (const grade of [3, 4, 5, 6]) {
    await request("login", testParent);
    const kid = await (
      await request("profile", {
        name: "小乐",
        grade,
        term: "上",
        minutes: 15,
        interests: "",
      })
    ).json();
    assert.equal((await request("switch", { child: kid.id })).status, 200);
    for (const type of ["cn.word_to_pinyin", "cn.pinyin_to_word"]) {
      const q = await (await request("drills/generate", { type })).json();
      assert.equal(new Set(q.options).size, 4);
      assert.equal(q.answer, undefined);
    }
  }
});

test("批量配对题干答案去重、错题重试与跨孩子隔离", async (t) => {
  const { request, db } = fixture(t);
  const { childId } = await (await request("state", {})).json();
  const other = (
    await (
      await request("profile", {
        grade: 5,
        term: "上",
        name: "小圆",
        minutes: 15,
        interests: "",
      })
    ).json()
  ).id;
  await request("switch", { child: childId });
  const batch = { type: "math.calc_choice", seed: 5, count: 6 };
  for (const count of [2, 7])
    assert.equal(
      (await request("drills/batch", { ...batch, count })).status,
      400,
    );
  for (const type of [
    "cn.word_to_pinyin",
    "cn.pinyin_to_word",
    "math.calc_choice",
  ]) {
    const { items, answers } = await (
      await request("drills/batch", { ...batch, type })
    ).json();
    assert.equal(new Set(items.map((r: { stem: string }) => r.stem)).size, 6);
    assert.equal(new Set(answers).size, 6);
    assert.equal(items[0].answer, undefined);
  }
  const { items, answers } = await (
    await request("drills/batch", batch)
  ).json();
  const id = items[0].id;
  const payload = JSON.parse(
    String(
      db.prepare("SELECT payload_json FROM drill_rounds WHERE id=?").get(id)
        ?.payload_json,
    ),
  );
  const submit = {
    id,
    answer: answers.find((a: string) => a !== payload.answer),
  };
  const wrong = await (await request("drills/submit", submit)).json();
  assert.equal(wrong.correct, false);
  assert.ok(wrong.briefTip);
  assert.deepEqual(
    await (await request("drills/submit", submit)).json(),
    wrong,
  );
  const retry = { id: wrong.game.retryId, answer: payload.answer };
  assert.equal(
    (await (await request("drills/submit", retry)).json()).game.stars,
    1,
  );
  assert.equal(db.prepare("SELECT count(*) n FROM mistakes").get()?.n, 1);
  assert.equal(
    db.prepare("SELECT count(*) n FROM fsrs_review_logs").get()?.n,
    2,
  );
  await request("login", testParent);
  await request("switch", { child: other });
  assert.equal((await request("drills/submit", submit)).status, 404);
  assert.equal(
    (await request("drills/batch", { ...batch, childId })).status,
    403,
  );
});
test("七岛进度按题型累积，重复交卷只升一关", async (t) => {
  const { request, db } = fixture(t);
  const child = (await (await request("state", {})).json()).childId;
  await request("switch", { child });
  const type = "math.calc_choice";
  const mode = "fishing";
  const batch = await (
    await request("drills/batch", { type, seed: 2, count: 4 })
  ).json();
  for (const q of batch.items) {
    const answer = db
      .prepare(
        "SELECT json_extract(payload_json,'$.answer') AS solution FROM drill_rounds WHERE id=?",
      )
      .get(q.id)?.solution;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await request("drills/submit", { id: q.id, answer, mode });
      assert.equal(res.status, 200);
    }
  }
  const state = await (await request("state", {})).json();
  assert.deepEqual(state.islands, [
    { mode, subject: type, clears: 1, nextCount: 5 },
  ]);
  assert.equal(state.children[0].starsCount, 4);
});
test("钓鱼和星际闯关派单保留玩法，孩子重开可接着做", async (t) => {
  const { request } = fixture(t);
  const child = (await (await request("state", {})).json()).childId;
  const modes = ["fishing", "space_launch"];
  const type = "math.calc_choice";
  const items = modes.map((gameMode) => ({
    kind: "interactive_drill",
    pluginType: type,
    unit: type,
    mode: "bank",
    count: 4,
    gameMode,
  }));
  const sent = await request("plan", {
    child,
    key: crypto.randomUUID(),
    items,
  });
  assert.equal(sent.status, 200);
  const { tasks } = await (await request("state", {})).json();
  await request("switch", { child });
  const home = await (await request("state", {})).json();
  assert.deepEqual(
    home.tasks.map((task: { gameMode: string }) => task.gameMode).sort(),
    modes,
  );
  for (const task of tasks) {
    const spec = { type, count: 4, taskId: task.id, seed: 33 };
    const board = await (await request("drills/batch", spec)).json();
    const answer = task.items[0].answer;
    const result = await request("drills/submit", {
      id: board.items[0].id,
      answer,
    });
    assert.equal((await result.json()).correct, true);
    const resumed = await (
      await request("drills/batch", { ...spec, seed: 42 })
    ).json();
    assert.equal(resumed.items[0].matched, answer);
  }
});
test("三类派单兴趣推荐、断点恢复、乱序完成与重复提交只记一次星", async (t) => {
  const { request, db } = fixture(t);
  const child = (
    await (
      await request("profile", {
        grade: 2,
        term: "上",
        name: "豆豆",
        minutes: 15,
        interests: "乐高积木",
      })
    ).json()
  ).id;
  const items = [
    "cn.pinyin_to_word",
    "cn.word_to_pinyin",
    "math.calc_choice",
  ].map((pluginType, i) => ({
    kind: "interactive_drill",
    unit: pluginType,
    mode: "bank",
    count: 4,
    pluginType,
    gameMode: i === 1 ? "match_pairs" : undefined,
  }));
  const plan = { child, items, key: crypto.randomUUID() };
  for (let i = 0; i < 2; i++)
    assert.equal((await request("plan", plan)).status, 200);
  const { tasks } = await (await request("state?childId=" + child, {})).json();
  assert.equal(tasks.length, 3);
  await request("switch", { child });
  for (const task of tasks) {
    assert.equal(
      task.gameMode,
      task.pluginType === "cn.word_to_pinyin" ? "match_pairs" : "lego_tower",
    );
    const spec = { type: task.pluginType, count: 4, taskId: task.id, seed: 10 };
    const batch = async () => (await request("drills/batch", spec)).json();
    const { items } = await batch();
    const wrong = await (
      await request("drills/submit", {
        id: items[1].id,
        answer: task.items[2].answer,
      })
    ).json();
    assert.equal(wrong.correct, false);
    items[1].id = wrong.game.retryId;
    for (const i of [3, 1, 2, 0]) {
      const submit = { id: items[i].id, answer: task.items[i].answer };
      const result = await (await request("drills/submit", submit)).json();
      assert.equal(result.game.complete, i === 0);
      assert.deepEqual(
        await (await request("drills/submit", submit)).json(),
        result,
      );
      if (i === 3) {
        assert.equal((await batch()).items[3].matched, submit.answer);
        const state = await (await request("state", {})).json();
        assert.equal(
          state.tasks.find((q: { id: string }) => q.id === task.id).solvedCount,
          1,
        );
      }
    }
    const receipt = JSON.parse(
      String(
        db
          .prepare("SELECT receipt_json FROM daily_checklist_items WHERE id=?")
          .get(task.id)?.receipt_json,
      ),
    );
    assert.equal(receipt[1].correct, false);
    assert.equal(receipt[1].correction.value, task.items[1].answer);
    assert.equal(
      db
        .prepare("SELECT status FROM daily_checklist_items WHERE id=?")
        .get(task.id)?.status,
      "completed",
    );
  }
  assert.equal(
    (await (await request("state", {})).json()).children[0].starsCount,
    12,
  );
});

for (const first of ["未作答", "答错", "答对"] as const) {
  test("闯关撤回与家长回执：首题" + first, async (t) => {
    const { request, db } = fixture(t);
    const state = async () => (await request("state", {})).json();
    const child = (await state()).childId;
    const type = "math.calc_choice";
    const plan = await request("plan", {
      key: crypto.randomUUID(),
      child,
      items: [
        {
          kind: "interactive_drill",
          unit: type,
          pluginType: type,
          mode: "bank",
          count: 4,
        },
      ],
    });
    assert.equal(plan.status, 200);
    const [task] = (await state()).tasks;

    await request("switch", { child });
    const { items } = await (
      await request("drills/batch", {
        taskId: task.id,
        type,
        seed: 1,
        count: 4,
      })
    ).json();
    if (first !== "未作答") {
      const answer = task.items[first === "答对" ? 0 : 1].answer;
      const submitted = await request("drills/submit", {
        id: items[0].id,
        answer,
      });
      assert.equal((await submitted.json()).correct, first === "答对");
    }
    await request("login", testParent);
    const parent = await state();
    assert.equal(parent.role, "parent");
    const [receipt] = parent.tasks;
    assert.equal(receipt.solvedCount, first === "答对" ? 1 : 0);
    assert.equal(receipt.started, first !== "未作答");
    const cancel = await request("cancel", { task: task.id });
    if (first === "未作答") {
      assert.equal(cancel.status, 200);
      assert.equal((await state()).tasks.length, 0);
      return;
    }
    assert.equal(cancel.status, 422);
    assert.equal((await cancel.json()).error, "孩子已经开始，请刷新查看。");
    assert.equal((await state()).tasks[0].id, task.id);
    assert.ok(
      db
        .prepare("SELECT id FROM drill_games WHERE task_id=? AND child_id=?")
        .get(task.id, child),
    );
  });
}

test("孩子仅可读取本人的 JPEG 原卷切片，任务保留文件名", async (t) => {
  const { request, db } = fixture(t);
  const child = (await (await request("state", {})).json()).childId;
  const upload = async (kind: string) =>
    (
      await (
        await request("uploads", {
          childId: child,
          kind,
          image: "data:image/jpeg;base64,Yg==",
        })
      ).json()
    ).file;
  const file = await upload("crop"),
    erased = await upload("erased");
  const archive = await request("archive", {
    id: crypto.randomUUID(),
    child,
    version: 0,
    image: "data:image/jpeg;base64,YQ==",
    publish: true,
    crops: [file],
    rows: [
      {
        number: "1",
        unit: "cnm_p039",
        stem: "3×4＝□",
        answer: "12",
        value: "11",
        reason: "测试",
        status: "accept",
      },
    ],
  });
  assert.equal(archive.status, 200);
  const original = String(db.prepare("SELECT image FROM papers").get()?.image);
  await request("switch", { child });
  const [task] = (await (await request("state", {})).json()).tasks;
  assert.equal(task.items[0].cropFile, file);
  assert.equal(
    await (await request("uploads/" + child + "/" + file)).text(),
    "b",
  );
  for (const path of [
    original,
    child + "/" + erased,
    crypto.randomUUID() + "/" + file,
    child + "/" + file.replace(".jpeg", ".png"),
  ])
    assert.equal((await request("uploads/" + path)).status, 403);
});
test("古诗分册、同音、示范、回执幂等、每日奖励与多孩隔离", async (t) => {
  let time = Date.now();
  t.mock.method(Date, "now", () => time);
  const { request, db } = fixture(t);
  const child = (await (await request("state", {})).json()).childId;
  const other = (
    await (
      await request("profile", {
        name: "小安",
        grade: 1,
        term: "上",
        minutes: 15,
        interests: "",
      })
    ).json()
  ).id;
  const list = async (path = "poems") =>
    (await (await request(path)).json()).poems;
  assert.equal((await list("poems?childId=" + other)).length, 6);
  await request("switch", { child });
  assert.equal((await request("poems?childId=" + other)).status, 403);
  const poems = await list();
  assert.equal(poems.length, 18);
  const poemId = poems[0].id;
  const check = await (
    await request("poems/check", {
      poemId,
      spoken: "鹅鹅鹅曲项向天歌白猫服绿水红掌拨清波",
    })
  ).json();
  assert.equal(check.accuracy, 1);
  assert.equal(
    (await (await request("poems/speech", { poemId, lineIndex: 2 })).json())
      .fallbackText,
    "白毛浮绿水，",
  );
  const submit = (id: string, accuracy = 1) =>
    request("poems/complete", {
      id,
      poemId,
      accuracy,
      hintsUsed: 1,
      mode: "voice",
    }).then((r) => r.json());
  assert.equal((await submit(crypto.randomUUID(), 0.7)).starsEarned, 0);
  const id = crypto.randomUUID();
  assert.equal((await submit(id)).starsEarned, 2);
  assert.equal((await submit(id)).starsEarned, 2);
  assert.equal((await submit(crypto.randomUUID())).starsEarned, 0);
  assert.equal((await list())[0].bestAccuracy, 1);
  await request("login", testParent);
  assert.equal(
    (await (await request("history?childId=" + child)).json()).recitations
      .length,
    3,
  );
  assert.equal(
    (await (await request("history?childId=" + other)).json()).recitations
      .length,
    0,
  );
  time += 86400001;
  await request("state", {});
  await request("login", testParent);
  await request("switch", { child });
  assert.equal((await submit(crypto.randomUUID())).starsEarned, 1);
  assert.equal(
    db.prepare("SELECT stars_count FROM children WHERE id=?").get(child)
      ?.stars_count,
    3,
  );
  assert.equal(
    db.prepare("SELECT count(*) n FROM poem_recitations").get()?.n,
    4,
  );
});

test("巩固卷重排复用卷号，跨孩和孩子会话无法访问，周报本地草案可派单", async (t) => {
  const { db, request } = fixture(t);
  const child = String(db.prepare("SELECT id FROM children").get()!.id);
  const other = crypto.randomUUID();
  db.prepare(
    "INSERT INTO children(id,name,grade,term,minutes,interests) VALUES(?, '另一位',1,'上',10,'')",
  ).run(other);
  const create = async () => {
    const taskId = crypto.randomUUID();
    db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
      taskId,
      child,
      "2026-06-01",
      "print",
      "练习",
      JSON.stringify([{ unit: "cnm_p039", stem: "3×4", answer: "12" }]),
      "[]",
      Date.now(),
    );
    return (
      await request("generated-papers", { taskId, layoutMode: "large" })
    ).json();
  };
  const first = await create();
  assert.match(first.paperCode, /^ZY-[2-9A-HJ-NP-Z]{6}$/);
  const second = await create();
  assert.notEqual(second.paperCode, first.paperCode);
  const body = { taskId: first.id, layoutMode: "compact" };
  assert.deepEqual(await (await request("generated-papers", body)).json(), {
    ...first,
    layoutMode: "compact",
  });
  assert.equal(db.prepare("SELECT count(*) n FROM paper_items").get()?.n, 2);
  const url = "generated-papers/" + first.paperCode + "?childId=";
  assert.equal((await request(url + other)).status, 404);
  assert.equal((await request(url + child)).status, 200);
  const path = "children/" + child + "/weekly-summary";
  const dates = { start: "2026-06-01", end: "2026-06-07" };
  for (const end of ["2026-06-16", "2026-05-31", "2026-06-31"])
    assert.equal((await request(path, { ...dates, end })).status, 400);
  const summary = await (await request(path, dates)).json();
  assert.equal(summary.via, "local");
  assert.ok(summary.draft.length);
  assert.ok(
    (
      await request("plan", {
        child,
        key: crypto.randomUUID(),
        items: summary.draft,
      })
    ).ok,
  );
  await request("switch", { child });
  assert.equal((await request("generated-papers", body)).status, 403);
  assert.equal((await request(url + child)).status, 403);
  assert.equal((await request(path, dates)).status, 403);
});
