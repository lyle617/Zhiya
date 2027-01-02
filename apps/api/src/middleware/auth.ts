import { Hono, type Context } from "hono";
import { randomUUID } from "node:crypto";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { errorCodes, InputError } from "@zhiya/shared";
import type { DatabaseSync } from "node:sqlite";
import { matches, passwordHash, type Accounts } from "./accounts.ts";
export type Env = { Variables: { child: string | null; token: string } };
type Session = { child: string | null; expires: number };
const cookieName = "zhiya_session";
const loginInput = z
  .object({
    username: z.string().trim().min(1).max(64),
    password: z.string().min(1).max(128),
  })
  .strict();

export function auth(db: DatabaseSync, accounts: Accounts | null) {
  const hosts = (process.env.ZHIYA_ALLOWED_HOSTS ?? "")
    .toLowerCase()
    .split(/[,\s]+/)
    .filter(Boolean);
  const sessions = new Map<string, Session>();
  // 只在单档案时首次绑定。档案删除后，学生账号不会自动转绑到其他孩子。
  const binding = db
    .prepare("SELECT value FROM setting WHERE key='student_child_id'")
    .get();
  let student =
    accounts?.childId ?? (binding ? String(binding.value) : undefined);
  if (accounts && !student) {
    const children = db.prepare("SELECT id FROM children LIMIT 2").all();
    if (children.length === 1) {
      student = String(children[0].id);
      db.prepare(
        "INSERT INTO setting(key,value) VALUES('student_child_id',?)",
      ).run(student);
    }
  }
  const exists = (child: string) =>
    !!db.prepare("SELECT 1 FROM children WHERE id=?").get(child);
  function issue(c: Context<Env>, child: string | null) {
    const now = Date.now();
    sessions.delete(c.get("token"));
    for (const [id, s] of sessions) if (s.expires <= now) sessions.delete(id);
    if (sessions.size >= 128) sessions.delete(sessions.keys().next().value!);
    const token = randomUUID();
    const maxAge = 12 * 60 * 60;
    sessions.set(token, { child, expires: now + maxAge * 1000 });
    setCookie(c, cookieName, token, {
      path: "/",
      httpOnly: true,
      sameSite: "Strict",
      maxAge,
      secure: new URL(c.req.url).protocol === "https:",
    });
    return c.json({ ok: true });
  }
  const server = new Hono<Env>();
  server.use("/api/login", bodyLimit({ maxSize: 2048 }));
  server.use("/api/*", bodyLimit({ maxSize: 7 * 1024 * 1024 }));
  server.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    const url = new URL(c.req.url);
    const origin = c.req.header("Origin");
    if (
      (hosts.length > 0 &&
        !hosts.includes(url.hostname) &&
        !hosts.includes(url.host)) ||
      c.req.header("X-Zhiya") !== "1" ||
      (origin && origin !== url.origin)
    )
      return c.json(
        { error: "访问来源不允许", code: errorCodes.forbidden },
        403,
      );
    const token = getCookie(c, cookieName) ?? "";
    let s = sessions.get(token);
    if (s && (s.expires <= Date.now() || (s.child && !exists(s.child)))) {
      sessions.delete(token);
      s = undefined;
    }
    c.set("token", token);
    c.set("child", s ? s.child : "locked");
    if (
      c.req.method === "POST" &&
      ["/api/state", "/api/login", "/api/logout"].includes(c.req.path)
    )
      return next();
    if (!s) return c.json({ error: "请先登录" }, 401);
    if (s.child) {
      const crop =
        c.req.method === "GET" &&
        /^\/api\/uploads\/([\w-]+)\/crop-[a-f0-9]{64}\.jpeg$/.exec(
          c.req.path,
        )?.[1] === s.child;
      const allowed = [
        "history",
        "courses",
        "plugins",
        "drills/batch",
        "drills/generate",
        "drills/submit",
        "due",
        "answer",
        "dictate",
        "correct",
        "revisit",
        "hint",
        "self",
        "speech",
        "asr",
        "poems",
        "poems/check",
        "poems/complete",
        "poems/speech",
      ];
      const tutor =
        /^\/api\/tutor\/sessions(?:\/[\w-]+\/(?:stream|interrupt|suspend))?$/.test(
          c.req.path,
        );
      if (!crop && !allowed.includes(c.req.path.slice(5)) && !tutor)
        return c.json({ error: "需要家长账号" }, 403);
    }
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

  // 在执行密码派生前占用限额，限制并发失败及随机用户名造成的资源消耗。
  const attempts = new Map<string, number[]>();
  let active = 0;
  const routes = server
    .post("/api/login", zValidator("json", loginInput), async (c) => {
      if (!accounts)
        return c.json({ error: "账号尚未配置，请联系管理员。" }, 503);
      const { username, password } = c.req.valid("json");
      const additional = db
        .prepare("SELECT child,verifier FROM student_logins WHERE username=?")
        .get(username);
      const name =
        username === "pxc" || username === "lyy" || additional
          ? username
          : "unknown";
      const list = attempts.get(name) ?? [];
      attempts.set(name, list);
      const now = Date.now();
      while (list.length && list[0] <= now - 60000) list.shift();
      if (active >= 2 || list.length >= 5) {
        c.header("Retry-After", "60");
        return c.json({ error: "登录尝试过多，请稍后再试。" }, 429);
      }
      active++;
      list.push(now);
      try {
        const ok = await matches(
          password,
          additional
            ? String(additional.verifier)
            : name === "lyy"
              ? accounts.lyy
              : accounts.pxc,
        );
        const target = additional ? String(additional.child) : student;
        if (
          !ok ||
          name === "unknown" ||
          (name !== "pxc" && (!target || !exists(target))) ||
          (additional &&
            !db
              .prepare(
                "SELECT 1 FROM student_logins WHERE username=? AND child=? AND verifier=?",
              )
              .get(name, target!, additional.verifier))
        )
          return c.json({ error: "账号或密码不正确。" }, 403);
        list.length = 0;
        return issue(c, name === "pxc" ? null : target!);
      } finally {
        active--;
      }
    })
    .get("/api/studentLogins", (c) =>
      c.json({
        primary: student,
        logins: db
          .prepare("SELECT child,username FROM student_logins")
          .all()
          .map((r) => ({
            child: String(r.child),
            username: String(r.username),
          })),
      }),
    )
    .post(
      "/api/studentLogins",
      zValidator(
        "json",
        z.object({
          child: z.string().uuid(),
          username: z
            .string()
            .trim()
            .regex(/^[a-zA-Z0-9_-]{3,32}$/),
          password: z.string().min(10).max(128),
        }),
      ),
      (c) => {
        const { child, username, password } = c.req.valid("json");
        if (!exists(child) || student === child)
          throw new InputError("请核对孩子档案。");
        if (
          ["pxc", "lyy", "unknown"].includes(username) ||
          db
            .prepare(
              "SELECT 1 FROM student_logins WHERE username=? AND child<>?",
            )
            .get(username, child)
        )
          throw new InputError("此账号已使用，请换一个。");
        db.prepare(
          `INSERT INTO student_logins VALUES(?,?,?) ON CONFLICT(child)
        DO UPDATE SET username=excluded.username,verifier=excluded.verifier`,
        ).run(child, username, passwordHash(password));
        for (const [token, s] of sessions)
          if (s.child === child) sessions.delete(token);
        return c.json({ ok: true });
      },
    )
    .post("/api/logout", zValidator("json", z.object({}).strict()), (c) => {
      sessions.delete(c.get("token"));
      deleteCookie(c, cookieName, {
        path: "/",
        httpOnly: true,
        sameSite: "Strict",
      });
      return c.json({ ok: true });
    })
    .post(
      "/api/switch",
      zValidator("json", z.object({ child: z.string().uuid() }).strict()),
      (c) => {
        const { child } = c.req.valid("json");
        if (!exists(child)) return c.json({ error: "请选择孩子" }, 404);
        return issue(c, child);
      },
    );
  return {
    routes,
    authorize,
    lock: (token: string) => {
      sessions.delete(token);
    },
  };
}
