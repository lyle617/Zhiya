import type { DatabaseSync } from "node:sqlite";
import type { PaperLine } from "./paper.ts";

// A generated sheet can have several photos. Count a question once, even
// when one of the scans contains a placeholder for a missing answer.
export function paperProgress(db: DatabaseSync, child: string, code?: string) {
  const photos = db
    .prepare(
      `
    SELECT p.id,p.created,p.body,g.id AS task,g.paper_code AS code,
           (SELECT count(*) FROM paper_items WHERE paper_id=g.id) AS total
    FROM papers p
    LEFT JOIN generated_papers g ON g.child_id=p.child AND g.paper_code=(
      SELECT json_extract(m.result_summary_json,'$.paperCode') FROM media_jobs m
      WHERE m.child_id=p.child AND m.paper_id=p.id AND json_valid(m.result_summary_json)
        AND json_extract(m.result_summary_json,'$.paperCode') IS NOT NULL LIMIT 1)
    WHERE p.child=? AND (? IS NULL OR g.paper_code=?) ORDER BY p.created DESC,p.rowid DESC
  `,
    )
    .all(child, code ?? null, code ?? null);
  const groups = new Map<
    string,
    {
      id: string;
      child: string;
      created: number;
      taskId?: string;
      total: number;
      available: Map<string, string>;
      resolved: Map<string, string>;
      ignored: Set<string>;
      actual: Map<string, string>;
    }
  >();
  for (const photo of photos) {
    const rows: PaperLine[] = JSON.parse(String(photo.body));
    const id = String(photo.id),
      key = String(photo.task ?? id);
    if (!groups.has(key))
      groups.set(key, {
        id,
        child,
        created: Number(photo.created),
        taskId: photo.task ? key : undefined,
        total: photo.task ? Number(photo.total) : rows.length,
        available: new Map(),
        resolved: new Map(),
        ignored: new Set(),
        actual: new Map(),
      });
    const group = groups.get(key)!;
    rows.forEach((line, index) => {
      const n = photo.task ? line.number : String(index + 1);
      if (line.archived) {
        group.resolved.set(n, id);
        group.ignored.delete(n);
      } else if (line.status !== "ignore" && (line.value.trim() || line.box)) {
        if (!group.actual.has(n)) group.actual.set(n, id);
        group.ignored.delete(n);
      } else if (
        line.status === "ignore" &&
        !group.resolved.has(n) &&
        !group.actual.has(n)
      ) {
        group.ignored.add(n);
      } else if (!group.available.has(n)) group.available.set(n, id);
    });
  }
  return Array.from(groups.values(), (group) => {
    const { available, resolved, ignored, actual, ...entry } = group;
    const missing: string[] = [];
    const remaining: string[] = [];
    for (let n = 1; n <= entry.total; n++) {
      const number = String(n);
      if (resolved.has(number) || ignored.has(number)) continue;
      remaining.push(number);
      if (!available.has(number) && !actual.has(number)) missing.push(number);
    }
    const active =
      remaining.find((n) => actual.has(n)) ??
      remaining.find((n) => available.has(n));
    return {
      ...entry,
      id: active ? (actual.get(active) ?? available.get(active)!) : entry.id,
      pending: remaining.length,
      missing,
      ignored: ignored.size,
      archived: resolved.size,
      owners: resolved,
    };
  });
}
