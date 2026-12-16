import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import playbooks from "./playbooks.json" with { type: "json" };
import { readPack } from "../../../practice/resources.mjs";

const metadata = {
  embedding_model: "zhiya-local-ngram-v1",
  embedding_dims: "512",
  quantization: "int8",
};
export function embed(input: string) {
  const x = input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\d]/gu, "");
  const values = new Float64Array(512);
  for (let i = 0; i < x.length; i++) {
    let hash = 2166136261;
    for (let k = 0; k < 3 && i + k < x.length; k++) {
      hash = Math.imul(hash ^ x.charCodeAt(i + k), 16777619);
      values[hash & 511] += (hash & 512 ? -1 : 1) * (k + 1);
    }
  }
  const norm = Math.hypot(...values) || 1;
  return Int8Array.from(values, (v) => Math.round((v * 127) / norm));
}
export function initIndex(db: DatabaseSync, readonly = false) {
  if (!readonly) {
    db.exec(`CREATE TABLE IF NOT EXISTS kb_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS kb_embeddings(id INTEGER PRIMARY KEY,embedding BLOB NOT NULL);
 CREATE VIRTUAL TABLE IF NOT EXISTS kb_fts USING fts5(title,content,content='kb_chunks',content_rowid='rowid',tokenize='trigram');`);
    for (const [k, v] of Object.entries(metadata))
      db.prepare("INSERT OR IGNORE INTO kb_meta VALUES(?,?)").run(k, v);
  }
  for (const [k, v] of Object.entries(metadata))
    if (db.prepare("SELECT value FROM kb_meta WHERE key=?").get(k)?.value !== v)
      throw Error("知识库向量版本不一致，请重建索引");
  try {
    if (process.env.ZHIYA_DISABLE_VEC === "1") throw Error();
    const vec: typeof import("sqlite-vec") = createRequire(import.meta.url)(
      "sqlite-vec",
    );
    vec.load(db);
    if (!readonly)
      db.exec(
        "CREATE VIRTUAL TABLE IF NOT EXISTS kb_vec USING vec0(embedding int8[512] distance_metric=cosine)",
      );
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='kb_vec'").get())
      throw Error();
    if (!readonly) {
      const insert = db.prepare(
        "INSERT INTO kb_vec(rowid,embedding) VALUES(?,vec_int8(?))",
      );
      for (const r of db
        .prepare(
          "SELECT id,embedding FROM kb_embeddings WHERE id NOT IN (SELECT rowid FROM kb_vec)",
        )
        .all())
        insert.run(BigInt(Number(r.id)), r.embedding);
    }
    return true;
  } catch {
    console.warn("sqlite-vec 当前不可用，已降级为 Node 512 维 int8 余弦扫描。");
    return false;
  } finally {
    db.enableLoadExtension(false);
  }
}
export function indexChunk(
  db: DatabaseSync,
  native: boolean,
  id: number | bigint,
  title: string,
  content: string,
) {
  const bytes = Buffer.from(embed(title + " " + content).buffer);
  db.prepare("INSERT INTO kb_fts(rowid,title,content) VALUES(?,?,?)").run(
    id,
    title,
    content,
  );
  db.prepare("INSERT INTO kb_embeddings VALUES(?,?)").run(id, bytes);
  if (native)
    db.prepare("INSERT INTO kb_vec(rowid,embedding) VALUES(?,vec_int8(?))").run(
      BigInt(id),
      bytes,
    );
}
export function buildSeed(target: string, source?: string) {
  const pack = readPack(source);
  mkdirSync(dirname(target), { recursive: true });
  const tmp = target + "." + randomUUID();
  const db = new DatabaseSync(tmp, { allowExtension: true });
  try {
    db.exec(`CREATE TABLE knowledge_nodes(id TEXT PRIMARY KEY,subject TEXT,grade INTEGER,semester TEXT,title TEXT,meta_json TEXT);
 CREATE TABLE seed_questions(id TEXT PRIMARY KEY,node_id TEXT,stem_text TEXT,payload_json TEXT);
 CREATE TABLE kb_chunks(rowid INTEGER PRIMARY KEY,id TEXT UNIQUE,kb_track TEXT,subject TEXT,grade_min INTEGER,grade_max INTEGER,node_id TEXT,title TEXT,content TEXT);
 CREATE INDEX seed_grade ON kb_chunks(grade_min,grade_max,node_id);`);
    const native = initIndex(db);
    db.exec("BEGIN");
    db.prepare("INSERT INTO kb_meta VALUES('pack_version',?),('kind',?)").run(
      pack.sha256,
      pack.kind,
    );
    const insert = db.prepare(
      "INSERT INTO kb_chunks(id,kb_track,subject,grade_min,grade_max,node_id,title,content) VALUES(?,?,?,?,?,?,?,?)",
    );
    function put(
      id: string,
      track: string,
      subject: string,
      grade: number,
      node: string,
      title: string,
      content: string,
    ) {
      const row = insert.run(
        id,
        track,
        subject,
        grade || 1,
        grade || 6,
        node,
        title,
        content,
      );
      indexChunk(db, native, row.lastInsertRowid, title, content);
    }
    for (const u of pack.units) {
      db.prepare("INSERT INTO knowledge_nodes VALUES(?,?,?,?,?,?)").run(
        u.id,
        u.subject,
        u.grade,
        u.term,
        u.title,
        JSON.stringify(u),
      );
      if (u.extension) continue;
      put(
        u.id,
        "curriculum",
        u.subject,
        u.grade,
        u.id,
        u.title,
        [u.section, u.goal, ...(u.terms || [])].join(" "),
      );
      put(
        "method:" + u.id,
        "pedagogy_playbook",
        u.subject,
        u.grade,
        u.id,
        u.title,
        u.method || u.goal || u.title,
      );
      for (const q of u.items) {
        const id = u.id + ":" + q.key;
        db.prepare("INSERT INTO seed_questions VALUES(?,?,?,?)").run(
          id,
          u.id,
          q.stem,
          JSON.stringify(q),
        );
        put(id, "seed_question", u.subject, u.grade, u.id, u.title, q.stem);
      }
    }
    for (const [subject, title, content] of playbooks)
      put("play:" + title, "pedagogy_playbook", subject, 0, "", title, content);
    db.exec("COMMIT");
    db.close();
    renameSync(tmp, target);
    return { native, target };
  } finally {
    if (db.isOpen) db.close();
    rmSync(tmp, { force: true });
  }
}
export function seedAt(file: string, source?: string) {
  if (!existsSync(file)) buildSeed(file, source);
  const db = new DatabaseSync(file, { readOnly: true, allowExtension: true });
  const native = initIndex(db, true);
  return { db, native };
}
