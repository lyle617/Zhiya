import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { createApp } from "./workbench.ts";
import { testAccounts, testParent } from "./test-accounts.ts";

function setup(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), "weekly-unified-"));
  const file = join(dir, "family.sqlite");
  const { app, close } = createApp(file, null, null, testAccounts);
  const db = new DatabaseSync(file);
  t.after(() => {
    close();
    db.close();
    rmSync(dir, { force: true, recursive: true });
  });
  let cookie = "";
  async function req(path: string, data?: unknown): Promise<Response> {
    if (!cookie && path !== "login") await req("login", testParent);
    const res = await app.request("http://localhost/api/" + path, {
      method: data === undefined ? "GET" : "POST",
      headers: {
        cookie,
        "X-Zhiya": "1",
        "Content-Type": "application/json",
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    return res;
  }
  const child = String(db.prepare("SELECT id FROM children").get()!.id);
  return { db, req, child };
}

test("自选闯关（完成与中途退出）统一进家长首页、学情成长和周报，跨日不误算教材掌握，孩子端保护答案", async (t) => {
  let now = Date.parse("2026-12-29T10:00:00+08:00");
  t.mock.method(Date, "now", () => now);
  const { req, db, child } = setup(t);

  // Day 1: 孩子完成一轮 4 题自选口算闯关（3 题首答对，1 题首答错后订正）
  await req("switch", { child });
  const batch1 = await (
    await req("drills/batch", {
      type: "math.calc_choice",
      seed: 7,
      count: 4,
    })
  ).json();
  for (let i = 0; i < batch1.items.length; i++) {
    const q = batch1.items[i];
    const answer = String(
      db
        .prepare(
          "SELECT json_extract(payload_json,'$.answer') AS ans FROM drill_rounds WHERE id=?",
        )
        .get(q.id)!.ans,
    );
    if (i === 0) {
      const wrongAns = batch1.answers.find((a: string) => a !== answer);
      const wrongRes = await (
        await req("drills/submit", {
          id: q.id,
          answer: wrongAns,
          mode: "fishing",
        })
      ).json();
      assert.equal(wrongRes.correct, false);
      const fixRes = await (
        await req("drills/submit", {
          id: wrongRes.game.retryId,
          answer,
          mode: "fishing",
        })
      ).json();
      assert.equal(fixRes.correct, true);
    } else {
      const ok = await (
        await req("drills/submit", { id: q.id, answer, mode: "fishing" })
      ).json();
      assert.equal(ok.correct, true);
    }
  }

  // Day 2: 孩子开启第二轮自选口算，做 2 题（1 对 1 错未订正）后中途退出
  now = Date.parse("2026-12-30T10:00:00+08:00");
  await req("login", testParent);
  await req("switch", { child });
  const batch2 = await (
    await req("drills/batch", {
      type: "math.calc_choice",
      seed: 19,
      count: 4,
    })
  ).json();
  const ans0 = String(
    db
      .prepare(
        "SELECT json_extract(payload_json,'$.answer') AS ans FROM drill_rounds WHERE id=?",
      )
      .get(batch2.items[0].id)!.ans,
  );
  const ans1 = String(
    db
      .prepare(
        "SELECT json_extract(payload_json,'$.answer') AS ans FROM drill_rounds WHERE id=?",
      )
      .get(batch2.items[1].id)!.ans,
  );
  await req("drills/submit", {
    id: batch2.items[0].id,
    answer: ans0,
    mode: "dino_bridge",
  });
  await req("drills/submit", {
    id: batch2.items[1].id,
    answer: batch2.answers.find((a: string) => a !== ans1),
    mode: "dino_bridge",
  });

  // 孩子端 history：能看到成长记录（不再空态），但未订正错题隐藏参考答案
  const childHistory = await (
    await req(`history?childId=${child}&view=full`)
  ).json();
  assert.equal(childHistory.growth.length, 1);
  assert.equal(childHistory.growth[0].subject, "数学");
  assert.equal(childHistory.growth[0].curriculumBound, false);
  assert.equal(childHistory.growth[0].mastered, false);
  assert.equal(childHistory.growth[0].due, null);
  assert.equal(childHistory.growth[0].pending, 1);
  const partialTaskChild = childHistory.tasks.find(
    (task: { progress: { correct: boolean; correction?: unknown }[] }) =>
      task.progress.some((p) => !p.correct && !p.correction),
  );
  assert.ok(partialTaskChild);
  assert.equal(partialTaskChild.origin, "free_drill");
  assert.equal(partialTaskChild.items[0].answer, ans0);
  assert.equal(partialTaskChild.items[1].answer, undefined);
  assert.equal(partialTaskChild.items[1].explanation, undefined);

  // 家长端：首页 state 含今日自选闯关，history 与 weekly-summary 完全一致
  await req("login", testParent);
  const parentState = await (await req("state", {})).json();
  assert.equal(parentState.tasks.length, 1);
  assert.equal(parentState.tasks[0].origin, "free_drill");
  assert.equal(parentState.tasks[0].progress.length, 2);
  assert.equal(parentState.tasks[0].solvedCount, 1);
  assert.equal(parentState.tasks[0].items[1].answer, ans1);

  const parentHistory = await (
    await req(`history?childId=${child}&view=full`)
  ).json();
  assert.equal(parentHistory.tasks.length, 2);
  assert.equal(parentHistory.growth[0].subject, "数学");
  assert.equal(parentHistory.growth[0].curriculumBound, false);
  assert.equal(parentHistory.growth[0].mastered, false);
  assert.equal(parentHistory.growth[0].evidence.length, 6);

  const weekly = await (
    await req(`children/${child}/weekly-summary`, {
      start: "2026-12-28",
      end: "2027-01-03",
    })
  ).json();
  assert.equal(weekly.stats.first, 6);
  assert.equal(weekly.stats.correct, 4);
  assert.equal(weekly.stats.corrected, 1);
  assert.equal(weekly.stats.pending, 1);
  assert.equal(weekly.sources.length, 1);
  assert.equal(weekly.sources[0].key, "free_drill");
  assert.equal(weekly.sources[0].first, 6);
  assert.equal(weekly.focus.kind, "pending_mistake");
  assert.equal(weekly.focus.example.taskId, partialTaskChild.id);
});

test("派发中闯关（乱序作答与完成后）去重不重复计数，且混合场景与周报一致", async (t) => {
  let now = Date.parse("2026-12-29T19:00:00+08:00");
  t.mock.method(Date, "now", () => now);
  const { req, db, child } = setup(t);

  // 1) 家长派发 1 个 4 题互动闯关 + 1 个 3 题普通同步练习
  await req("plan", {
    child,
    key: randomUUID(),
    items: [
      {
        kind: "interactive_drill",
        unit: "math.calc_choice",
        pluginType: "math.calc_choice",
        count: 4,
        mode: "bank",
      },
      {
        kind: "sync",
        unit: "cnm_p039",
        count: 3,
        mode: "bank",
      },
    ],
  });
  const parentInitial = await (await req("state", {})).json();
  const drillTask = parentInitial.tasks.find(
    (x: { kind: string }) => x.kind === "interactive_drill",
  );
  const syncTask = parentInitial.tasks.find(
    (x: { kind: string }) => x.kind === "sync",
  );
  assert.equal(drillTask.origin, "assigned_drill");

  // 2) 孩子乱序先做闯关的第 3 题（答错）和第 2 题（答对），未完成整个闯关
  await req("switch", { child });
  const board = await (
    await req("drills/batch", {
      type: "math.calc_choice",
      count: 4,
      seed: 12,
      taskId: drillTask.id,
    })
  ).json();
  await req("drills/submit", {
    id: board.items[2].id,
    answer: drillTask.items[2].answer,
  });
  const wrongMid = await (
    await req("drills/submit", {
      id: board.items[3].id,
      answer: drillTask.items[0].answer,
    })
  ).json();
  assert.equal(wrongMid.correct, false);

  // 检查孩子端中途状态：隐藏未答题与未订正错题答案
  const childMid = await (await req("state", {})).json();
  const midTaskChild = childMid.tasks.find(
    (x: { id: string }) => x.id === drillTask.id,
  );
  assert.equal(midTaskChild.progress.length, 2);
  assert.equal(midTaskChild.solvedCount, 1);
  assert.equal(midTaskChild.started, true);
  assert.equal(midTaskChild.items[0].answer, drillTask.items[2].answer);
  assert.equal(midTaskChild.items[1].answer, undefined);
  assert.equal(midTaskChild.items[2].answer, undefined);

  // 3) 孩子做普通同步练习 3 题：题 0 用提示答对，题 1 答错并订正，题 2 答错待订正
  await req("hint", { task: syncTask.id, index: 0 });
  await req("answer", {
    task: syncTask.id,
    index: 0,
    value: syncTask.items[0].answer,
  });
  await req("answer", { task: syncTask.id, index: 1, value: "999" });
  await req("correct", {
    task: syncTask.id,
    index: 1,
    value: syncTask.items[1].answer,
  });
  await req("answer", { task: syncTask.id, index: 2, value: "999" });

  // 家长查看中途周报：2 题派发中闯关 + 3 题同步练习 = 5 题，不丢中途进度
  await req("login", testParent);
  const midWeekly = await (
    await req(`children/${child}/weekly-summary`, {
      start: "2026-12-28",
      end: "2027-01-03",
    })
  ).json();
  assert.equal(midWeekly.stats.first, 5);
  assert.equal(midWeekly.stats.correct, 2);
  assert.equal(midWeekly.stats.independent, 1);
  assert.equal(midWeekly.stats.hinted, 1);
  assert.equal(midWeekly.stats.corrected, 1);
  assert.equal(midWeekly.stats.pending, 2);

  // 4) 孩子回去把派发闯关做完（订正第 3 题并答对第 0、1 题）
  await req("switch", { child });
  await req("drills/submit", {
    id: wrongMid.game.retryId,
    answer: drillTask.items[3].answer,
  });
  await req("drills/submit", {
    id: board.items[0].id,
    answer: drillTask.items[0].answer,
  });
  const done = await (
    await req("drills/submit", {
      id: board.items[1].id,
      answer: drillTask.items[1].answer,
    })
  ).json();
  assert.equal(done.game.complete, true);

  // 完成后不应与 drill_games/drill_rounds 重复计数：4 + 3 = 7 题！
  await req("login", testParent);
  const finalWeekly = await (
    await req(`children/${child}/weekly-summary`, {
      start: "2026-12-28",
      end: "2027-01-03",
    })
  ).json();
  assert.equal(finalWeekly.stats.first, 7);
  assert.equal(finalWeekly.stats.correct, 4);
  assert.equal(finalWeekly.stats.independent, 3);
  assert.equal(finalWeekly.stats.hinted, 1);
  assert.equal(finalWeekly.stats.wrong, 3);
  assert.equal(finalWeekly.stats.corrected, 2);
  assert.equal(finalWeekly.stats.pending, 1);
  assert.equal(finalWeekly.focus.kind, "pending_mistake");
  assert.equal(finalWeekly.focus.example.stem, syncTask.items[2].stem);
});

test("兼容旧版 drill_games 记录（cards_json 无新字段），学科不显示历史记录", async (t) => {
  const { req, db, child } = setup(t);
  const gameId = randomUUID();
  const roundId = randomUUID();
  const at = Date.parse("2026-12-29T18:00:00+08:00");
  // 旧格式 cards_json：没有 pluginType / unit / gameMode / createdAt
  const legacyCards = [
    {
      id: roundId,
      stem: "选择「森林」的正确拼音",
      options: ["sēn lín", "shēn lín", "sēn líng", "sěn lín"],
      answer: "sēn lín",
      first: { value: "sēn lín", correct: true, at, help: false },
    },
  ];
  db.prepare(
    "INSERT INTO drill_rounds(id,child_id,plugin_type,payload_json,mistake_id,started_at,answer,result_json) VALUES(?,?,?,?,?,?,?,?)",
  ).run(
    roundId,
    child,
    "cn.word_to_pinyin",
    JSON.stringify({
      stem: legacyCards[0].stem,
      answer: "sēn lín",
      options: legacyCards[0].options,
      gameId,
    }),
    null,
    at,
    "sēn lín",
    JSON.stringify({ correct: true, mistakeId: null }),
  );
  db.prepare("INSERT INTO drill_games VALUES(?,?,NULL,?)").run(
    gameId,
    child,
    JSON.stringify(legacyCards),
  );

  const history = await (
    await req(`history?childId=${child}&view=full`)
  ).json();
  assert.equal(history.tasks.length, 1);
  assert.equal(history.tasks[0].id, gameId);
  assert.equal(history.tasks[0].origin, "free_drill");
  assert.equal(history.tasks[0].items[0].subject, "语文");
  assert.equal(history.growth[0].subject, "语文");
  assert.equal(history.growth[0].curriculumBound, false);
  assert.equal(history.growth[0].mastered, false);

  const weekly = await (
    await req(`children/${child}/weekly-summary`, {
      start: "2026-12-28",
      end: "2027-01-03",
    })
  ).json();
  assert.equal(weekly.stats.first, 1);
  assert.equal(weekly.stats.independent, 1);
  assert.equal(weekly.sources[0].key, "free_drill");
});

test("跨周更正、纸面独立性未知、纯背诵、重做不重复记首答与较上周趋势", async (t) => {
  let now = Date.parse("2026-12-22T18:00:00+08:00"); // 上一周：2026-12-21 ~ 2026-12-27
  t.mock.method(Date, "now", () => now);
  const { req, db, child } = setup(t);

  // 上一周：1 道单题互动错题（后续 FSRS 重做不应重复记首答），1 道同步题答错
  await req("switch", { child });
  const standalone = await (
    await req("drills/generate", {
      type: "math.calc_choice",
      expression: "17÷5",
      remainder: true,
    })
  ).json();
  const wrongStandalone = await (
    await req("drills/submit", { id: standalone.id, answer: "2...7" })
  ).json();
  assert.equal(wrongStandalone.correct, false);

  await req("login", testParent);
  const syncId = randomUUID();
  db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
    syncId,
    child,
    "2026-12-22",
    "sync",
    "表内乘法",
    JSON.stringify([{ unit: "cnm_p039", stem: "3×4＝□", answer: "12" }]),
    JSON.stringify([{ value: "10", at: now, help: false, correct: false }]),
    now,
  );

  // 切到本周（2026-12-28 ~ 2027-01-03）：
  // 1) 跨周订正上周同步题
  now = Date.parse("2026-12-29T18:00:00+08:00");
  await req("login", testParent);
  await req("switch", { child });
  assert.equal(
    (await req("correct", { task: syncId, index: 0, value: "12" })).status,
    200,
  );

  // 2) FSRS 到期后重做上周那道互动错题（重做不重复记首答！）
  const dueAt = Date.parse(
    String(
      db
        .prepare("SELECT due FROM fsrs_cards WHERE mistake_id=?")
        .get(wrongStandalone.mistakeId)!.due,
    ),
  );
  now = Math.max(now + 60000, dueAt + 1000);
  // 保证时间仍在本周内
  assert.ok(now < Date.parse("2027-01-03T23:59:59+08:00"));
  await req("login", testParent);
  await req("switch", { child });
  const redoRound = await (
    await req("drills/generate", {
      type: "math.calc_choice",
      mistakeId: wrongStandalone.mistakeId,
    })
  ).json();
  const redoReply = await (
    await req("drills/submit", { id: redoRound.id, answer: "3...2" })
  ).json();
  assert.equal(redoReply.correct, true);

  // 3) 归档一份 2 题纸笔作业（1 对 1 错，help: null 独立性未知）
  await req("login", testParent);
  const paperArchive = await req("archive", {
    id: randomUUID(),
    child,
    version: 0,
    image: "data:image/png;base64,YQ==",
    publish: true,
    rows: [
      {
        number: "1",
        unit: "cnm_p039",
        stem: "4×5＝□",
        answer: "20",
        value: "20",
        reason: "测试",
        status: "accept",
      },
      {
        number: "2",
        unit: "cnm_p039",
        stem: "5×6＝□",
        answer: "30",
        value: "25",
        reason: "测试",
        status: "accept",
      },
    ],
  });
  assert.equal(paperArchive.status, 200);

  // 4) 本周背诵 2 次古诗（1 次语音、1 次接龙）
  await req("switch", { child });
  const poemsList = (await (await req("poems")).json()).poems;
  await req("poems/complete", {
    id: randomUUID(),
    poemId: poemsList[0].id,
    mode: "voice",
    accuracy: 0.95,
    hintsUsed: 0,
  });
  await req("poems/complete", {
    id: randomUUID(),
    poemId: poemsList[0].id,
    mode: "choice",
    accuracy: 0.9,
    hintsUsed: 1,
  });

  // 校验本周周报
  await req("login", testParent);
  const thisWeek = await (
    await req(`children/${child}/weekly-summary`, {
      start: "2026-12-28",
      end: "2027-01-03",
    })
  ).json();
  // 首答只有纸笔 2 题！FSRS 重做与跨周订正绝不重复计入本周首答！
  assert.equal(thisWeek.stats.first, 2);
  assert.equal(thisWeek.stats.correct, 1);
  assert.equal(thisWeek.stats.independent, 0); // 纸面独立性未知不计独立新题
  assert.equal(thisWeek.stats.paperUnknown, 2);
  assert.equal(thisWeek.stats.paperUnknownCorrect, 1);
  assert.equal(thisWeek.stats.wrong, 1);
  assert.equal(thisWeek.stats.pending, 1);
  // 跨周订正：同步题跨周订正 + 单题互动错题本周首次做对订正 = 2
  assert.equal(thisWeek.stats.corrected, 2);
  assert.equal(thisWeek.stats.crossWeekCorrected, 2);
  assert.equal(thisWeek.poems.count, 2);
  assert.equal(thisWeek.poems.voiceCount, 1);
  assert.equal(thisWeek.poems.choiceCount, 1);
  // 较上周趋势：上周首答 2 题（0 对），本周首答 2 题（1 对）
  assert.equal(thisWeek.trend.previousFirst, 2);
  assert.equal(thisWeek.trend.firstDelta, 0);
  assert.ok(thisWeek.trend.accuracyDelta > 0);

  // 校验上一周周报：首答 2 题，本周订正 0 题（是在下一周才订正的）
  const lastWeek = await (
    await req(`children/${child}/weekly-summary`, {
      start: "2026-12-21",
      end: "2026-12-27",
    })
  ).json();
  assert.equal(lastWeek.stats.first, 2);
  assert.equal(lastWeek.stats.corrected, 0);
  assert.equal(lastWeek.stats.pending, 2);
  assert.equal(lastWeek.focus.kind, "pending_mistake");
  assert.equal(lastWeek.range.isCurrentWeek, false);
});

test("纯背诵周报不显示空态，重复原题不计独立新题", async (t) => {
  const now = Date.parse("2027-01-01T10:00:00+08:00");
  t.mock.method(Date, "now", () => now);
  const { req, db, child } = setup(t);

  await req("switch", { child });
  const poemsList = (await (await req("poems")).json()).poems;
  await req("poems/complete", {
    id: randomUUID(),
    poemId: poemsList[0].id,
    mode: "voice",
    accuracy: 1,
    hintsUsed: 0,
  });

  await req("login", testParent);
  const poemOnly = await (
    await req(`children/${child}/weekly-summary`, {
      start: "2026-12-28",
      end: "2027-01-03",
    })
  ).json();
  assert.equal(poemOnly.stats.first, 0);
  assert.equal(poemOnly.stats.poemCount, 1);
  assert.equal(poemOnly.poems.voiceCount, 1);
  assert.equal(poemOnly.focus.kind, "poem_only");

  // 同一原题连续做两次（均独立答对），只有第一次计为独立新题
  const item = { unit: "cnm_p039", stem: "6×7＝□", answer: "42" };
  db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
    randomUUID(),
    child,
    "2027-01-01",
    "sync",
    "表内乘法",
    JSON.stringify([item, item]),
    JSON.stringify([
      { value: "42", at: now, help: false, correct: true },
      { value: "42", at: now + 1000, help: false, correct: true },
    ]),
    now,
  );
  const repeated = await (
    await req(`children/${child}/weekly-summary`, {
      start: "2026-12-28",
      end: "2027-01-03",
    })
  ).json();
  assert.equal(repeated.stats.first, 2);
  assert.equal(repeated.stats.correct, 2);
  assert.equal(repeated.stats.independent, 1);
  assert.equal(repeated.stats.repeatCorrect, 1);
});
