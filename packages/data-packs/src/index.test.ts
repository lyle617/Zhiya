import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { sampleBank } from "../../../practice/sample.mjs";
import { encodePack } from "../../../practice/resources.mjs";
import {
  buildSeed,
  seedAt,
  embed,
  initIndex,
  LOCAL_MODEL,
  GOOGLE_MODEL,
  readMeta,
  reindexDb,
  quantizeInt8,
  embeddingConfig,
} from "./index.ts";
import playbooks from "./playbooks.json" with { type: "json" };
test("本地 768 维量化与旧版本锁原地升级", async (t) => {
  assert.equal(embeddingConfig({}), undefined);
  assert.deepEqual([...quantizeInt8([3, 4, 888], 2)], [76, 102]);
  assert.equal(embed("数学").length, 768);
  const db = new DatabaseSync(":memory:", { allowExtension: true });
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE kb_chunks(rowid INTEGER PRIMARY KEY,title TEXT,content TEXT); INSERT INTO kb_chunks VALUES(1,'课文','山水');CREATE TABLE kb_meta(key TEXT PRIMARY KEY,value TEXT);INSERT INTO kb_meta VALUES('embedding_dims','512'),('embedding_model','zhiya-local-ngram-v1')",
  );
  const status = initIndex(db);
  assert.equal(status.needsReindex, true);
  assert.equal(status.embedding_dims, 512);
  await reindexDb(db, status.native, LOCAL_MODEL, async (text) => ({
    model: LOCAL_MODEL,
    vector: embed(text),
  }));
  assert.equal(readMeta(db).embedding_dims, 768);
  assert.equal(
    db.prepare("SELECT length(embedding) n FROM kb_embeddings").get()?.n,
    768,
  );
});
test("单字符串请求、400 兼容、429/503 退避、缓存复用与离线种子库", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "zhiya-vec-"));
  const source = join(dir, "sample.json"),
    target = join(dir, "seed.db");
  writeFileSync(source, encodePack("sample", sampleBank()));
  const texts = new Set<string>();
  let calls = 0;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const item = JSON.parse(body);
    assert.equal(req.url, "/embeddings");
    assert.equal(typeof item.input, "string");
    assert.equal(item.model, GOOGLE_MODEL);
    texts.add(item.input);
    calls++;
    if (calls === 1) {
      assert.equal(item.dimensions, 768);
      res.writeHead(400);
      res.end("Unsupported dimensions");
      return;
    }
    if (calls === 2 || calls === 3) {
      assert.equal(item.dimensions, undefined);
      res.writeHead(calls === 2 ? 429 : 503);
      res.end();
      return;
    }
    if (calls === 4) assert.equal(item.dimensions, undefined);
    if (calls === 5) {
      res.writeHead(402);
      res.end();
      return;
    }
    res.end(JSON.stringify({ data: [{ embedding: Array(1024).fill(0.25) }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
    server.closeAllConnections();
    rmSync(dir, { recursive: true, force: true });
  });
  const config = {
    baseUrl:
      "http://127.0.0.1:" + (server.address() as { port: number }).port + "/",
    model: GOOGLE_MODEL,
    apiKey: "mock",
  };
  await buildSeed(target, { source, config: null });
  await assert.rejects(
    buildSeed(target, { source, config, concurrency: 1 }),
    /402/,
  );
  const original = seedAt(target);
  assert.equal(readMeta(original.db).embedding_model, LOCAL_MODEL);
  original.db.close();
  const first = await buildSeed(target, { source, config, concurrency: 1 });
  assert.ok(first.hits >= 1);
  assert.equal(first.computed + 5, calls);
  const second = await buildSeed(target, { source, config });
  assert.equal(second.computed, 0);
  assert.equal(second.hits, first.total);
  const cache = JSON.parse(
    readFileSync(join(dir, ".embedding-cache.json"), "utf8"),
  );
  for (const text of texts)
    assert.ok(
      cache[
        GOOGLE_MODEL + ":768:" + createHash("sha256").update(text).digest("hex")
      ],
    );
  const cloud = seedAt(target);
  assert.equal(readMeta(cloud.db).embedding_model, GOOGLE_MODEL);
  assert.equal(
    cloud.db.prepare("SELECT min(length(embedding)) n FROM kb_embeddings").get()
      ?.n,
    768,
  );
  cloud.db.close();
  await buildSeed(target, { source, config: null });
  const local = seedAt(target);
  assert.equal(readMeta(local.db).embedding_model, LOCAL_MODEL);
  assert.ok(playbooks.filter((b) => b.subject === "数学").length >= 18);
  assert.ok(playbooks.filter((b) => b.subject === "语文").length >= 14);
  assert.equal(
    local.db
      .prepare("SELECT count(*) n FROM kb_chunks WHERE id LIKE 'play:%'")
      .get()?.n,
    playbooks.length,
  );
  assert.ok(local.db.prepare("SELECT 1 FROM knowledge_edges").get());
  assert.equal(
    local.db
      .prepare(
        `WITH RECURSIVE paths(a,b) AS (SELECT from_node_id,to_node_id FROM knowledge_edges UNION SELECT a,e.to_node_id FROM paths JOIN knowledge_edges e ON e.from_node_id=paths.b) SELECT 1 FROM paths WHERE a=b`,
      )
      .get(),
    undefined,
  );
  local.db.close();
});

test("长期路由密文可在重启后使用，地址变化时拒绝解密", async (t) => {
  const { savedEmbedding } = await import("./runtime.ts");
  const { createCipheriv, scryptSync, randomBytes } =
    await import("node:crypto");
  const dir = mkdtempSync(join(tmpdir(), "zhiya-route-"));
  const original = process.env.MASTER_SECRET;
  t.after(() => {
    if (original === undefined) delete process.env.MASTER_SECRET;
    else process.env.MASTER_SECRET = original;
    rmSync(dir, { recursive: true, force: true });
  });
  const file = join(dir, "family.db");
  const secret = randomBytes(32).toString("hex");
  process.env.MASTER_SECRET = secret;
  const salt = randomBytes(16),
    iv = randomBytes(12);
  const cipher = createCipheriv(
    "aes-256-gcm",
    scryptSync(secret, salt, 32),
    iv,
  );
  const url = "https://example.invalid/v1";
  cipher.setAAD(Buffer.from("embedding|" + url));
  const encrypted = Buffer.concat([cipher.update("fake"), cipher.final()]);
  const bytes = Buffer.concat([salt, iv, cipher.getAuthTag(), encrypted]);
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec(
    "CREATE TABLE ai_route_configs(task_key,model_id,base_url,encrypted_api_key,timeout_ms)",
  );
  db.prepare("INSERT INTO ai_route_configs VALUES('embedding',?,?,?,5000)").run(
    GOOGLE_MODEL,
    url,
    bytes.toString("base64"),
  );
  assert.equal(savedEmbedding(file)?.apiKey, "fake");
  db.exec("UPDATE ai_route_configs SET base_url='https://other.invalid'");
  assert.throws(() => savedEmbedding(file));
});

test("每日配额耗尽时保留断点并停止重试", async (t) => {
  const { embedWithApi } = await import("./embedding.ts");
  const fetcher = t.mock.method(globalThis, "fetch", async () =>
    Response.json(
      {
        error: {
          details: [
            {
              violations: [
                {
                  quotaId:
                    "EmbedContentRequestsPerDayPerProjectPerModel-FreeTier",
                },
              ],
            },
          ],
        },
      },
      { status: 429 },
    ),
  );
  await assert.rejects(
    embedWithApi("数学", {
      apiKey: "mock",
      baseUrl: "https://example.invalid",
      model: GOOGLE_MODEL,
    }),
    /日额度/,
  );
  assert.equal(fetcher.mock.callCount(), 1);
});

test("日配额自动跳过，重复密钥去重，分钟限额保持当前密钥", async (t) => {
  const { embedWithApi } = await import("./embedding.ts");
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (_url: string, init: RequestInit) => {
      const auth = new Headers(init.headers).get("Authorization")!;
      calls.push(auth);
      if (auth === "Bearer full")
        return Response.json(
          {
            error: {
              details: [
                { violations: [{ quotaId: "TokensPerDay" }] },
                { retryDelay: "300s" },
              ],
            },
          },
          { status: 429 },
        );
      if (auth === "Bearer denied") return new Response(null, { status: 403 });
      if (calls.length === 3)
        return Response.json(
          {
            error: {
              details: [{ violations: [{ quotaId: "RequestsPerMinute" }] }],
            },
          },
          { status: 429 },
        );
      return Response.json({ data: [{ embedding: Array(768).fill(1) }] });
    },
  );
  const config = {
    apiKey: "full,full,denied\nspare",
    baseUrl: "https://test.invalid",
    model: GOOGLE_MODEL,
  };
  for (let i = 0; i < 2; i++)
    assert.equal((await embedWithApi("进位", config)).length, 768);
  assert.deepEqual(calls, [
    "Bearer full",
    "Bearer denied",
    "Bearer spare",
    "Bearer spare",
    "Bearer spare",
  ]);
});

test("Gemini 反代地址与通用向量路由独立解析", () => {
  const env = {
    GEMINI_API_KEY: "test",
    GEMINI_BASE_URL: "https://gemini.invalid",
    EMBEDDING_BASE_URL: "https://other.invalid",
  };
  assert.equal(embeddingConfig(env)?.baseUrl, env.GEMINI_BASE_URL);
  assert.equal(
    embeddingConfig({ ...env, EMBEDDING_API_KEY: "other" })?.baseUrl,
    env.EMBEDDING_BASE_URL,
  );
});
