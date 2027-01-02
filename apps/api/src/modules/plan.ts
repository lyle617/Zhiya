import { compile } from "./profiles.ts";
import { termsFor } from "./kb.ts";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import { courses, units, dateKey, type Services } from "../context.ts";
import { InputError } from "@zhiya/shared";
import { registry } from "@zhiya/practice-plugins";
import { fingerprint } from "../questions.ts";
import { generateSet } from "./games.ts";
import { plan, drillNames } from "@zhiya/shared";
type Child = { interests: string; id: string; grade: number; term: string };
import { publicItem, generate } from "../questions.ts";
import { dictationItem } from "../growth.ts";
export function planRoutes({ db, tasks, provider, authorize }: Services) {
  return new Hono<Env>()
    .post("/api/plan", zValidator("json", plan), async (c) => {
      const data = c.req.valid("json");
      const request = JSON.stringify(data);
      function replay() {
        const saved = db
          .prepare("SELECT request,task_ids FROM plans WHERE id=?")
          .get(data.key);
        if (!saved) return;
        if (saved.request !== request)
          return c.json({ error: "清单已变化" }, 409);
        const taskIds: string[] = JSON.parse(String(saved.task_ids));
        return c.json({ ok: true, taskIds });
      }
      const previous = replay();
      if (previous) return previous;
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
        if (item.kind === "interactive_drill") {
          const type = item.pluginType ?? "math.calc_choice";
          const plugin = registry.get(type)!;
          const gameMode =
            item.gameMode ??
            (p.interests?.includes("太空")
              ? "space_launch"
              : p.interests?.includes("钓鱼")
                ? "fishing"
                : p.interests?.includes("恐龙")
                  ? "dino_bridge"
                  : p.interests?.includes("乐高")
                    ? "lego_tower"
                    : "dino_bridge");
          const lesson = courses.find(
            (u) =>
              u.id === item.unit &&
              u.grade === p.grade &&
              u.term === p.term &&
              u.subject === plugin.subject,
          );
          const seed = Number.parseInt(fingerprint(data.key).slice(0, 6), 16);
          const items = generateSet(db, p.id, p, {
            type,
            seed,
            count: item.count,
            unit: lesson?.id,
          }).map((q) => {
            return {
              ...q,
              pluginType: type,
              gameMode,
              subject: plugin.subject,
              type: "选择",
              unit: lesson?.id ?? type,
              key: fingerprint(q.stem),
              source: "互动闯关",
              explanation:
                plugin.subject === "语文"
                  ? "逐字拼读，再检查声调。"
                  : "先看运算符号，再检查计算过程。",
            };
          });
          ready.push({
            id: randomUUID(),
            kind: item.kind,
            title: drillNames[type],
            items: JSON.stringify(items),
          });
          continue;
        }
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
          const words = termsFor(db, p.id, u);
          if (words.length < item.count)
            throw new InputError("本课可听写字词不足。");
          questions = words
            .slice(0, item.count)
            .map((word: string, i: number) => dictationItem(u.id, word, i));
        } else {
          questions = await generate(
            { ...item, scene, sourceMode: item.mode },
            history,
            provider.available("variant_gen")
              ? (role: string, data: Record<string, unknown>) => {
                  if (role !== "generate") return provider.call(role, data);
                  const profile = compile(db, p.id, u.subject);
                  return provider.call(role, {
                    ...data,
                    interests: profile.interests,
                    recentErrors: profile.errors,
                  });
                }
              : undefined,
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
      const taskIds = ready.map((task) => task.id);
      db.exec("BEGIN IMMEDIATE");
      try {
        const concurrent = replay();
        if (concurrent) {
          db.exec("ROLLBACK");
          return concurrent;
        }
        db.prepare(
          "INSERT INTO plans(id, request, task_ids) VALUES(?,?,?)",
        ).run(data.key, request, JSON.stringify(taskIds));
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
      return c.json({ ok: true, taskIds });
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
            return u.subject === "语文" && termsFor(db, child, u).length >= 3;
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
            ? termsFor(db, child, unit)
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
          JSON.stringify(
            items.map((item: object) => ({ ...item, self: true })),
          ),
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
          .prepare(
            `DELETE FROM tasks
            WHERE id=? AND progress='[]'
              AND NOT EXISTS (SELECT 1 FROM paper_dictation WHERE task_id=tasks.id)
              AND NOT EXISTS (
                SELECT 1 FROM generated_papers p
                WHERE p.id=tasks.id AND p.status IN ('partial','graded')
              )
              AND NOT EXISTS (
                SELECT 1 FROM drill_games g, json_each(g.cards_json) card
                WHERE g.task_id=tasks.id AND g.child_id=tasks.child
                  AND json_extract(card.value, '$.first') IS NOT NULL
              )`,
          )
          .run(c.req.valid("json").task);
        if (!result.changes) {
          const archived = db
            .prepare(
              "SELECT 1 FROM generated_papers WHERE id=? AND status IN ('partial','graded')",
            )
            .get(c.req.valid("json").task);
          if (archived) throw new InputError("纸卷已有归档记录，无法撤回。");
          throw new InputError("孩子已经开始，请刷新查看。");
        }
        return c.json({ ok: true });
      },
    );
}
