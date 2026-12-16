import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import type { Services } from "../context.ts";
import { seal, routeSchema, taskKeys } from "../ai/router.ts";
import { InputError } from "../../../../practice/engine.mjs";

const task = z.object({ taskKey: z.enum(taskKeys) });
const digest = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");
export function snapshot({ db, uploads }: Pick<Services, "db" | "uploads">) {
  const secret = process.env.MASTER_SECRET;
  if (!secret) throw new InputError("请先设置 MASTER_SECRET。");
  const temp = mkdtempSync(join(tmpdir(), "zhiya-snapshot-"));
  try {
    const filename = join(temp, "family.db");
    db.prepare("VACUUM INTO ?").run(filename);
    function entry(name: string, path: string) {
      const bytes = readFileSync(path);
      return { name, sha256: digest(bytes), data: bytes.toString("base64") };
    }
    const files = [entry("family.db", filename)];
    for (const child of db.prepare("SELECT id FROM children").all()) {
      const dir = join(uploads.root, String(child.id));
      if (!/^[\w-]+$/.test(String(child.id))) continue;
      for (const file of readdirSync(uploads.root, { withFileTypes: true })
        .filter((f) => f.name === child.id && f.isDirectory())
        .flatMap(() => readdirSync(dir, { withFileTypes: true }))) {
        if (file.isFile() && !file.name.endsWith(".tmp"))
          files.push(
            entry(
              "uploads/" + child.id + "/" + file.name,
              join(dir, file.name),
            ),
          );
      }
    }
    const payload = gzipSync(
      Buffer.from(JSON.stringify({ version: 1, files })),
    );
    const data = seal(secret, payload, "zhiya-snapshot-v1");
    return { data, sha256: digest(data) };
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
export function ops(ctx: Services) {
  const { provider, db } = ctx;
  return new Hono<Env>()
    .get("/api/admin/ai-routes/:taskKey", zValidator("param", task), (c) =>
      c.json(provider.settings(c.req.valid("param").taskKey)),
    )
    .put(
      "/api/admin/ai-routes/:taskKey",
      zValidator("param", task),
      zValidator("json", routeSchema, (r, c) => {
        if (!r.success)
          return c.json({ error: "请检查服务地址、模型和超时。" }, 400);
      }),
      (c) =>
        c.json(
          provider.save(c.req.valid("param").taskKey, c.req.valid("json")),
        ),
    )
    .post("/api/admin/ai-routes/test", zValidator("json", task), async (c) => {
      const now = Date.now();
      await provider.ask(c.req.valid("json").taskKey, "只回答 OK", {});
      ctx.authorize(c.get("token"), null);
      return c.json({ ok: true, latency_ms: Date.now() - now });
    })
    .get("/api/admin/telemetry", (c) => c.json(provider.telemetry()))
    .put(
      "/api/admin/telemetry",
      zValidator(
        "json",
        z.object({
          calls: z.number().int().nonnegative(),
          tokens: z.number().int().nonnegative(),
        }),
      ),
      (c) => {
        db.prepare("INSERT OR REPLACE INTO setting VALUES('ai_limits',?)").run(
          JSON.stringify(c.req.valid("json")),
        );
        return c.json(provider.telemetry());
      },
    )
    .post("/api/admin/backup/snapshot", (c) => {
      const { data, sha256 } = snapshot(ctx);
      return c.body(new Uint8Array(data), 200, {
        "Content-Type": "application/octet-stream",
        "Content-Disposition":
          "attachment; filename=zhiya-family-" + sha256 + ".zbak",
        "X-SHA256": sha256,
      });
    });
}
