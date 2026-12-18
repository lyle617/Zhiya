import {
  EMBEDDING_DIMS,
  LOCAL_MODEL,
  reindexDb,
  readMeta,
} from "@zhiya/data-packs";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import { seed, type Services } from "../context.ts";
import { seal, routeSchema, taskKeys } from "../ai/router.ts";
import { InputError } from "@zhiya/shared";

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
function silentWav() {
  const bytes = Buffer.alloc(44 + 9600);
  bytes.write("RIFF");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WAVEfmt ", 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(16000, 24);
  bytes.writeUInt32LE(32000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write("data", 36);
  bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes;
}
export function ops(ctx: Services) {
  const { provider, db } = ctx;
  const telemetry = () => ({
    ...provider.telemetry(),
    seedIndex: readMeta(seed.db),
    index: {
      ...readMeta(db),
      expected: provider.settings("embedding").model_id || LOCAL_MODEL,
    },
  });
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
      const { taskKey } = c.req.valid("json");
      if (taskKey === "asr")
        await provider.transcribeAudio(silentWav(), "audio/wav");
      else if (taskKey === "embedding") {
        const result = await provider.embedText("小学生语义检索测试");
        if (
          result.model === LOCAL_MODEL ||
          result.vector.length !== EMBEDDING_DIMS
        )
          throw new InputError("云端向量服务不可用");
      } else await provider.ask(taskKey, "只回答 OK", {});
      ctx.authorize(c.get("token"), null);
      return c.json({ ok: true, latency_ms: Date.now() - now });
    })
    .post("/api/admin/kb/reindex", async (c) => {
      const model = provider.settings("embedding").model_id || LOCAL_MODEL;
      try {
        const result = await reindexDb(
          db,
          ctx.native,
          model,
          provider.embedText,
          () => {
            ctx.authorize(c.get("token"), null);
            if (
              (provider.settings("embedding").model_id || LOCAL_MODEL) !== model
            )
              throw Error();
          },
        );
        return c.json(result);
      } catch {
        throw new InputError(
          "重建失败，请检查向量服务与额度后重试。原索引已保留。",
        );
      }
    })
    .get("/api/admin/telemetry", (c) => c.json(telemetry()))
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
        return c.json(telemetry());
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
