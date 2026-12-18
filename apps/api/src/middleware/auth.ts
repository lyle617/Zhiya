import { Hono } from "hono";
import {
  randomUUID,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from "node:crypto";
import { getCookie, setCookie } from "hono/cookie";
import { bodyLimit } from "hono/body-limit";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { pin, errorCodes } from "@zhiya/shared";
import type { DatabaseSync } from "node:sqlite";
import { InputError } from "@zhiya/shared";
export type Env = { Variables: { child: string | null; token: string } };
type Session = { child: string | null; expires: number };
export function auth(db: DatabaseSync) {
  const hosts = (process.env.ZHIYA_ALLOWED_HOSTS ?? "")
    .toLowerCase()
    .split(/[,\s]+/)
    .filter(Boolean);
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
    if (
      s.child &&
      s.child !== "locked" &&
      !db.prepare("SELECT 1 FROM children WHERE id=?").get(s.child)
    )
      s.child = "locked";
    c.set("child", s.child);
    c.set("token", token);
    const crop =
      c.req.method === "GET" &&
      s.child &&
      s.child !== "locked" &&
      /^\/api\/uploads\/([\w-]+)\/crop-[a-f0-9]{64}\.jpeg$/.exec(
        c.req.path,
      )?.[1] === s.child;
    const allowed =
      s.child === "locked"
        ? ["state", "unlock"]
        : [
            "state",
            "history",
            "courses",
            "plugins",
            "drills/batch",
            "drills/generate",
            "drills/submit",
            "due",
            "answer",
            "correct",
            "revisit",
            "unlock",
            "hint",
            "self",
            "speech",
            "asr",
            "poems",
            "poems/check",
            "poems/complete",
            "poems/speech",
          ];
    if (
      s.child &&
      !crop &&
      !allowed.includes(c.req.path.slice(5)) &&
      !(
        s.child !== "locked" &&
        /^\/api\/tutor\/sessions(?:\/[\w-]+\/(?:stream|interrupt|suspend))?$/.test(
          c.req.path,
        )
      )
    )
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
  const routes = server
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
    });
  return {
    routes,
    authorize,
    setting,
    lock: (token: string) => {
      const session = sessions.get(token);
      if (session) session.child = "locked";
    },
  };
}
