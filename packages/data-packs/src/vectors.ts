import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { LOCAL_MODEL, EMBEDDING_DIMS } from "./embedding.ts";

export const localMeta = {
  embedding_model: LOCAL_MODEL,
  embedding_dims: EMBEDDING_DIMS,
};
export type Meta = typeof localMeta;
export function readMeta(db: DatabaseSync): Meta {
  const meta = Object.fromEntries(
    db
      .prepare("SELECT key,value FROM kb_meta")
      .all()
      .map((r) => [String(r.key), String(r.value)]),
  );
  return {
    embedding_model: meta.embedding_model,
    embedding_dims: Number(meta.embedding_dims),
  };
}
function ensureVec(db: DatabaseSync, dims: number) {
  if (!Number.isInteger(dims) || dims < 1 || dims > 16384)
    throw Error("向量维度无效");
  db.exec(
    "CREATE VIRTUAL TABLE IF NOT EXISTS kb_vec USING vec0(embedding int8[" +
      dims +
      "] distance_metric=cosine)",
  );
}
export function initIndex(
  db: DatabaseSync,
  readonly = false,
  expectedMeta: Meta = localMeta,
) {
  if (!readonly) {
    db.exec(`CREATE TABLE IF NOT EXISTS kb_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS kb_embeddings(id INTEGER PRIMARY KEY,embedding BLOB NOT NULL);
 CREATE VIRTUAL TABLE IF NOT EXISTS kb_fts USING fts5(title,content,content='kb_chunks',content_rowid='rowid',tokenize='trigram');`);
    for (const [key, value] of Object.entries({
      ...expectedMeta,
      quantization: "int8",
    }))
      db.prepare("INSERT OR IGNORE INTO kb_meta VALUES(?,?)").run(
        key,
        String(value),
      );
  }
  const meta = readMeta(db);
  const needsReindex =
    meta.embedding_model !== expectedMeta.embedding_model ||
    meta.embedding_dims !== expectedMeta.embedding_dims;
  let native = false;
  try {
    if (process.env.ZHIYA_DISABLE_VEC === "1") throw Error();
    const vec: typeof import("sqlite-vec") = createRequire(import.meta.url)(
      "sqlite-vec",
    );
    vec.load(db);
    const dirty = db
      .prepare("SELECT 1 FROM kb_meta WHERE key='vec_dirty'")
      .get();
    if (!readonly) {
      if (dirty) db.exec("DROP TABLE IF EXISTS kb_vec");
      ensureVec(db, meta.embedding_dims);
      const insert = db.prepare(
        "INSERT INTO kb_vec(rowid,embedding) VALUES(?,vec_int8(?))",
      );
      for (const r of db
        .prepare(
          "SELECT id,embedding FROM kb_embeddings WHERE id NOT IN (SELECT rowid FROM kb_vec)",
        )
        .all())
        insert.run(BigInt(Number(r.id)), r.embedding);
      db.exec("DELETE FROM kb_meta WHERE key='vec_dirty'");
    }
    native =
      !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='kb_vec'").get() &&
      (!readonly || !dirty);
  } catch {
    native = false;
  } finally {
    db.enableLoadExtension(false);
  }
  if (!native)
    console.warn(
      "sqlite-vec 不可用，降级至 Node " +
        meta.embedding_dims +
        " 维 int8 余弦扫描。",
    );
  return { native, needsReindex, ...meta };
}
function storeVector(
  db: DatabaseSync,
  native: boolean,
  id: number | bigint,
  vector: Int8Array,
) {
  const bytes = Buffer.from(
    vector.buffer,
    vector.byteOffset,
    vector.byteLength,
  );
  db.prepare("INSERT INTO kb_embeddings VALUES(?,?)").run(id, bytes);
  if (native)
    db.prepare("INSERT INTO kb_vec(rowid,embedding) VALUES(?,vec_int8(?))").run(
      BigInt(id),
      bytes,
    );
}
export function indexChunk(
  db: DatabaseSync,
  native: boolean,
  id: number | bigint,
  title: string,
  content: string,
  vector?: Int8Array,
) {
  db.prepare("INSERT INTO kb_fts(rowid,title,content) VALUES(?,?,?)").run(
    id,
    title,
    content,
  );
  if (vector) storeVector(db, native, id, vector);
}

export type Encoder = (
  text: string,
  model?: string,
) => Promise<{ model: string; vector: Int8Array }>;
export async function reindexDb(
  db: DatabaseSync,
  native: boolean,
  model: string,
  encode: Encoder,
  check = () => {},
) {
  const snapshot = () =>
    db
      .prepare(
        "SELECT rowid AS idx,title,content FROM kb_chunks ORDER BY rowid",
      )
      .all();
  const before = readMeta(db);
  const rows = snapshot();
  const vectors: Int8Array[] = [];
  for (const row of rows) {
    const result = await encode(row.title + " " + row.content, model);
    if (result.model !== model || result.vector.length !== EMBEDDING_DIMS)
      throw Error("模型不可用，已保留原索引");
    vectors.push(result.vector);
  }
  check();
  db.exec("BEGIN IMMEDIATE");
  try {
    if (
      JSON.stringify(snapshot()) !== JSON.stringify(rows) ||
      JSON.stringify(readMeta(db)) !== JSON.stringify(before)
    )
      throw Error("重建期间知识库已更新，请重试");
    db.exec("DELETE FROM kb_embeddings");
    if (native) {
      db.exec("DROP TABLE IF EXISTS kb_vec");
      ensureVec(db, EMBEDDING_DIMS);
    } else db.exec("INSERT OR REPLACE INTO kb_meta VALUES('vec_dirty','1')");
    rows.forEach((r, i) => storeVector(db, native, Number(r.idx), vectors[i]));
    const put = db.prepare("INSERT OR REPLACE INTO kb_meta VALUES(?,?)");
    put.run("embedding_model", model);
    put.run("embedding_dims", String(EMBEDDING_DIMS));
    db.exec("COMMIT");
    return { model, dims: EMBEDDING_DIMS, count: rows.length };
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
