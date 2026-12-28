import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { eq, and } from "drizzle-orm";
import { migrate } from "./migrations.ts";
import { syncHistory } from "./task-history.ts";
import * as schema from "./schema.ts";
import { createUploads } from "../storage/uploads.ts";
import { InputError } from "@zhiya/shared";
export type TaskRow = {
  id: string;
  child: string;
  day: string;
  kind: string;
  title: string;
  items: string;
  progress: string;
  created: number;
};
export function database(filename: string) {
  const db = new DatabaseSync(filename, { allowExtension: true });
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;",
  );
  const uploads = createUploads(filename);
  function transaction<T>(fn: () => T) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  transaction(() => {
    migrate(db);
    syncHistory(db);
    if (!db.prepare("SELECT 1 FROM children").get()) {
      db.prepare(
        "INSERT INTO children(id,name,grade,term,minutes,interests,needs_confirmation) VALUES(?,?,?,?,?,?,1)",
      ).run(randomUUID(), "小禾", 2, "上", 15, "");
    }
    for (const p of db
      .prepare(
        "SELECT id,child,image FROM papers WHERE image LIKE 'data:image/%'",
      )
      .all()) {
      const path = uploads.save(String(p.child), String(p.image));
      db.prepare("UPDATE papers SET image=? WHERE id=? AND child=?").run(
        path,
        p.id,
        p.child,
      );
    }
  });
  const orm = drizzle(
    async (query, params, method) => {
      const stmt = db.prepare(query);
      if (method === "run") {
        stmt.run(...params);
        return { rows: [] };
      }
      stmt.setReturnArrays(true);
      const result = stmt.all(...params) as unknown as unknown[][];
      return { rows: method === "get" ? result[0] : result };
    },
    { schema },
  );
  const all = (child: string | null) =>
    orm
      .select()
      .from(schema.children)
      .where(child ? eq(schema.children.id, child) : undefined)
      .all();
  function scope(childId: string) {
    if (
      !childId ||
      !db.prepare("SELECT id FROM children WHERE id=?").get(childId)
    )
      throw new InputError("请选择孩子。");
    return {
      childId,
      tasks: (activeOn?: string) => {
        if (!activeOn)
          return db
            .prepare(
              "SELECT * FROM tasks WHERE child=? ORDER BY created DESC,rowid",
            )
            .all(childId) as TaskRow[];
        return db
          .prepare(
            "SELECT * FROM tasks WHERE child=? AND day=? UNION ALL SELECT * FROM tasks WHERE child=? AND day<>? AND json_array_length(progress)<json_array_length(items) ORDER BY created DESC",
          )
          .all(childId, activeOn, childId, activeOn) as TaskRow[];
      },
      round: (id: string) =>
        orm
          .select()
          .from(schema.drillRounds)
          .where(
            and(
              eq(schema.drillRounds.childId, childId),
              eq(schema.drillRounds.id, id),
            ),
          )
          .get(),
    };
  }
  const tasks = (childId: string) => scope(childId).tasks();
  const getTask = (id: string) =>
    db.prepare("SELECT * FROM tasks WHERE id=?").get(id) as TaskRow | undefined;
  return {
    db,
    orm,
    all,
    scope,
    tasks,
    getTask,
    transaction,
    uploads,
    close: () => {
      db.close();
      uploads.close();
    },
  };
}
export type Database = ReturnType<typeof database>;
