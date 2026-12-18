import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { questionRef } from "@zhiya/shared";
import type { Agent } from "@earendil-works/pi-agent-core";
import type { Env } from "../middleware/auth.ts";
import { dateKey, courses, type Services } from "../context.ts";
import { InputError } from "@zhiya/shared";
import { fingerprint } from "../questions.ts";
import { tutorTurn, variant } from "../ai/tutor-agent.ts";

type Anchor = { task: string; index: number; extra?: string };
const cutoff = () => new Date(Date.now() - 7 * 86400000).toISOString();
const stopInput = z.object({
  runId: z.string().uuid().optional(),
  rendered: z.string().max(1000).optional(),
});
export function sessions(ctx: Services) {
  const { db, getTask } = ctx;
  const active = new Map<
    string,
    { id: string; stop: (visible?: string) => void }
  >();
  function lookup(sid: string, child: string | null) {
    if (!child) throw new InputError("请先进入孩子端");
    const row = db
      .prepare(
        "SELECT * FROM tutor_sessions WHERE id=? AND child_id=? AND updated_at>=?",
      )
      .get(sid, child, cutoff());
    if (!row) throw new InputError("请重新打开本题");
    return {
      anchor: JSON.parse(String(row.resume_anchor_json)) as Anchor,
      stage: Number(row.socratic_stage),
      rounds: Number(row.stuck_rounds),
    };
  }
  function message(
    sid: string,
    role: string,
    text: string,
    interrupted = false,
  ) {
    db.prepare(
      "INSERT INTO tutor_messages(id,session_id,role,content,interrupted) VALUES(?,?,?,?,?)",
    ).run(crypto.randomUUID(), sid, role, text, Number(interrupted));
  }
  function stop(
    sid: string,
    child: string | null,
    input: z.infer<typeof stopInput>,
    suspend = false,
  ) {
    lookup(sid, child);
    const current = active.get(sid);
    if (current && input.runId && current.id !== input.runId) return;
    current?.stop(input.rendered);
    if (suspend)
      db.prepare(
        "UPDATE tutor_sessions SET status='suspended',updated_at=? WHERE id=? AND child_id=?",
      ).run(new Date().toISOString(), sid, child);
  }
  const routes = new Hono<Env>()
    .post("/api/tutor/sessions", zValidator("json", questionRef), (c) => {
      const anchor = c.req.valid("json"),
        child = c.get("child");
      const task = getTask(anchor.task);
      if (
        !child ||
        !task ||
        task.child !== child ||
        !JSON.parse(task.items)[anchor.index] ||
        anchor.index > JSON.parse(task.progress).length
      )
        return c.json({ error: "请打开当前练习" }, 403);
      const existing = db
        .prepare(
          "SELECT id FROM tutor_sessions WHERE child_id=? AND updated_at>=? AND json_extract(resume_anchor_json,'$.task')=? AND json_extract(resume_anchor_json,'$.index')=? ORDER BY updated_at DESC LIMIT 1",
        )
        .get(child, cutoff(), anchor.task, anchor.index);
      const sid = String(existing?.id || crypto.randomUUID());
      if (!existing)
        db.prepare(
          "INSERT INTO tutor_sessions(id,child_id,mode,resume_anchor_json,updated_at) VALUES(?,?,'practice',?,?)",
        ).run(sid, child, JSON.stringify(anchor), new Date().toISOString());
      const messages = db
        .prepare(
          "SELECT role,content FROM tutor_messages WHERE session_id=? ORDER BY rowid DESC LIMIT 8",
        )
        .all(sid)
        .reverse()
        .map((m) => ({ role: String(m.role), text: String(m.content) }));
      const last = messages.findLast((m) => m.role === "assistant");
      return c.json({
        sid,
        messages,
        text: last?.text ?? "",
        ...lookup(sid, child),
      });
    })
    .post(
      "/api/tutor/sessions/:sid/interrupt",
      zValidator("json", stopInput),
      (c) => {
        stop(c.req.param("sid"), c.get("child"), c.req.valid("json"));
        return c.json({ ok: true });
      },
    )
    .post(
      "/api/tutor/sessions/:sid/suspend",
      zValidator("json", stopInput),
      (c) => {
        stop(c.req.param("sid"), c.get("child"), c.req.valid("json"), true);
        return c.json({ ok: true });
      },
    )
    .post(
      "/api/tutor/sessions/:sid/stream",
      zValidator(
        "json",
        z.object({
          runId: z.string().uuid(),
          prompt: z.string().trim().min(1).max(300),
          stuck: z.boolean().optional(),
          scratchImage: z
            .string()
            .max(2000000)
            .regex(/^data:image\/(jpeg|png);base64,[\w+/=]+$/)
            .optional(),
        }),
      ),
      (c) => {
        const sid = c.req.param("sid"),
          child = c.get("child")!;
        const input = c.req.valid("json");
        const session = lookup(sid, child);
        const { anchor } = session;
        const row = getTask(anchor.task);
        if (!row || row.child !== child) throw new InputError("练习已结束");
        const item = JSON.parse(row.items)[anchor.index];
        const attempt = JSON.parse(row.progress)[anchor.index];
        if (item.voice || attempt?.correct || attempt?.correction)
          throw new InputError("当前题无需辅导");
        const lesson = courses.find((u) => u.id === item.unit);
        if (!lesson) throw new InputError("请先选本册知识点");
        if (active.has(sid)) return c.json({ error: "请先打断当前辅导" }, 409);
        const retries = Number(
          db
            .prepare("SELECT count(*) n FROM retries WHERE task=? AND seq=?")
            .get(anchor.task, anchor.index)?.n,
        );
        const rounds = Math.max(
          retries,
          session.rounds + Number(input.stuck === true),
        );
        const stage =
          rounds >= 3
            ? 3
            : session.rounds || attempt || session.stage >= 2
              ? 2
              : 1;
        const history = db
          .prepare(
            "SELECT role,content FROM tutor_messages WHERE session_id=? ORDER BY rowid DESC LIMIT 6",
          )
          .all(sid)
          .reverse()
          .map((r) => r.role + "：" + r.content)
          .join("\n");
        const previous = db
          .prepare(
            "SELECT content FROM tutor_messages WHERE session_id=? AND role='assistant' ORDER BY rowid DESC LIMIT 1",
          )
          .get(sid);
        const control = new AbortController();
        let current: Agent | undefined,
          text = "",
          settled = false;
        const now = new Date().toISOString();
        db.prepare(
          "UPDATE tutor_sessions SET socratic_stage=?,stuck_rounds=?,status='active',updated_at=? WHERE id=?",
        ).run(stage, rounds, now, sid);
        db.prepare("INSERT OR IGNORE INTO hints VALUES(?,?)").run(
          anchor.task,
          anchor.index,
        );
        message(
          sid,
          "user",
          (input.scratchImage ? "[附竖式草稿] " : "") + input.prompt,
        );
        function interrupt(rendered?: string) {
          if (settled) return;
          settled = true;
          control.abort();
          current?.abort();
          if (active.get(sid)?.id === input.runId) active.delete(sid);
          message(
            sid,
            "assistant",
            rendered !== undefined && text.startsWith(rendered)
              ? rendered
              : text,
            true,
          );
        }
        active.set(sid, { id: input.runId, stop: interrupt });
        return streamSSE(c, async (stream) => {
          stream.onAbort(() => interrupt());
          const event = async (name: string, delta: string) =>
            stream.writeSSE({
              event: name,
              data: JSON.stringify({ runId: input.runId, text: delta }),
            });
          try {
            await tutorTurn(ctx, {
              child,
              sid,
              stage,
              item,
              lesson,
              history,
              previous: String(previous?.content || ""),
              prompt: input.prompt,
              scratchImage: input.scratchImage,
              signal: control.signal,
              bind: (a) => {
                current = a;
              },
              emit: async (delta) => {
                if (settled) return;
                ctx.authorize(c.get("token"), child);
                text += delta;
                await event("delta", delta);
              },
            });
            if (settled) return;
            ctx.transaction(() => {
              message(sid, "assistant", text);
              if (stage === 3 && !anchor.extra) {
                const q =
                  variant(item, lesson) ??
                  lesson.items.find(
                    (q: { stem: string }) => q.stem !== item.stem,
                  );
                if (q) {
                  anchor.extra = crypto.randomUUID();
                  db.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,?,?)").run(
                    anchor.extra,
                    child,
                    dateKey(),
                    "transfer",
                    lesson.title,
                    JSON.stringify([{ ...q, key: fingerprint(q.stem) }]),
                    "[]",
                    Date.now(),
                  );
                }
              }
              db.prepare(
                "UPDATE tutor_sessions SET resume_anchor_json=?,updated_at=? WHERE id=?",
              ).run(JSON.stringify(anchor), new Date().toISOString(), sid);
            });
            settled = true;
            await event("done", anchor.extra || "");
          } catch {
            if (!settled) {
              interrupt();
              await event("failed", "这次没有讲完，可以再试一次。");
            }
          } finally {
            if (active.get(sid)?.id === input.runId) active.delete(sid);
          }
        });
      },
    );
  return {
    routes,
    shutdown() {
      for (const run of active.values()) run.stop();
    },
  };
}
