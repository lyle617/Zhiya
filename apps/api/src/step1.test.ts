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
  const { app, close } = createApp(file, null);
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
  ) {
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
  const resp = await request("state", {});
  assert.equal(resp.status, 200);
  assert.match(resp.headers.get("set-cookie")!, /HttpOnly/i);
  assert.match(resp.headers.get("set-cookie")!, /SameSite=Strict/i);
  const data = await resp.json();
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
  await request("switch", { child: data.childId, pin: "123456" });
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
  await request("switch", { child, pin: "654321" });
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
  await request("switch", { child, pin: "123456" });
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
    await request("unlock", { pin: "123456" });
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
  await request("switch", { child, pin: "123456" });
  const type = "cn.word_to_pinyin";
  const round = await (
    await request("drills/generate", { type, unit, seed: 0 })
  ).json();
  assert.match(round.stem, /森林/);
  assert.equal(round.answer, undefined);
  assert.ok(round.options.includes("sēn lín"));
  for (const grade of [3, 4, 5, 6]) {
    await request("unlock", { pin: "123456" });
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
