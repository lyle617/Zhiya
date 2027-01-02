import { recitations } from "./poems.ts";
import { termsFor } from "./kb.ts";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import { courses, units, dateKey, type Services } from "../context.ts";
import { InputError } from "@zhiya/shared";
import {
  profile,
  ChildProfile,
  gradeTrack,
  gameMode,
  drillType,
} from "@zhiya/shared";
import { publicItem, bank } from "../questions.ts";
import { summarize } from "../growth.ts";
import { dictationStatus } from "./dictation.ts";
import { paperProgress } from "../paper-progress.ts";
import {
  loadActiveUnifiedTasks,
  loadUnifiedTasks,
  subjectOfUnit,
  toGrowthSnapshots,
  type UnifiedTask,
} from "../learning-records.ts";
export function family({
  db,
  all,
  scope,
  lock,
  provider,
  canShowExample,
  lastGuide,
}: Services) {
  function present(snapshots: UnifiedTask[], role: string | null) {
    const sheets = new Map(
      snapshots.some((t) => t.kind === "print")
        ? paperProgress(db, snapshots[0].child).map(
            (p) => [p.taskId, p] as const,
          )
        : [],
    );
    const paperStatus = db.prepare(
      "SELECT status FROM generated_papers WHERE id=? AND child_id=?",
    );
    return snapshots.map((t) => {
      const items = t.items;
      const progress = t.progress;
      const sheet = sheets.get(t.id);
      const written =
        t.kind === "dictation" ? dictationStatus(db, t.id) : undefined;
      return {
        id: t.id,
        child: t.child,
        day: t.day,
        kind: t.kind,
        origin: t.origin,
        plannedCount: t.plannedCount,
        written,
        paperId: !role
          ? (sheet?.id ??
            (items[0]?.printTask ? items[0]?.sourcePaper : undefined))
          : undefined,
        paperResolved: sheet ? sheet.total - sheet.pending : undefined,
        paperIgnored: sheet?.ignored,
        paperMissing: sheet?.missing.length,
        self: t.self === true || items[0]?.self === true,
        paperStatus:
          t.kind === "print"
            ? paperStatus.get(t.id, t.child)?.status
            : undefined,
        pluginType: t.pluginType ?? items[0]?.pluginType,
        gameMode: t.gameMode ?? items[0]?.gameMode,
        solvedCount: t.solvedCount,
        started: written ? true : t.started,
        title: t.title,
        created: t.created,
        progress,
        items: items.map((q: any, i: number) => ({
          ...publicItem(q),
          cropFile: q.cropFile,
          subject:
            courses.find((u: any) => u.id === q.unit)?.subject ??
            subjectOfUnit(q.unit, q.pluginType, q.subject),
          guide: lastGuide(t.id, i),
          canExample:
            progress[i]?.correct === false &&
            !progress[i].correction &&
            canShowExample(t.id, i, q),
          ...(q.voice
            ? { dictation: true, ...(!role ? { voice: q.voice } : {}) }
            : {}),
          ...(progress[i]?.correct || progress[i]?.correction || !role
            ? { answer: q.answer, explanation: q.explanation }
            : {}),
        })),
      };
    });
  }
  const selection = z.object({ childId: z.string().uuid() });
  return new Hono<Env>()
    .post("/api/state", zValidator("query", selection.partial()), async (c) => {
      const role = c.get("child");
      const token = c.get("token");
      if (role === "locked") return c.json({ locked: true as const });
      const requested = c.req.valid("query").childId;
      if (role && requested && role !== requested)
        return c.json({ error: "无权访问此档案" }, 403);
      const profiles = await all(role);
      if (!profiles.length) {
        lock(token);
        return c.json({ locked: true as const });
      }
      const current = profiles.find((p) => p.id === requested) ?? profiles[0];
      const children = profiles.map((p) => {
        const selected = !role && p === current;
        return {
          ...ChildProfile.parse({
            id: p.id,
            name: p.name,
            starsCount: p.starsCount,
            grade: p.grade,
            term: p.term,
            minutes: p.minutes,
            interests: selected ? p.interests : "",
            policy: selected ? JSON.parse(p.policyJson) : {},
            textbookVersions: selected
              ? JSON.parse(p.textbookVersionsJson)
              : {},
          }),
          track: gradeTrack(p.grade!),
        };
      });
      const childId = current.id;
      const today = dateKey();
      const snapshots = loadActiveUnifiedTasks(
        db,
        childId,
        scope(childId).tasks(today),
        today,
        !role,
      );
      return c.json({
        locked: false as const,
        role: role ? ("child" as const) : ("parent" as const),
        ai: provider.available("variant_gen"),
        features: {
          vision: provider.available("vision_grade"),
          essay: provider.available("essay_grade"),
          tutor: provider.available("socratic_tutor"),
          asr: provider.available("asr"),
        },
        children,
        childId,
        islands: role
          ? db
              .prepare(
                "SELECT mode,subject,clears,next_count AS nextCount FROM island_progress WHERE child=?",
              )
              .all(childId)
              .map((item) => ({
                mode: gameMode.parse(item.mode),
                subject: drillType.parse(item.subject),
                clears: Number(item.clears),
                nextCount: Number(item.nextCount),
              }))
          : [],
        needsConfirmation: !role && !!current.needsConfirmation,
        today,
        pack: bank.kind,
        tasks: present(snapshots, role),
      });
    })
    .get("/api/courses", zValidator("query", selection), (c) => {
      const { childId } = c.req.valid("query");
      const role = c.get("child");
      if (role && role !== childId)
        return c.json({ error: "无权访问此档案" }, 403);
      const p = db
        .prepare("SELECT grade,term FROM children WHERE id=?")
        .get(childId);
      if (!p) throw new InputError("请选择孩子");
      const inBook = (u: any) => u.grade === p.grade && u.term === p.term;
      return c.json({
        courses: role
          ? []
          : units
              .filter(inBook)
              .map((u) => ({ ...u, terms: termsFor(db, childId, u) })),
        chinese: role
          ? courses
              .filter((u: any) => u.subject === "语文" && inBook(u))
              .map((u: any) => ({
                id: u.id,
                title: u.title,
                section: u.section,
                category: u.category,
                subtitle: u.subtitle,
                page: u.page,
                words: termsFor(db, childId, u).length,
                types: [...new Set<string>(u.items.map((q: any) => q.type))],
              }))
          : [],
      });
    })
    .get(
      "/api/history",
      zValidator(
        "query",
        selection.extend({ view: z.enum(["recent", "full"]).optional() }),
      ),
      (c) => {
        const { childId } = c.req.valid("query");
        const role = c.get("child");
        if (role && role !== childId)
          return c.json({ error: "无权访问此档案" }, 403);
        const recent = c.req.valid("query").view === "recent";
        const snapshots = loadUnifiedTasks(db, childId, scope(childId).tasks());
        const papers = role
          ? []
          : paperProgress(db, childId)
              .filter((p) => !recent || p.pending)
              .map(({ owners, ...p }) => p);
        const reviews =
          role || recent
            ? []
            : db
                .prepare(
                  "SELECT * FROM reviews WHERE child=? ORDER BY created DESC",
                )
                .all(childId)
                .map((r) => ({
                  id: String(r.id),
                  child: childId,
                  body: String(r.body),
                  kind: String(r.kind),
                  created: Number(r.created),
                }));
        const settings = db
          .prepare("SELECT policy_json FROM children WHERE id=?")
          .get(childId);
        const growth = summarize(
          toGrowthSnapshots(snapshots),
          courses,
          Date.now(),
          JSON.parse(String(settings?.policy_json)).examMode === true,
        );
        const visible = recent
          ? snapshots.filter(
              (t) =>
                !role &&
                t.day !== dateKey() &&
                t.progress.some(
                  (p) =>
                    p.at >= Date.now() - 7 * 86400000 ||
                    (p.correction != null &&
                      p.correction.at >= Date.now() - 7 * 86400000),
                ),
            )
          : snapshots;
        return c.json({
          tasks: present(visible, role),
          recitations: role || recent ? [] : recitations(db, childId),
          growth: recent ? growth.map((g) => ({ ...g, evidence: [] })) : growth,
          correctCount: growth.reduce(
            (n, g) => n + g.evidence.filter((e) => e.correct).length,
            0,
          ),
          papers,
          reviews,
        });
      },
    )
    .post("/api/profile", zValidator("json", profile), (c) => {
      const p = c.req.valid("json");
      const id = p.id || randomUUID();
      const existing = db.prepare("SELECT * FROM children WHERE id=?").get(id);
      db.prepare(
        "INSERT INTO children(id,name,grade,term,minutes,interests,textbook_versions_json,policy_json) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,grade=excluded.grade,term=excluded.term,minutes=excluded.minutes,interests=excluded.interests,textbook_versions_json=excluded.textbook_versions_json,policy_json=excluded.policy_json,needs_confirmation=0",
      ).run(
        id,
        p.name,
        p.grade,
        p.term,
        p.minutes,
        p.interests,
        JSON.stringify(p.textbookVersions) ??
          existing?.textbook_versions_json ??
          "{}",
        JSON.stringify(p.policy) ?? existing?.policy_json ?? "{}",
      );
      return c.json({ id });
    });
}
