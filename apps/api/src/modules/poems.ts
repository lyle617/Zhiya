import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { poems } from "@zhiya/data-packs";
import { matchPoemRecitation } from "@zhiya/practice-plugins";
import { InputError } from "@zhiya/shared";
import { seed, type Services } from "../context.ts";
import type { Env } from "../middleware/auth.ts";
import { dayOf } from "../growth.ts";
import { enqueueReflection } from "./profiles.ts";

const catalog: typeof poems = seed.db
  .prepare("SELECT 1 FROM sqlite_master WHERE name='poems'")
  .get()
  ? seed.db
      .prepare("SELECT * FROM poems ORDER BY rowid")
      .all()
      .map((r) => ({
        id: String(r.id),
        title: String(r.title),
        author: String(r.author),
        dynasty: String(r.dynasty),
        grade: Number(r.grade),
        term: String(r.term),
        lines: JSON.parse(String(r.lines_json)),
      }))
  : poems;
const ref = z.object({ poemId: z.string().max(64) });
export function recitations(db: DatabaseSync, child: string) {
  return db
    .prepare(
      "SELECT * FROM poem_recitations WHERE child_id=? ORDER BY created_at DESC,rowid DESC",
    )
    .all(child)
    .map((r) => ({
      id: String(r.id),
      poemId: String(r.poem_id),
      title: String(r.title),
      mode: String(r.mode),
      accuracy: Number(r.accuracy),
      hintsUsed: Number(r.hints_used),
      starsEarned: Number(r.stars_earned),
      createdAt: Number(r.created_at),
    }));
}
export function poemRoutes({ db, transaction, speech, authorize }: Services) {
  function list(child: string) {
    const profile = db
      .prepare("SELECT grade,term FROM children WHERE id=?")
      .get(child);
    if (!profile) throw new InputError("请选择孩子");
    return catalog.filter(
      (p) =>
        p.grade < Number(profile.grade) ||
        (p.grade === profile.grade &&
          (p.term === "上" || profile.term === "下")),
    );
  }
  function find(child: string | null, id: string) {
    if (!child) throw new InputError("请进入孩子端");
    const poem = list(child).find((p) => p.id === id);
    if (!poem) throw new InputError("请选择本学期或以前学过的古诗");
    return poem;
  }
  return new Hono<Env>()
    .get(
      "/api/poems",
      zValidator("query", z.object({ childId: z.string().uuid().optional() })),
      (c) => {
        const active = c.get("child"),
          query = c.req.valid("query").childId;
        if (active && query && query !== active)
          return c.json({ error: "无权查看其他档案" }, 403);
        const child = active || query;
        if (!child) throw new InputError("请选择孩子");
        const history = recitations(db, child);
        return c.json({
          poems: list(child).map((p) => {
            const records = history.filter((r) => r.poemId === p.id);
            return {
              ...p,
              latest: records[0] ?? null,
              bestAccuracy: records.reduce(
                (n, r) => Math.max(n, r.accuracy),
                0,
              ),
            };
          }),
        });
      },
    )
    .post(
      "/api/poems/check",
      zValidator("json", ref.extend({ spoken: z.string().max(2000) })),
      (c) => {
        const { poemId, spoken } = c.req.valid("json");
        return c.json(
          matchPoemRecitation(find(c.get("child"), poemId).lines, spoken),
        );
      },
    )
    .post(
      "/api/poems/speech",
      zValidator(
        "json",
        ref.extend({ lineIndex: z.number().int().nonnegative().optional() }),
      ),
      async (c) => {
        const { poemId, lineIndex } = c.req.valid("json");
        const child = c.get("child");
        const poem = find(child, poemId);
        const text =
          lineIndex === undefined ? poem.lines.join("") : poem.lines[lineIndex];
        if (!text) throw new InputError("请选择诗句");
        const audio = speech ? await speech(text).catch(() => null) : null;
        authorize(c.get("token"), child);
        if (!audio) return c.json({ fallbackText: text });
        return c.body(new Uint8Array(audio), 200, {
          "Content-Type": "audio/mpeg",
        });
      },
    )
    .post(
      "/api/poems/complete",
      zValidator(
        "json",
        ref.extend({
          id: z.string().uuid().optional(),
          mode: z.enum(["voice", "choice"]),
          accuracy: z.number().min(0).max(1),
          hintsUsed: z.number().int().nonnegative(),
          spoken: z.string().max(2000).optional(),
        }),
      ),
      (c) => {
        const child = c.get("child");
        if (!child) return c.json({ error: "请进入孩子端" }, 403);
        const input = c.req.valid("json");
        const poem = find(child, input.poemId);
        const accuracy =
          input.mode === "voice" && input.spoken !== undefined
            ? matchPoemRecitation(poem.lines, input.spoken).accuracy
            : input.accuracy;
        const passed = accuracy >= 0.85;
        const id = input.id ?? randomUUID();
        return c.json(
          transaction(() => {
            const prior = db
              .prepare(
                "SELECT * FROM poem_recitations WHERE id=? AND child_id=?",
              )
              .get(id, child);
            if (prior) {
              if (
                prior.poem_id !== poem.id ||
                prior.mode !== input.mode ||
                prior.accuracy !== accuracy ||
                prior.hints_used !== input.hintsUsed
              )
                throw new InputError("本次背诵已经提交");
              return { id, passed, starsEarned: Number(prior.stars_earned) };
            }
            const now = Date.now();
            const last = db
              .prepare(
                "SELECT max(created_at) at FROM poem_recitations WHERE child_id=? AND poem_id=? AND stars_earned>0",
              )
              .get(child, poem.id)?.at;
            const starsEarned = !passed
              ? 0
              : last == null
                ? 2
                : dayOf(Number(last)) === dayOf(now)
                  ? 0
                  : 1;
            db.prepare(
              "INSERT INTO poem_recitations(id,child_id,poem_id,title,mode,accuracy,hints_used,stars_earned,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
            ).run(
              id,
              child,
              poem.id,
              poem.title,
              input.mode,
              accuracy,
              input.hintsUsed,
              starsEarned,
              now,
            );
            if (starsEarned)
              db.prepare(
                "UPDATE children SET stars_count=stars_count+? WHERE id=?",
              ).run(starsEarned, child);
            if (passed)
              enqueueReflection(db, child, {
                topic: "cn.poem." + poem.id,
                correct: true,
                label: "背诵古诗《" + poem.title + "》",
                ref: "poem:" + id,
              });
            return { id, passed, starsEarned };
          }),
        );
      },
    );
}
