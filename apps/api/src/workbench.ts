import { DatabaseSync } from "node:sqlite";
import {
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { bank, fingerprint } from "../../../practice/bank.mjs";
import { analyze, guide, exampleFor, type Guide } from "./coaching.ts";
import {
  generate,
  grade,
  publicItem,
  InputError,
} from "../../../practice/engine.mjs";
import { reviewPhoto, type Provider } from "./provider.ts";
import type { Speech } from "./speech.ts";
import {
  paperInput,
  paperAttempt,
  readPaper,
  type PaperLine,
} from "./paper.ts";
import {
  dayOf,
  dictationItem,
  evaluateGrowth,
  summarize,
  type Attempt,
} from "./growth.ts";

const children = sqliteTable("children", {
  id: text().primaryKey(),
  name: text().notNull(),
  grade: integer().notNull(),
  term: text().notNull(),
  minutes: integer().notNull(),
  interests: text().notNull(),
});
type Child = typeof children.$inferSelect;
const profile = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(12),
  grade: z.number().int().min(1).max(2),
  term: z.enum(["上", "下"]),
  minutes: z.union([z.literal(10), z.literal(15), z.literal(20)]),
  interests: z.string().trim().max(60),
});
const spec = z.object({
  unit: z.string().max(100),
  count: z.number().int().min(3).max(6),
  mode: z.enum(["bank", "ai"]),
  kind: z.enum([
    "sync",
    "mistake",
    "transfer",
    "weak",
    "unit",
    "print",
    "oral",
    "dictation",
    "challenge",
  ]),
  original: z.string().max(300).optional(),
  cause: z.string().max(300).optional(),
});
const plan = z.object({
  child: z.string().uuid(),
  key: z.string().uuid(),
  items: z.array(spec).min(1).max(4),
});
const questionRef = z.object({
  task: z.string().uuid(),
  index: z.number().int().nonnegative(),
});
const pin = z.string().regex(/^\d{6}$/);
const courses = bank.units.filter((u: any) => !u.extension);
const units = courses.map((u: any) => ({
  id: u.id,
  title: u.title,
  section: u.section,
  subject: u.subject,
  grade: u.grade,
  term: u.term,
  page: u.page,
  count: u.items.length,
  terms: u.terms || [],
  goal: u.goal,
  method: u.method,
}));
const dateKey = () => dayOf(Date.now());
const answerInput = z.object({
  task: z.string().uuid(),
  index: z.number().int().nonnegative(),
  value: z.string().trim().min(1).max(80),
});
type TaskRow = {
  id: string;
  child: string;
  day: string;
  kind: string;
  title: string;
  items: string;
  progress: string;
  created: number;
};
type Session = { child: string | null; expires: number };
type Env = { Variables: { child: string | null; token: string } };

export function createApp(
  filename: string,
  provider: Provider | null,
  speech: Speech | null = null,
) {
  const db = new DatabaseSync(filename);
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;",
  );
  db.exec(
    [
      "CREATE TABLE IF NOT EXISTS children(id TEXT PRIMARY KEY,name TEXT,grade INTEGER,term TEXT,minutes INTEGER,interests TEXT)",
      "CREATE TABLE IF NOT EXISTS setting(key TEXT PRIMARY KEY,value TEXT)",
      "CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY,request TEXT)",
      "CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,child TEXT REFERENCES children,day TEXT,kind TEXT,title TEXT,items TEXT,progress TEXT,created INTEGER)",
      "CREATE INDEX IF NOT EXISTS task_scope ON tasks(child,day)",
      "CREATE TABLE IF NOT EXISTS hints(task TEXT REFERENCES tasks ON DELETE CASCADE, seq INTEGER, PRIMARY KEY(task,seq))",
      "CREATE TABLE IF NOT EXISTS coaching(task TEXT REFERENCES tasks ON DELETE CASCADE, seq INTEGER, level INTEGER, body TEXT, PRIMARY KEY(task,seq,level))",
      "CREATE TABLE IF NOT EXISTS retries(task TEXT REFERENCES tasks ON DELETE CASCADE, seq INTEGER, digest TEXT, PRIMARY KEY(task,seq,digest))",
      "CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,child TEXT REFERENCES children,kind TEXT,body TEXT,created INTEGER)",
      "CREATE TABLE IF NOT EXISTS papers(id TEXT PRIMARY KEY,child TEXT REFERENCES children,image TEXT,digest TEXT,body TEXT,version INTEGER,created INTEGER,request TEXT,UNIQUE(child,digest))",
    ].join(";"),
  );
  const orm = drizzle(async (query, params, method) => {
    const stmt = db.prepare(query);
    if (method === "run") {
      stmt.run(...params);
      return { rows: [] };
    }
    const result = stmt.all(...params).map((row) => Object.values(row));
    return { rows: method === "get" ? result[0] : result };
  });
  const all = () => orm.select().from(children).all();
  if (!db.prepare("SELECT 1 FROM children").get()) {
    db.prepare("INSERT INTO children VALUES(?,?,?,?,?,?)").run(
      randomUUID(),
      "小禾",
      2,
      "上",
      15,
      "",
    );
  }
  const sessions = new Map<string, Session>();
  const setting = () =>
    db.prepare("SELECT value FROM setting WHERE key='pin'").get()?.value as
      string | undefined;
  let blockedUntil = 0,
    failures = 0;
  const server = new Hono<Env>();
  server.use("/api/*", bodyLimit({ maxSize: 7 * 1024 * 1024 }));
  server.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const url = new URL(c.req.url);
    const origin = c.req.header("Origin");
    if (
      !["localhost", "127.0.0.1"].includes(url.hostname) ||
      c.req.header("X-Zhiya") !== "1" ||
      (origin && origin !== url.origin)
    )
      return c.json({ error: "请从本机知芽打开" }, 403);
    let token = getCookie(c, "zhiya_session") || "";
    let s = sessions.get(token);
    if (!s || s.expires <= Date.now()) {
      sessions.delete(token);
      token = randomUUID();
      s = {
        child: setting() ? "locked" : null,
        expires: Date.now() + 86400000,
      };
      sessions.set(token, s);
      setCookie(c, "zhiya_session", token, {
        path: "/",
        httpOnly: true,
        sameSite: "Strict",
      });
    }
    c.set("child", s.child);
    c.set("token", token);
    const allowed =
      s.child === "locked"
        ? ["state", "unlock"]
        : [
            "state",
            "answer",
            "correct",
            "revisit",
            "unlock",
            "hint",
            "self",
            "speech",
          ];
    if (s.child && !allowed.includes(c.req.path.slice(5)))
      return c.json({ error: "请先解锁家长端" }, 403);
    await next();
  });
  server.onError((error, c) =>
    c.json(
      {
        error:
          error instanceof InputError
            ? error.message
            : "操作未完成，请稍后重试",
      },
      422,
    ),
  );
  function authorize(token: string, child: string | null) {
    const s = sessions.get(token);
    if (!s || s.expires <= Date.now() || s.child !== child)
      throw new InputError("当前身份已变更，请刷新页面。");
  }
  const rows = () =>
    db
      .prepare("SELECT * FROM tasks ORDER BY created DESC,rowid")
      .all() as TaskRow[];
  const tasks = (child: string | null) =>
    rows().filter((r) => !child || child === r.child);
  const getTask = (id: string) =>
    db.prepare("SELECT * FROM tasks WHERE id=?").get(id) as TaskRow | undefined;
  const lastGuide = (task: string, index: number): Guide | undefined => {
    const record = db
      .prepare(
        "SELECT body FROM coaching WHERE task=? AND seq=? ORDER BY level DESC LIMIT 1",
      )
      .get(task, index);
    if (record) return JSON.parse(String(record.body));
  };
  function canShowExample(
    task: string,
    index: number,
    item: Parameters<typeof exampleFor>[0],
  ) {
    return (
      !!exampleFor(item) &&
      Number(
        db
          .prepare("SELECT count(*) AS n FROM retries WHERE task=? AND seq=?")
          .get(task, index)?.n,
      ) >= 3
    );
  }
  const api = server
    .post("/api/state", async (c) => {
      const role = c.get("child");
      if (role === "locked") return c.json({ locked: true as const });
      const profiles = await all();
      const filtered = profiles
        .filter((p) => !role || p.id === role)
        .map((p) => (role ? { ...p, interests: "" } : p));
      const today = dateKey();
      const snapshots = tasks(role);
      const guides = new Map<string, Guide>();
      for (const row of db
        .prepare(
          "SELECT c.* FROM coaching c JOIN tasks t ON t.id=c.task WHERE ? IS NULL OR t.child=? ORDER BY level",
        )
        .all(role, role)) {
        guides.set(row.task + ":" + row.seq, JSON.parse(String(row.body)));
      }
      const list = snapshots.map((t) => {
        const items = JSON.parse(t.items);
        const progress = JSON.parse(t.progress);
        return {
          id: t.id,
          child: t.child,
          day: t.day,
          kind: t.kind,
          title: t.title,
          created: t.created,
          progress,
          items: items.map((q: any, i: number) => ({
            ...publicItem(q),
            guide: guides.get(t.id + ":" + i),
            canExample:
              progress[i]?.correct === false &&
              !progress[i].correction &&
              canShowExample(t.id, i, q),
            ...(q.voice ? { voice: q.voice } : {}),
            ...(progress[i] || !role
              ? { answer: q.answer, explanation: q.explanation }
              : {}),
          })),
        };
      });
      const reviews = role
        ? []
        : db.prepare("SELECT * FROM reviews ORDER BY created DESC").all();
      return c.json({
        locked: false as const,
        role: role ? "child" : "parent",
        hasPin: !!setting(),
        ai: !!provider,
        children: filtered,
        tasks: list,
        growth: summarize(snapshots, courses),
        papers: role
          ? []
          : db
              .prepare(
                "SELECT id,child,body,created FROM papers ORDER BY created DESC",
              )
              .all()
              .map((p) => {
                const lines: PaperLine[] = JSON.parse(String(p.body));
                return {
                  id: p.id,
                  child: p.child,
                  created: p.created,
                  total: lines.length,
                  pending: lines.filter(
                    (r) => !r.archived && r.status !== "ignore",
                  ).length,
                };
              }),
        reviews,
        today,
        courses: role ? [] : units,
        chinese: role
          ? courses
              .filter(
                (u: any) =>
                  u.subject === "语文" &&
                  u.grade === filtered[0].grade &&
                  u.term === filtered[0].term,
              )
              .map((u: any) => ({
                id: u.id,
                title: u.title,
                section: u.section,
                words: u.terms?.length || 0,
                types: [...new Set<string>(u.items.map((q: any) => q.type))],
              }))
          : [],
        pack: bank.kind,
      });
    })
    .post("/api/profile", zValidator("json", profile), async (c) => {
      const p = c.req.valid("json");
      const id = p.id || randomUUID();
      db.prepare(
        "INSERT INTO children VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,grade=excluded.grade,term=excluded.term,minutes=excluded.minutes,interests=excluded.interests",
      ).run(id, p.name, p.grade, p.term, p.minutes, p.interests);
      return c.json({ id });
    })
    .post(
      "/api/switch",
      zValidator(
        "json",
        z.object({ child: z.string().uuid(), pin: pin.optional() }),
      ),
      (c) => {
        const input = c.req.valid("json");
        if (!db.prepare("SELECT 1 FROM children WHERE id=?").get(input.child))
          return c.json({ error: "请选择孩子" }, 404);
        if (!setting()) {
          if (!input.pin) return c.json({ error: "先设置六位家长密码" }, 422);
          const salt = randomBytes(16).toString("hex");
          db.prepare("INSERT INTO setting VALUES(?,?)").run(
            "pin",
            salt + ":" + scryptSync(input.pin, salt, 32).toString("hex"),
          );
          for (const [key] of sessions)
            if (key !== c.get("token")) sessions.delete(key);
        }
        sessions.get(c.get("token"))!.child = input.child;
        return c.json({ ok: true });
      },
    )
    .post("/api/unlock", zValidator("json", z.object({ pin })), (c) => {
      if (Date.now() < blockedUntil)
        return c.json({ error: "请稍后再试" }, 429);
      const [salt, hash] = (setting() || "").split(":");
      if (
        !hash ||
        !timingSafeEqual(
          Buffer.from(hash, "hex"),
          scryptSync(c.req.valid("json").pin, salt, 32),
        )
      ) {
        if (++failures >= 5) {
          blockedUntil = Date.now() + 60000;
          failures = 0;
        }
        return c.json({ error: "家长密码不正确" }, 403);
      }
      sessions.get(c.get("token"))!.child = null;
      failures = 0;
      return c.json({ ok: true });
    })
    .post("/api/plan", zValidator("json", plan), async (c) => {
      const data = c.req.valid("json");
      const request = JSON.stringify(data);
      const existing = () =>
        db.prepare("SELECT request FROM plans WHERE id=?").get(data.key);
      if (existing())
        return existing()?.request === request
          ? c.json({ ok: true })
          : c.json({ error: "清单已变化" }, 409);
      const getProfile = () =>
        db.prepare("SELECT * FROM children WHERE id=?").get(data.child) as
          Child | undefined;
      const p = getProfile();
      if (!p) throw new InputError("请先选孩子。");
      const history = tasks(p.id).flatMap((t) => {
        const items = JSON.parse(t.items);
        return JSON.parse(t.progress).map((a: any, i: number) => ({
          ...a,
          ...publicItem(items[i]),
          key: items[i].key,
        }));
      });
      const ready = [];
      for (const item of data.items) {
        const u = courses.find(
          (u: any) =>
            u.id === item.unit && p.grade === u.grade && p.term === u.term,
        );
        if (!u) throw new InputError("请选当前册次的课程。");
        const scene = ["oral", "dictation", "challenge"].includes(item.kind)
          ? "sync"
          : item.kind;
        let questions;
        if (item.kind === "dictation") {
          if (!u.terms?.length || u.terms.length < item.count)
            throw new InputError("本课可听写字词不足。");
          questions = u.terms
            .slice(0, item.count)
            .map((word: string, i: number) => dictationItem(u.id, word, i));
        } else {
          questions = await generate(
            { ...item, scene, sourceMode: item.mode },
            history,
            provider?.call,
          );
        }
        ready.push({
          id: randomUUID(),
          kind: item.kind,
          title: u.title,
          items: JSON.stringify(questions),
        });
      }
      authorize(c.get("token"), null);
      if (JSON.stringify(getProfile()) !== JSON.stringify(p))
        throw new InputError("档案已变化，请重新安排。");
      if (existing())
        return existing()?.request === request
          ? c.json({ ok: true })
          : c.json({ error: "清单已变化" }, 409);
      db.exec("BEGIN IMMEDIATE");
      try {
        db.prepare("INSERT INTO plans VALUES(?,?)").run(data.key, request);
        const save = db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)");
        const now = Date.now();
        for (const task of ready)
          save.run(
            task.id,
            p.id,
            dateKey(),
            task.kind,
            task.title,
            task.items,
            "[]",
            now,
          );
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return c.json({ ok: true });
    })
    .post(
      "/api/self",
      zValidator(
        "json",
        z.object({
          kind: z.enum(["mistake", "oral", "dictation", "challenge"]),
          unit: z.string().max(100).optional(),
          type: z.string().max(30).optional(),
        }),
      ),
      async (c) => {
        const child = c.get("child");
        if (!child) return c.json({ error: "请先进入孩子端" }, 403);
        const { kind, unit: lesson, type } = c.req.valid("json");
        const profile = db
          .prepare("SELECT * FROM children WHERE id=?")
          .get(child) as Child;
        const list = tasks(child);
        const existing = () =>
          tasks(child).find(
            (t) =>
              t.kind === kind &&
              (!lesson || JSON.parse(t.items)[0]?.unit === lesson) &&
              (!type || JSON.parse(t.items)[0]?.type === type) &&
              JSON.parse(t.progress).length < JSON.parse(t.items).length,
          );
        const current = existing();
        if (current) return c.json({ id: current.id });
        const history = list.flatMap((row) => {
          const items = JSON.parse(row.items);
          return JSON.parse(row.progress).map((a: any, i: number) => ({
            ...a,
            key: items[i].key,
            unit: items[i].unit,
            stem: items[i].stem,
          }));
        });
        const pool = courses.filter(
          (u: any) => u.grade === profile.grade && u.term === profile.term,
        );
        const missed = history.find(
          (h) =>
            !h.correct &&
            !h.correction &&
            pool.some((u: any) => u.id === h.unit),
        );
        const choices = pool.filter((u: any) => {
          if (lesson && u.id !== lesson) return false;
          if (kind === "mistake") return u.id === missed?.unit;
          if (kind === "dictation")
            return u.subject === "语文" && u.terms?.length >= 3;
          if (kind === "challenge" && type)
            return (
              u.subject === "语文" && u.items.some((q: any) => q.type === type)
            );
          if (kind === "challenge")
            return (
              u.subject === "语文" &&
              u.items.filter((q: any) => q.options).length >= 3
            );
          return (
            u.subject === "数学" &&
            u.items.filter((q: any) => /^\d+[＋－×÷]/.test(q.stem)).length >= 3
          );
        });
        const unit =
          choices[list.filter((t) => t.kind === kind).length % choices.length];
        if (!unit)
          throw new InputError(
            kind === "mistake"
              ? "本册暂时没有需要订正的错题。"
              : "本册还没有可用的材料。",
          );
        const seen = new Set(history.map((a) => a.key));
        const items =
          kind === "dictation"
            ? [...unit.terms]
                .sort(
                  (a: string, b: string) =>
                    Number(seen.has(unit.id + "-" + a)) -
                    Number(seen.has(unit.id + "-" + b)),
                )
                .slice(0, 3)
                .map((voice: string, i: number) =>
                  dictationItem(unit.id, voice, i),
                )
            : kind === "mistake"
              ? await generate(
                  {
                    unit: unit.id,
                    scene: "mistake",
                    sourceMode: "bank",
                    count: 3,
                    original: missed.stem,
                  },
                  history,
                )
              : unit.items
                  .filter((q: any) =>
                    kind === "challenge"
                      ? type
                        ? q.type === type
                        : q.options
                      : /^\d+[＋－×÷]/.test(q.stem),
                  )
                  .sort(
                    (a: any, b: any) =>
                      Number(seen.has(a.key)) - Number(seen.has(b.key)),
                  )
                  .slice(0, 3);
        authorize(c.get("token"), child);
        const pending = existing();
        if (pending) return c.json({ id: pending.id });
        const id = randomUUID();
        db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
          id,
          child,
          dateKey(),
          kind,
          unit.title,
          JSON.stringify(items),
          "[]",
          Date.now(),
        );
        return c.json({ id });
      },
    )
    .post("/api/correct", zValidator("json", answerInput), (c) => {
      const { task, index, value } = c.req.valid("json");
      const row = getTask(task);
      if (!row || row.child !== c.get("child"))
        return c.json({ error: "仅当前孩子可订正" }, 403);
      const progress: Attempt[] = JSON.parse(row.progress);
      const first = progress[index];
      if (!first || first.correct)
        return c.json({ error: "这道题无需订正" }, 409);
      if (first.correction) {
        if (first.correction.value !== value)
          return c.json({ error: "已经订正，请刷新进度" }, 409);
        return c.json({ correct: true });
      }
      const item = JSON.parse(row.items)[index];
      if (item.options && !item.options.includes(value))
        throw new InputError("请选择一个选项");
      if (!grade(item, value)) {
        if (exampleFor(item) && !canShowExample(task, index, item)) {
          const insert = db.prepare(
            "INSERT OR IGNORE INTO retries VALUES(?,?,?)",
          );
          for (const attempt of [first.value, value]) {
            const number = attempt.normalize("NFKC").trim();
            if (
              /^\d{1,5}$/.test(number) &&
              Number(number) !== Number(item.answer)
            )
              insert.run(task, index, fingerprint(String(Number(number))));
          }
        }
        return c.json({ correct: false });
      }
      first.correction = { value, at: Date.now() };
      db.prepare("UPDATE tasks SET progress=? WHERE id=?").run(
        JSON.stringify(progress),
        task,
      );
      return c.json({ correct: true });
    })
    .post(
      "/api/revisit",
      zValidator(
        "json",
        z.object({
          unit: z.string().min(1).max(100),
          dictation: z.boolean().default(false),
        }),
      ),
      (c) => {
        const child = c.get("child");
        if (!child) return c.json({ error: "请先进入孩子端" }, 403);
        const { unit, dictation } = c.req.valid("json");
        const profile = db
          .prepare("SELECT grade,term FROM children WHERE id=?")
          .get(child);
        const list = tasks(child);
        const target = evaluateGrowth(list, courses).find(
          ({ goal }) => goal.unit === unit && goal.dictation === dictation,
        );
        if (
          !target ||
          target.goal.grade !== profile?.grade ||
          target.goal.term !== profile?.term
        )
          throw new InputError("请选当前册次的课程。");
        const { goal, next } = target;
        if (!goal.dueNow) return c.json({ error: "还没到复习时间" }, 409);
        if (goal.active) return c.json({ id: goal.active });
        if (!next) throw new InputError("这一课暂时没有新题了。");
        const today = dateKey();
        const count = list.filter(
          (t) =>
            t.kind === "revisit" &&
            (t.day === today ||
              JSON.parse(t.progress).some(
                (a: Attempt) => dayOf(a.at) === today,
              )),
        ).length;
        if (count >= 5)
          throw new InputError("今天已经安排了五道复习题，明天再来吧。");
        const id = randomUUID();
        db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
          id,
          child,
          today,
          "revisit",
          goal.title,
          JSON.stringify([next]),
          "[]",
          Date.now(),
        );
        return c.json({ id });
      },
    )
    .post(
      "/api/cancel",
      zValidator("json", z.object({ task: z.string().uuid() })),
      (c) => {
        const result = db
          .prepare("DELETE FROM tasks WHERE id=? AND progress='[]'")
          .run(c.req.valid("json").task);
        if (!result.changes) throw new InputError("孩子已经开始，请刷新查看。");
        return c.json({ ok: true });
      },
    )
    .post(
      "/api/speech",
      zValidator(
        "json",
        questionRef.extend({ kind: z.enum(["read", "hint"]) }).strict(),
      ),
      async (c) => {
        const { task, index, kind } = c.req.valid("json");
        const child = c.get("child");
        const row = getTask(task);
        if (
          !child ||
          !row ||
          row.child !== child ||
          index > JSON.parse(row.progress).length
        )
          return c.json({ error: "请打开当前练习" }, 403);
        const item = JSON.parse(row.items)[index];
        const text =
          kind === "hint"
            ? lastGuide(task, index)?.hint
            : item?.voice || item?.stem;
        if (!item || !text) return c.json({ error: "没有可朗读的内容" }, 404);
        if (!speech) return c.body(null, 204);
        let mp3;
        try {
          mp3 = await speech(text);
        } catch {
          return c.body(null, 204);
        }
        authorize(c.get("token"), child);
        return c.body(new Uint8Array(mp3), 200, {
          "Content-Type": "audio/mpeg",
        });
      },
    )
    .post("/api/diagnose", zValidator("json", questionRef), async (c) => {
      const { task, index } = c.req.valid("json");
      const row = getTask(task);
      const first = row && JSON.parse(row.progress)[index];
      if (!row || !first || first.correct || !provider)
        throw new InputError("请选择已答错的题目并配置 AI 服务。");
      const item = JSON.parse(row.items)[index];
      const unit = units.find((u: any) => u.id === item.unit);
      if (!unit || item.voice) throw new InputError("请家长对照教材核对。");
      const result = await analyze(item, unit, first.value, provider);
      authorize(c.get("token"), null);
      return c.json(result);
    })
    .post(
      "/api/hint",
      zValidator(
        "json",
        questionRef.extend({
          level: z.number().int().min(1).max(3).default(1),
        }),
      ),
      async (c) => {
        const { task, index, level } = c.req.valid("json");
        const child = c.get("child");
        const row = getTask(task);
        if (!row || row.child !== child)
          return c.json({ error: "请刷新进度" }, 403);
        const progress: Attempt[] = JSON.parse(row.progress);
        const first = progress[index];
        const item = JSON.parse(row.items)[index];
        const unit = units.find((u: any) => u.id === item?.unit);
        if (
          !unit ||
          item.voice ||
          index > progress.length ||
          first?.correct ||
          first?.correction
        )
          return c.json({ error: "这道题现在不能使用提示" }, 409);
        const last = lastGuide(task, index);
        if (last && last.level >= level) return c.json(last);
        if (
          level !== (last?.level ?? 0) + 1 ||
          (level === 3 && !canShowExample(task, index, item))
        )
          return c.json({ error: "先试试上一步吧。" }, 409);
        const step = await guide(item, unit, level, provider);
        authorize(c.get("token"), child);
        if (getTask(task)?.progress !== row.progress)
          return c.json({ error: "进度已更新，请刷新。" }, 409);
        db.prepare("INSERT OR IGNORE INTO coaching VALUES(?,?,?,?)").run(
          task,
          index,
          level,
          JSON.stringify(step),
        );
        return c.json(lastGuide(task, index)!);
      },
    )
    .post("/api/answer", zValidator("json", answerInput), (c) => {
      const input = c.req.valid("json");
      const row = getTask(input.task);
      if (!row || row.child !== c.get("child"))
        return c.json({ error: "仅当前孩子可作答" }, 403);
      const item = JSON.parse(row.items)[input.index];
      const progress = JSON.parse(row.progress);
      if (
        !item ||
        input.index > progress.length ||
        (progress[input.index] && progress[input.index].value !== input.value)
      )
        return c.json({ error: "进度已改变，请刷新" }, 409);
      if (input.index === progress.length) {
        if (item.options && !item.options.includes(input.value))
          throw new InputError("请选择一个选项");
        const helped =
          !!lastGuide(row.id, input.index) ||
          !!db
            .prepare("SELECT 1 FROM hints WHERE task=? AND seq=?")
            .get(row.id, input.index);
        progress.push({
          value: input.value,
          correct: grade(item, input.value),
          help: helped,
          at: Date.now(),
        });
        db.prepare("UPDATE tasks SET progress=? WHERE id=?").run(
          JSON.stringify(progress),
          row.id,
        );
      }
      return c.json({
        reply: progress[input.index],
        answer: item.answer,
        explanation: item.explanation,
      });
    })
    .post(
      "/api/paper",
      zValidator(
        "json",
        z.object({ id: z.string().uuid(), child: z.string().uuid() }),
      ),
      (c) => {
        const { id, child } = c.req.valid("json");
        const page = db
          .prepare(
            "SELECT image,body,version FROM papers WHERE id=? AND child=?",
          )
          .get(id, child);
        if (!page) throw new InputError("没有找到原卷。");
        return c.json({
          image: page.image,
          rows: JSON.parse(String(page.body)),
          version: page.version,
        });
      },
    )
    .post("/api/archive", zValidator("json", paperInput), (c) => {
      const data = c.req.valid("json");
      const { id, child, rows, version, publish, image } = data;
      const profile = db
        .prepare("SELECT grade,term FROM children WHERE id=?")
        .get(child);
      if (!profile) throw new InputError("请选择孩子。");
      const request = fingerprint(JSON.stringify(data));
      const saved = db
        .prepare("SELECT child,body,version,request FROM papers WHERE id=?")
        .get(id);
      if (saved?.request === request) return c.json({ ok: true });
      if (
        (saved && (saved.child !== child || saved.version !== version)) ||
        (!saved && (version !== 0 || !image))
      )
        return c.json({ error: "这一页有新进度，请从学情重新打开。" }, 409);
      const prior: PaperLine[] = saved ? JSON.parse(String(saved.body)) : [];
      if (rows.length < prior.length)
        throw new InputError("请保留原题，或标记忽略。");
      const now = Date.now();
      const accepted = [];
      for (const [i, r] of rows.entries()) {
        if (prior[i]?.archived) {
          rows[i] = prior[i];
          continue;
        }
        r.archived = false;
        if (!publish || r.status !== "accept") continue;
        if (
          !units.some(
            (u: any) =>
              u.id === r.unit &&
              u.grade === profile.grade &&
              u.term === profile.term,
          )
        )
          throw new InputError("请为第 " + r.number + " 题选择本册课次。");
        accepted.push(paperAttempt(r, now));
        r.archived = true;
      }
      const digest = image ? fingerprint(image) : null;
      if (
        !saved &&
        db
          .prepare("SELECT 1 FROM papers WHERE child=? AND digest=?")
          .get(child, digest)
      )
        return c.json({ error: "这一页已保存，请在学情中继续核对。" }, 409);
      db.exec("BEGIN IMMEDIATE");
      try {
        const body = JSON.stringify(rows);
        if (saved) {
          const result = db
            .prepare(
              "UPDATE papers SET body=?,version=version+1,request=? WHERE id=? AND version=?",
            )
            .run(body, request, id, version);
          if (!result.changes) throw new InputError("请刷新后重新核对。");
        } else
          db.prepare("INSERT INTO papers VALUES(?,?,?,?,?,?,?,?)").run(
            id,
            child,
            image!,
            digest,
            body,
            1,
            now,
            request,
          );
        if (accepted.length)
          db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
            randomUUID(),
            child,
            dateKey(),
            "paper",
            "纸笔作业",
            JSON.stringify(accepted.map((a) => a.item)),
            JSON.stringify(accepted.map((a) => a.attempt)),
            now,
          );
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return c.json({ ok: true });
    })
    .post(
      "/api/photo",
      zValidator(
        "json",
        z.object({
          child: z.string().uuid(),
          kind: z.enum(["photo", "essay"]),
          image: z.string().max(6000000),
        }),
      ),
      async (c) => {
        const input = c.req.valid("json");
        const p = (await all()).find((p) => p.id === input.child);
        if (!p || !provider)
          throw new InputError("请先配置 AI 服务并选择孩子。");
        if (input.kind === "photo") {
          const rows = await readPaper(provider, input.image, p.grade);
          authorize(c.get("token"), null);
          return c.json({ rows });
        }
        const draft = await reviewPhoto(
          provider,
          input.image,
          input.kind,
          p.grade,
        );
        authorize(c.get("token"), null);
        return c.json({ draft });
      },
    )
    .post(
      "/api/review",
      zValidator(
        "json",
        z.object({
          id: z.string().uuid(),
          child: z.string().uuid(),
          kind: z.enum(["photo", "essay"]),
          body: z.string().trim().min(1).max(6000),
        }),
      ),
      (c) => {
        const r = c.req.valid("json");
        db.prepare("INSERT OR IGNORE INTO reviews VALUES(?,?,?,?,?)").run(
          r.id,
          r.child,
          r.kind,
          r.body,
          Date.now(),
        );
        return c.json({ ok: true });
      },
    );
  return { app: api, close: () => db.close() };
}
export type AppType = ReturnType<typeof createApp>["app"];
