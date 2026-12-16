import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import type { DatabaseSync } from "node:sqlite";
import { embed, indexChunk } from "@zhiya/data-packs";
import { seed, courses, type Services } from "../context.ts";
import type { Env } from "../middleware/auth.ts";
import { reviewPhoto } from "../provider.ts";
import { InputError } from "@zhiya/shared";

export function termsFor(
  db: DatabaseSync,
  child: string,
  unit: { id: string; terms?: string[] },
): string[] {
  const override = db
    .prepare(
      "SELECT metadata_json FROM kb_chunks WHERE child_id=? AND family_id='local' AND node_id=? AND kb_track='textbook_override' ORDER BY rowid DESC LIMIT 1",
    )
    .get(child, unit.id);
  return override
    ? JSON.parse(String(override.metadata_json)).words
    : [...(unit.terms || [])];
}
export function addChunk(
  db: DatabaseSync,
  native: boolean,
  child: string,
  track: string,
  title: string,
  content: string,
  node: string | null = null,
  metadata: object = {},
  subject = "综合",
) {
  const grade = db
    .prepare("SELECT grade FROM children WHERE id=?")
    .get(child)?.grade;
  if (!grade) throw new InputError("请选择孩子");
  const id = crypto.randomUUID();
  const row = db
    .prepare(
      "INSERT INTO kb_chunks(id,family_id,child_id,kb_track,subject,grade_min,grade_max,node_id,title,content,metadata_json) VALUES(?,'local',?,?,?,?,?,?,?,?,?)",
    )
    .run(
      id,
      child,
      track,
      subject,
      grade,
      grade,
      node,
      title,
      content,
      JSON.stringify(metadata),
    );
  indexChunk(db, native, row.lastInsertRowid, title, content);
  return id;
}
export function rrf(lists: number[][]) {
  const scores = new Map<number, number>();
  for (const list of lists)
    list.forEach((id, i) =>
      scores.set(id, (scores.get(id) || 0) + 1 / (60 + i + 1)),
    );
  return [...scores].sort((a, b) => b[1] - a[1]);
}
function cosine(a: Int8Array, b: Int8Array) {
  let sum = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    sum += a[i] * b[i];
    aa += a[i] ** 2;
    bb += b[i] ** 2;
  }
  return sum / (Math.sqrt(aa * bb) || 1);
}
export function search(
  { db, native }: { db: DatabaseSync; native: boolean },
  grade: number,
  query: string,
  child?: string,
  limit = child && !query.trim() ? 20 : 10,
  queryEmbedding: (term: string) => Int8Array = embed,
) {
  const where =
    "c.grade_min<=? AND c.grade_max>=?" +
    (child
      ? " AND c.family_id='local' AND c.child_id=? AND (json_extract(c.metadata_json,'$.evidence') IS NULL OR EXISTS(SELECT 1 FROM student_profile_evidences e WHERE e.id=json_extract(c.metadata_json,'$.evidence') AND e.child_id=c.child_id AND e.parent_status NOT IN ('archived','rejected') AND e.decay_at>strftime('%Y-%m-%dT%H:%M:%fZ','now')))"
      : "");
  const params = child ? [grade, grade, child] : [grade, grade];
  const term = query.trim();
  const take = Math.max(1, Math.min(40, Math.floor(limit)));
  if (child && !term) {
    return db
      .prepare(
        "SELECT id,node_id,title,content,kb_track FROM kb_chunks c WHERE " +
          where +
          " ORDER BY c.created_at DESC,c.rowid DESC LIMIT ?",
      )
      .all(...params, take)
      .map((r) => ({
        id: String(r.id),
        node: String(r.node_id || ""),
        title: String(r.title),
        content: String(r.content),
        track: String(r.kb_track),
        score: 0,
      }));
  }
  const lexical =
    term.length >= 3
      ? "SELECT c.rowid FROM kb_chunks c JOIN kb_fts ON kb_fts.rowid=c.rowid WHERE " +
        where +
        " AND kb_fts MATCH ? ORDER BY bm25(kb_fts) LIMIT 40"
      : "SELECT c.rowid FROM kb_chunks c WHERE " +
        where +
        " AND instr(c.title||c.content,?)>0 ORDER BY c.rowid DESC LIMIT 40";
  const ids = db
    .prepare(lexical)
    .all(
      ...params,
      term.length >= 3 ? '"' + term.replaceAll('"', '""') + '"' : term,
    )
    .map((r) => Number(r.rowid));
  const vector = queryEmbedding(term);
  const ranked = native
    ? db
        .prepare(
          "SELECT c.rowid,1-vec_distance_cosine(v.embedding,vec_int8(?)) AS score FROM kb_chunks c JOIN kb_vec v ON v.rowid=c.rowid WHERE " +
            where +
            " ORDER BY score DESC LIMIT 40",
        )
        .all(
          Buffer.from(vector.buffer, vector.byteOffset, vector.byteLength),
          ...params,
        )
        .map((r) => ({ id: Number(r.rowid), score: Number(r.score) }))
    : db
        .prepare(
          "SELECT c.rowid,e.embedding FROM kb_chunks c JOIN kb_embeddings e ON e.id=c.rowid WHERE " +
            where,
        )
        .all(...params)
        .map((r) => ({
          id: Number(r.rowid),
          score: cosine(
            vector,
            new Int8Array(
              (r.embedding as Uint8Array).buffer,
              (r.embedding as Uint8Array).byteOffset,
              512,
            ),
          ),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 40);
  const find = db.prepare(
    "SELECT * FROM kb_chunks c WHERE " + where + " AND rowid=?",
  );
  return rrf([ids, ranked.filter((r) => r.score > 0.1).map((r) => r.id)])
    .map(([id, score]) => {
      const r = find.get(...params, id)!;
      return {
        id: String(r.id),
        node: String(r.node_id || ""),
        title: String(r.title),
        content: String(r.content),
        track: String(r.kb_track),
        score: score * (r.kb_track === "pedagogy_playbook" ? 1.2 : 1),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, take);
}
export function kb({ db, native, provider, authorize, transaction }: Services) {
  const child = z.object({ cid: z.string().uuid() });
  const words = z.array(z.string().trim().min(1).max(30)).min(1).max(120);
  return new Hono<Env>()
    .post(
      "/api/children/:cid/kb/search",
      zValidator("param", child),
      zValidator(
        "json",
        z.object({
          track: z.enum(["A", "B"]),
          query: z.string().trim().max(120),
          limit: z.number().int().min(1).max(40).optional(),
        }),
      ),
      (c) => {
        const { cid } = c.req.valid("param"),
          { track, query, limit } = c.req.valid("json");
        const grade = db
          .prepare("SELECT grade FROM children WHERE id=?")
          .get(cid)?.grade;
        if (!grade) throw new InputError("请选择孩子");
        return c.json({
          items:
            track === "A"
              ? search(seed, Number(grade), query, undefined, limit)
              : search({ db, native }, Number(grade), query, cid, limit),
        });
      },
    )
    .post(
      "/api/children/:cid/kb/calibrate",
      zValidator("param", child),
      zValidator(
        "json",
        z.object({
          unit: z.string(),
          image: z.string().max(6000000).optional(),
          words: words.optional(),
        }),
      ),
      async (c) => {
        const { cid } = c.req.valid("param"),
          input = c.req.valid("json");
        const p = db
          .prepare("SELECT grade,term FROM children WHERE id=?")
          .get(cid);
        const unit = courses.find(
          (u) =>
            u.id === input.unit &&
            u.subject === "语文" &&
            u.grade === p?.grade &&
            u.term === p?.term,
        );
        if (!unit) throw new InputError("请先选本册课文");
        if (input.image) {
          const raw = await reviewPhoto(
            provider,
            input.image,
            "photo",
            unit.grade,
            "只按顺序抄录本页生字词，以 JSON 字符串数组输出。",
          );
          authorize(c.get("token"), null);
          return c.json({
            words: words.parse(
              JSON.parse(raw.slice(raw.indexOf("["), raw.lastIndexOf("]") + 1)),
            ),
            saved: false,
          });
        }
        if (!input.words) throw new InputError("请提供照片或词表");
        const list = [...new Set(input.words)];
        transaction(() =>
          addChunk(
            db,
            native,
            cid,
            "textbook_override",
            unit.title,
            list.join("、"),
            unit.id,
            { words: list },
            "语文",
          ),
        );
        return c.json({ words: list, saved: true });
      },
    );
}
