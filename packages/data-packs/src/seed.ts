import poems from "./poems.json" with { type: "json" };
export { poems };
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { randomUUID, createHash } from "node:crypto";
import {
  existsSync,
  renameSync,
  rmSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { readPack } from "../../../practice/resources.mjs";
import playbooks from "./playbooks.json" with { type: "json" };
import edges from "./edges.json" with { type: "json" };
import { indexChunk, initIndex } from "./vectors.ts";
import {
  LOCAL_MODEL,
  GOOGLE_URL,
  EMBEDDING_DIMS,
  embed,
  embedWithApi,
  embeddingConfig,
  type EmbeddingConfig,
} from "./embedding.ts";

function material(source?: string) {
  const pack = readPack(source);
  const chunks: {
    id: string;
    track: string;
    subject: string;
    min: number;
    max: number;
    node: string;
    title: string;
    content: string;
  }[] = [];
  for (const u of pack.units) {
    if (u.extension) continue;
    const base = {
      node: u.id,
      subject: u.subject,
      min: u.grade,
      max: u.grade,
      title: u.title,
    };
    chunks.push({
      ...base,
      id: u.id,
      track: "curriculum",
      content: [u.section, u.goal, ...(u.terms || [])].join(" "),
    });
    chunks.push({
      ...base,
      id: "method:" + u.id,
      track: "pedagogy_playbook",
      content: u.method || u.goal || u.title,
    });
    for (const q of u.items)
      chunks.push({
        ...base,
        id: u.id + ":" + q.key,
        track: "seed_question",
        content: q.stem,
      });
  }
  for (const b of playbooks)
    chunks.push({
      id: b.id,
      track: "pedagogy_playbook",
      subject: b.subject,
      min: b.grade_min,
      max: b.grade_max,
      node: b.node_ids[0],
      title: b.title,
      content: b.content,
    });
  return { pack, chunks };
}
function writeSeed(
  target: string,
  { pack, chunks }: ReturnType<typeof material>,
  model: string,
  vectors?: Int8Array[],
) {
  mkdirSync(dirname(target), { recursive: true });
  const tmp = target + "." + randomUUID();
  const db = new DatabaseSync(tmp, { allowExtension: true });
  try {
    db.exec(`CREATE TABLE knowledge_nodes(id TEXT PRIMARY KEY,subject TEXT,grade INTEGER,semester TEXT,title TEXT,meta_json TEXT);
 CREATE TABLE poems(id TEXT PRIMARY KEY, grade INTEGER, term TEXT, title TEXT, author TEXT, dynasty TEXT, lines_json TEXT);
 CREATE TABLE knowledge_edges(from_node_id TEXT,to_node_id TEXT,relation TEXT,PRIMARY KEY(from_node_id,to_node_id));
 CREATE TABLE playbook_nodes(node_id TEXT,playbook_id TEXT,PRIMARY KEY(node_id,playbook_id));
 CREATE TABLE seed_questions(id TEXT PRIMARY KEY,node_id TEXT,stem_text TEXT,payload_json TEXT);
 CREATE TABLE kb_chunks(rowid INTEGER PRIMARY KEY,id TEXT UNIQUE,kb_track TEXT,subject TEXT,grade_min INTEGER,grade_max INTEGER,node_id TEXT,title TEXT,content TEXT);
 CREATE INDEX seed_grade ON kb_chunks(grade_min,grade_max,node_id);`);
    const { native } = initIndex(db, false, {
      embedding_model: model,
      embedding_dims: EMBEDDING_DIMS,
    });
    db.exec("BEGIN");
    db.prepare("INSERT INTO kb_meta VALUES('pack_version',?),('kind',?)").run(
      pack.sha256,
      pack.kind,
    );
    const poem = db.prepare("INSERT INTO poems VALUES(?,?,?,?,?,?,?)");
    for (const p of poems)
      poem.run(
        p.id,
        p.grade,
        p.term,
        p.title,
        p.author,
        p.dynasty,
        JSON.stringify(p.lines),
      );
    const question = db.prepare("INSERT INTO seed_questions VALUES(?,?,?,?)");
    for (const u of pack.units) {
      db.prepare("INSERT INTO knowledge_nodes VALUES(?,?,?,?,?,?)").run(
        u.id,
        u.subject,
        u.grade,
        u.term,
        u.title,
        JSON.stringify(u),
      );
      if (!u.extension)
        for (const q of u.items)
          question.run(u.id + ":" + q.key, u.id, q.stem, JSON.stringify(q));
    }
    for (const b of playbooks)
      for (const node of b.node_ids)
        db.prepare("INSERT INTO playbook_nodes VALUES(?,?)").run(node, b.id);
    for (const e of edges)
      db.prepare("INSERT INTO knowledge_edges VALUES(?,?,?)").run(
        e.from_node_id,
        e.to_node_id,
        e.relation,
      );
    const insert = db.prepare(
      "INSERT INTO kb_chunks(id,kb_track,subject,grade_min,grade_max,node_id,title,content) VALUES(?,?,?,?,?,?,?,?)",
    );
    chunks.forEach((r, i) => {
      const row = insert.run(
        r.id,
        r.track,
        r.subject,
        r.min,
        r.max,
        r.node,
        r.title,
        r.content,
      );
      indexChunk(
        db,
        native,
        row.lastInsertRowid,
        r.title,
        r.content,
        vectors ? vectors[i] : embed(r.title + " " + r.content),
      );
    });
    db.exec("COMMIT");
    db.close();
    renameSync(tmp, target);
    return {
      target,
      native,
      model,
      dims: EMBEDDING_DIMS,
      total: chunks.length,
    };
  } finally {
    if (db.isOpen) db.close();
    rmSync(tmp, { force: true });
  }
}
type Options = {
  source?: string;
  config?: EmbeddingConfig | null;
  concurrency?: number;
};
export async function buildSeed(
  target: string,
  options: Options | string = {},
) {
  const opts = typeof options === "string" ? { source: options } : options;
  const data = material(opts.source);
  const config =
    opts.config === undefined ? embeddingConfig(process.env) : opts.config;
  const model = config?.model ?? LOCAL_MODEL;
  const total = data.chunks.length;
  let hits = 0,
    computed = 0;
  const report = () =>
    console.log(
      `分片 ${total}，缓存命中 ${hits}，云端新算 ${computed}，模型 ${model}，${EMBEDDING_DIMS} 维`,
    );
  if (!config) {
    console.log(
      "本地离线建库。设置 GEMINI_API_KEY 后运行 pnpm pack:build 可升级到 gemini-embedding-2。",
    );
    report();
    return { ...writeSeed(target, data, model), hits, computed };
  }
  mkdirSync(dirname(target), { recursive: true });
  const cloud = { ...config, dims: EMBEDDING_DIMS };
  const file = join(dirname(target), ".embedding-cache.json");
  const cache: Record<string, string> = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  const vectors: Int8Array[] = [];
  const jobs = new Map<string, Promise<Int8Array>>();
  let cursor = 0,
    failed = false;
  function persist() {
    const tmp = file + "." + randomUUID();
    writeFileSync(tmp, JSON.stringify(cache), { mode: 0o600 });
    renameSync(tmp, file);
  }
  const rpm = Number(
    process.env.EMBEDDING_RPM ||
      (cloud.baseUrl.replace(/\/+$/, "") === GOOGLE_URL.slice(0, -1) ? 95 : 0),
  );
  if (!Number.isFinite(rpm) || rpm < 0)
    throw Error("EMBEDDING_RPM 必须是非负数");
  let nextRequest = 0;
  async function request(text: string) {
    if (rpm) {
      const at = Math.max(Date.now(), nextRequest);
      nextRequest = at + Math.ceil(60000 / rpm);
      await delay(at - Date.now());
    }
    return embedWithApi(text, cloud);
  }
  async function worker() {
    while (!failed && cursor < total) {
      const i = cursor++;
      const { title, content } = data.chunks[i];
      const text = title + " " + content;
      const key = [
        model,
        EMBEDDING_DIMS,
        createHash("sha256").update(text).digest("hex"),
      ].join(":");
      const bytes = cache[key] && Buffer.from(cache[key], "base64");
      if (bytes && bytes.length === EMBEDDING_DIMS) {
        vectors[i] = new Int8Array(bytes);
        hits++;
        continue;
      }
      let job = jobs.get(key);
      if (!job) {
        job = request(text).then((vector) => {
          cache[key] = Buffer.from(vector).toString("base64");
          computed++;
          if (computed % 50 === 0) {
            persist();
            report();
          }
          return vector;
        });
        jobs.set(key, job);
      } else hits++;
      try {
        vectors[i] = await job;
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  }
  report();
  const concurrency = opts.concurrency ?? 4;
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 16)
    throw Error("并发数应在 1 至 16 之间");
  const workers = Array.from({ length: concurrency }, worker);
  const results = await Promise.allSettled(workers);
  persist();
  report();
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
  return { ...writeSeed(target, data, model, vectors), hits, computed };
}
export function seedAt(file: string, source?: string) {
  if (!existsSync(file)) writeSeed(file, material(source), LOCAL_MODEL);
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: true });
  return { db, ...initIndex(db, true) };
}
