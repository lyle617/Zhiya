import "./knowledge-ops.css";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { gradeNames } from "@zhiya/shared";
import {
  BookOpen,
  Camera,
  Check,
  ChevronRight,
  Clock3,
  FileCheck,
  FolderOpen,
  NotebookPen,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import {
  cache,
  client,
  firstLesson,
  gradeName,
  labels,
  useView,
  type Course,
  type Profile,
  type State,
  type Task,
} from "./api";
import { openImage } from "./paper";

const children = client.children[":cid"];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASK_REF_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?::(fix))?:(\d+)$/i;

type SubjectFilter = "全部" | "语文" | "数学";
type BookProgress = {
  track?: "A" | "B";
  subject?: SubjectFilter;
  unitId?: string;
  updatedAt?: number;
};

type ResolvedRef = {
  title: string;
  meta: string;
  target?: string;
  actionLabel?: string;
};

function findCachedFamilyState(childId: string): State | undefined {
  const entries = cache.getQueriesData<State>({ queryKey: ["family"] });
  let best: State | undefined;
  let bestFull = false;
  for (const [key, data] of entries) {
    if (!data || data.locked) continue;
    if (!data.children?.some((p) => p.id === childId)) continue;
    const isFull = key[2] === true;
    if (!best || (isFull && !bestFull)) {
      best = data;
      bestFull = isFull;
    }
  }
  return best;
}

function progressStorageKey(bookKey: string) {
  return "zhiya-kb-progress:" + bookKey;
}

function readBookProgress(bookKey: string): BookProgress {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(progressStorageKey(bookKey));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<BookProgress>;
    return {
      track: parsed.track === "B" ? "B" : parsed.track === "A" ? "A" : undefined,
      subject:
        parsed.subject === "语文" ||
        parsed.subject === "数学" ||
        parsed.subject === "全部"
          ? parsed.subject
          : undefined,
      unitId: typeof parsed.unitId === "string" ? parsed.unitId : undefined,
      updatedAt:
        typeof parsed.updatedAt === "number" ? parsed.updatedAt : undefined,
    };
  } catch {
    return {};
  }
}

function writeBookProgress(bookKey: string, patch: Partial<BookProgress>) {
  if (typeof window === "undefined") return;
  try {
    const next: BookProgress = {
      ...readBookProgress(bookKey),
      ...patch,
    };
    window.localStorage.setItem(
      progressStorageKey(bookKey),
      JSON.stringify(next),
    );
  } catch {
    /* ignore storage quota or privacy mode errors */
  }
}

function shorten(text: string, max = 64) {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= max) return normalized;
  return normalized.slice(0, max - 1) + "…";
}

function stripOpaqueId(text: string) {
  return text
    .replace(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi,
      "",
    )
    .replace(/\b[0-9a-f]{16,}\b/gi, "")
    .replace(/^[\s:：\-_/]+|[\s:：\-_/]+$/g, "")
    .trim();
}

function dimensionMeta(dimension: string) {
  if (dimension === "error_pattern")
    return { text: "近期错因", tone: "amber" };
  if (dimension === "milestone") return { text: "学习进步", tone: "sage" };
  if (dimension === "resilience") return { text: "学习方式", tone: "blue" };
  return { text: "学习观察", tone: "blue" };
}

function sourceBadgeLabel(track: "A" | "B", itemTrack: string) {
  if (track === "A") {
    if (itemTrack === "curriculum") return "课本目录";
    if (itemTrack === "seed_question") return "课本例题";
    if (itemTrack === "pedagogy_playbook") return "讲题方法";
    return "课本资料";
  }
  if (itemTrack === "school_private") return "校本重点";
  if (itemTrack === "textbook_override") return "校准词表";
  if (itemTrack === "personal_memory") return "成长记录";
  return "我家资料";
}

function resolveEvidenceRef(
  ref: string,
  {
    tasksById,
    recitationsById,
    reviews,
    label,
    historyLoading,
  }: {
    tasksById: Map<string, Task>;
    recitationsById: Map<string, State["recitations"][number]>;
    reviews: State["reviews"];
    label: string;
    historyLoading: boolean;
  },
): ResolvedRef {
  const taskMatch = TASK_REF_RE.exec(ref);
  if (taskMatch) {
    const [, taskId, fixFlag, rawIndex] = taskMatch;
    const index = Number(rawIndex);
    const isFix = Boolean(fixFlag);
    const task = tasksById.get(taskId);
    if (task) {
      const item = task.items[index];
      const attempt = task.progress[index];
      const stem = item?.stem ? shorten(item.stem) : "";
      const statusText = isFix
        ? "已订正"
        : attempt
          ? attempt.correct
            ? "首答正确"
            : attempt.correction
              ? "已订正"
              : "待订正"
          : "";
      return {
        title: stem || `${task.title} · 第 ${index + 1} 题`,
        meta: [task.title, `第 ${index + 1} 题`, statusText, task.day]
          .filter(Boolean)
          .join(" · "),
        target: "receipt:" + task.id + ":profile",
        actionLabel: "查看原题",
      };
    }
    if (historyLoading) {
      return {
        title: `正在读取原题（第 ${index + 1} 题）…`,
        meta: "练习回执",
      };
    }
    return {
      title: `历史练习第 ${index + 1} 题${isFix ? "（订正记录）" : ""}`,
      meta: "原练习记录已撤回或暂不可直接打开",
      target: "growth",
      actionLabel: "查看学情",
    };
  }

  if (ref.startsWith("poem:")) {
    const rec = recitationsById.get(ref.slice(5));
    if (rec) {
      return {
        title: `古诗背诵《${rec.title}》`,
        meta: `${rec.mode === "voice" ? "语音背诵" : "诗句接龙"} · 准确度 ${Math.round(rec.accuracy * 100)}%`,
        target: "growth",
        actionLabel: "查看背诵记录",
      };
    }
    return {
      title: "古诗背诵记录",
      meta: "近期古诗背诵回执",
      target: "growth",
      actionLabel: "查看学情",
    };
  }

  if (ref.startsWith("essay:")) {
    const latestEssay = reviews.find((r) => r.kind === "essay");
    return {
      title: "作文精批记录",
      meta: latestEssay
        ? `已保存核对稿 · ${new Date(latestEssay.created).toLocaleDateString("zh-CN")}`
        : "作文局部点拨与核对",
      target: "growth",
      actionLabel: "查看作文记录",
    };
  }

  if (UUID_RE.test(ref)) {
    const task = tasksById.get(ref);
    if (task) {
      return {
        title: task.items[0]?.stem ? shorten(task.items[0].stem) : task.title,
        meta: [task.title, labels[task.kind] || "", task.day]
          .filter(Boolean)
          .join(" · "),
        target: "receipt:" + task.id + ":profile",
        actionLabel: "查看原题",
      };
    }
    return {
      title: label.includes("互动") ? "互动闯关作答题目" : "练习作答记录",
      meta: "系统记录的练习依据",
      target: "growth",
      actionLabel: "查看学情",
    };
  }

  const cleaned = stripOpaqueId(ref);
  if (!cleaned) {
    return {
      title: "学习作答记录",
      meta: "来自近期练习记录",
      target: "growth",
      actionLabel: "查看学情",
    };
  }
  return {
    title: shorten(cleaned),
    meta: "学习依据",
  };
}

export function Evidence({
  child,
  children: header,
}: {
  child: string;
  children: ReactNode;
}) {
  const param = { cid: child };
  const { navigate } = useView();
  const [notes, setNotes] = useState<string>();
  const [statusNote, setStatusNote] = useState("");
  const [savingId, setSavingId] = useState<string>("");
  const [error, fail] = useState("");

  const profile = useQuery({
    queryKey: ["profile", child],
    refetchInterval: 4000,
    queryFn: async () => {
      const r = await children.profile.$get({ param });
      if (!r.ok) throw Error("画像加载失败");
      return r.json();
    },
  });

  const history = useQuery({
    queryKey: ["receipts", "parent", child, true],
    staleTime: 60000,
    queryFn: async () => {
      const result = await client.history.$get({
        query: { childId: child, view: "full" },
      });
      if (!result.ok) throw Error("读取练习记录失败");
      return result.json();
    },
  });

  const familyState = findCachedFamilyState(child);
  const { tasksById, recitationsById, reviews } = useMemo(() => {
    const taskMap = new Map<string, Task>();
    for (const t of history.data?.tasks ?? []) {
      if (t.child === child) taskMap.set(t.id, t as Task);
    }
    for (const t of familyState?.tasks ?? []) {
      if (t.child === child && !taskMap.has(t.id)) taskMap.set(t.id, t);
    }
    const recMap = new Map<string, State["recitations"][number]>();
    for (const r of history.data?.recitations ?? []) recMap.set(r.id, r);
    for (const r of familyState?.recitations ?? []) {
      if (!recMap.has(r.id)) recMap.set(r.id, r);
    }
    const reviewList = (
      history.data?.reviews ??
      familyState?.reviews ??
      []
    ).filter((r) => r.child === child);
    return {
      tasksById: taskMap,
      recitationsById: recMap,
      reviews: reviewList,
    };
  }, [child, history.data, familyState]);

  async function save(
    eid?: string,
    status: "confirmed" | "rejected" = "confirmed",
  ) {
    setSavingId(eid ?? "__notes__");
    setStatusNote("");
    try {
      const r = eid
        ? await children.profile.evidences[":eid"].$patch({
            param: { ...param, eid },
            json: { status },
          })
        : await children.profile.$patch({
            param,
            json: { parent_notes: notes ?? "" },
          });
      if (!r.ok) throw Error("更新失败，请重试。");
      fail("");
      await profile.refetch();
      if (!eid) {
        setNotes(undefined);
        setStatusNote("家长备注已保存");
      } else {
        setStatusNote(
          status === "confirmed" ? "已标记为准确观察" : "已忽略该条观察",
        );
      }
    } catch (e) {
      fail((e as Error).message);
    } finally {
      setSavingId("");
    }
  }

  const data = profile.data;
  return (
    <>
      <section className="sheet stack">
        <h2>
          <FileCheck />
          学习观察与校准
        </h2>
        {profile.isLoading && !data && (
          <p className="muted" role="status">
            正在读取学习观察…
          </p>
        )}
        {data && (
          <>
            <ul className="observations">
              {data.evidences.map((e) => {
                const dim = dimensionMeta(e.dimension);
                const busyThis = savingId === e.id;
                return (
                  <li key={e.id} className="stack">
                    <div className="evidence-head">
                      <div>
                        <b>{e.label}</b>
                        <small className="evidence-meta">
                          {e.refs.length} 条依据 · 置信度{" "}
                          {Math.round(e.confidence * 100)}%
                        </small>
                      </div>
                      <div className="row">
                        <span className={"kb-badge " + dim.tone}>
                          {dim.text}
                        </span>
                        {e.status === "confirmed" && (
                          <span className="kb-badge sage">已确认</span>
                        )}
                      </div>
                    </div>
                    <details>
                      <summary>证据来源（{e.refs.length}）</summary>
                      <div className="evidence-refs">
                        {e.refs.map((ref) => {
                          const resolved = resolveEvidenceRef(ref, {
                            tasksById,
                            recitationsById,
                            reviews,
                            label: e.label,
                            historyLoading: history.isLoading,
                          });
                          return (
                            <div className="evidence-ref-item" key={ref}>
                              <div className="evidence-ref-body">
                                <span className="evidence-ref-title">
                                  {resolved.title}
                                </span>
                                <span className="evidence-ref-meta">
                                  {resolved.meta}
                                </span>
                              </div>
                              {resolved.target && (
                                <button
                                  type="button"
                                  className="link evidence-jump"
                                  onClick={() => navigate(resolved.target!)}
                                >
                                  {resolved.actionLabel || "查看原题"}
                                  <ChevronRight size={16} />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </details>
                    <div className="row">
                      <button
                        type="button"
                        className="soft"
                        disabled={Boolean(savingId)}
                        aria-pressed={e.status === "confirmed"}
                        onClick={() => void save(e.id)}
                      >
                        <Check />
                        {busyThis ? "处理中…" : "准确"}
                      </button>
                      <button
                        type="button"
                        className="soft"
                        disabled={Boolean(savingId)}
                        onClick={() => void save(e.id, "rejected")}
                      >
                        <X />
                        忽略
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {!data.evidences.length && (
              <div className="kb-empty-card stack">
                <p>
                  暂无待核对的观察。孩子完成练习、订正错题或背诵古诗后，系统会自动提炼温和可核验的学习观察，供家长确认。
                </p>
              </div>
            )}
            <label>
              家长备注
              <textarea
                value={notes ?? data.parent_notes}
                maxLength={500}
                placeholder="记录孩子的学习节奏、容易分心的点或喜欢的讲题方式"
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
            <div className="row">
              <button
                type="button"
                className="soft"
                disabled={notes === undefined || Boolean(savingId)}
                onClick={() => void save()}
              >
                {savingId === "__notes__" ? "正在保存…" : "保存备注"}
              </button>
              {statusNote && (
                <span className="muted" role="status">
                  {statusNote}
                </span>
              )}
            </div>
          </>
        )}
        {(error || profile.error) && (
          <div className="kb-alert-row" role="alert">
            <p>{error || profile.error?.message}</p>
            {profile.error && (
              <button
                type="button"
                className="soft"
                onClick={() => void profile.refetch()}
              >
                <RotateCcw size={16} />
                重试
              </button>
            )}
          </div>
        )}
      </section>
      <aside className="profile-summary stack">
        {header}
        <p className="summary-preview">
          {data?.compact_summary_md ??
            (profile.isError ? "摘要暂不可用" : "正在加载…")}
        </p>
      </aside>
    </>
  );
}

export function Knowledge({
  child,
  courses,
  open,
  ai,
}: {
  child: string;
  courses: Course[];
  open: (s: string) => void;
  ai: boolean;
}) {
  const { navigate } = useView();
  const familyState = findCachedFamilyState(child);
  const profile: Profile | undefined = familyState?.children.find(
    (p) => p.id === child,
  );
  const currentGrade = profile?.grade ?? courses[0]?.grade;
  const currentTerm = profile?.term ?? courses[0]?.term;
  const gradeLabel = profile
    ? gradeName(profile)
    : currentGrade && currentTerm
      ? gradeNames[currentGrade - 1] + "年级" + currentTerm + "册"
      : "";
  const childName = profile?.name ?? "";
  const childScopeLabel = [childName, gradeLabel].filter(Boolean).join(" · ");
  const bookKey = `${child}:${currentGrade ?? "x"}:${currentTerm ?? "x"}`;

  const scopedCourses = useMemo(
    () =>
      currentGrade && currentTerm
        ? courses.filter(
            (c) => c.grade === currentGrade && c.term === currentTerm,
          )
        : courses,
    [courses, currentGrade, currentTerm],
  );

  const initialProgress = readBookProgress(bookKey);
  const [track, setTrack] = useState<"A" | "B">(initialProgress.track ?? "A");
  const [subject, setSubject] = useState<SubjectFilter>(
    initialProgress.subject ?? "全部",
  );
  const [savedUnitId, setSavedUnitId] = useState<string>(
    initialProgress.unitId ?? "",
  );
  const [savedUpdatedAt, setSavedUpdatedAt] = useState<number>(
    initialProgress.updatedAt ?? 0,
  );
  const [highlightedUnitId, setHighlightedUnitId] = useState<string>("");
  const [term, setTerm] = useState("");
  const [writing, write] = useState(false);
  const [drawer, show] = useState(false);
  const [note, say] = useState("");
  const courseRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // Reset per-book state cleanly if the same child's grade/term changes.
  useEffect(() => {
    const next = readBookProgress(bookKey);
    setTrack(next.track ?? "A");
    setSubject(next.subject ?? "全部");
    setSavedUnitId(next.unitId ?? "");
    setSavedUpdatedAt(next.updatedAt ?? 0);
    setHighlightedUnitId("");
    setTerm("");
    say("");
  }, [bookKey]);

  function selectTrack(next: "A" | "B") {
    setTrack(next);
    writeBookProgress(bookKey, { track: next });
  }

  function selectSubject(next: SubjectFilter) {
    setSubject(next);
    writeBookProgress(bookKey, { subject: next });
  }

  function rememberCourse(courseId: string) {
    const now = Date.now();
    setSavedUnitId(courseId);
    setSavedUpdatedAt(now);
    writeBookProgress(bookKey, { unitId: courseId, updatedAt: now });
  }

  function openCourse(course: Course) {
    rememberCourse(course.id);
    open("sync:" + course.id);
  }

  function locateCourse(course: Course) {
    if (subject !== "全部" && subject !== course.subject) {
      selectSubject(
        course.subject === "语文" || course.subject === "数学"
          ? course.subject
          : "全部",
      );
    }
    setHighlightedUnitId(course.id);
    window.requestAnimationFrame(() => {
      courseRefs.current.get(course.id)?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
    });
  }

  // Find latest practiced unit for THIS child & THIS grade/term only.
  const recentTaskUnit = useMemo(() => {
    if (!scopedCourses.length) return undefined;
    const validIds = new Set(scopedCourses.map((c) => c.id));
    const childTasks = (familyState?.tasks ?? []).filter(
      (t) => t.child === child,
    );
    let best: { unitId: string; at: number } | undefined;
    for (const task of childTasks) {
      const latestAttemptAt = task.progress.reduce(
        (max, p) => Math.max(max, p.correction?.at ?? p.at ?? 0),
        0,
      );
      const at = Math.max(task.created || 0, latestAttemptAt);
      for (const item of task.items) {
        if (validIds.has(item.unit) && (!best || at > best.at)) {
          best = { unitId: item.unit, at };
        }
      }
    }
    return best;
  }, [child, familyState?.tasks, scopedCourses]);

  const resumeInfo = useMemo(() => {
    if (!scopedCourses.length) return undefined;
    const byId = new Map(scopedCourses.map((c) => [c.id, c]));
    const savedCourse = savedUnitId ? byId.get(savedUnitId) : undefined;
    const taskCourse = recentTaskUnit
      ? byId.get(recentTaskUnit.unitId)
      : undefined;

    let course: Course | undefined;
    let source: "browse" | "practice" | "start" = "start";
    if (savedCourse && taskCourse) {
      if (recentTaskUnit!.at > savedUpdatedAt) {
        course = taskCourse;
        source = "practice";
      } else {
        course = savedCourse;
        source = "browse";
      }
    } else if (savedCourse) {
      course = savedCourse;
      source = "browse";
    } else if (taskCourse) {
      course = taskCourse;
      source = "practice";
    } else {
      course = firstLesson(scopedCourses);
      source = "start";
    }
    if (!course) return undefined;
    const sameSubject = scopedCourses.filter(
      (c) => c.subject === course!.subject,
    );
    const idx = sameSubject.findIndex((c) => c.id === course!.id);
    const nextCourse =
      idx >= 0 && idx + 1 < sameSubject.length
        ? sameSubject[idx + 1]
        : undefined;
    return { course, source, nextCourse };
  }, [scopedCourses, savedUnitId, savedUpdatedAt, recentTaskUnit]);

  const chineseCourses = useMemo(
    () => scopedCourses.filter((c) => c.subject === "语文"),
    [scopedCourses],
  );
  const mathCourses = useMemo(
    () => scopedCourses.filter((c) => c.subject === "数学"),
    [scopedCourses],
  );

  const visibleCourses = useMemo(() => {
    if (subject === "语文") return chineseCourses;
    if (subject === "数学") return mathCourses;
    return scopedCourses;
  }, [subject, chineseCourses, mathCourses, scopedCourses]);

  const groupedCourses = useMemo(() => {
    const groups: Array<{ key: string; label: string; items: Course[] }> = [];
    const indexByKey = new Map<string, number>();
    for (const c of visibleCourses) {
      const key = `${c.subject}::${c.section}`;
      const existing = indexByKey.get(key);
      if (existing !== undefined) {
        groups[existing].items.push(c);
      } else {
        indexByKey.set(key, groups.length);
        groups.push({
          key,
          label: `${c.subject} · ${c.section}`,
          items: [c],
        });
      }
    }
    return groups;
  }, [visibleCourses]);

  const deletion = useMutation({
    mutationFn: async ({ cid, id }: { cid: string; id: string }) => {
      const response = await children.kb.notes[":id"].$delete({
        param: { cid, id },
      });
      if (!response.ok && response.status !== 404)
        throw Error("删除失败，请重试。");
    },
    onSuccess: async (_result, { cid }) => {
      await cache.invalidateQueries({ queryKey: ["kb", cid] });
      say("校本重点已删除");
    },
  });

  const query = term.trim();
  const search = useQuery({
    queryKey: ["kb", child, bookKey, track, query],
    enabled: !!query || track === "B",
    queryFn: async () => {
      const response = await children.kb.search.$post({
        param: { cid: child },
        json: { track, query },
      });
      if (!response.ok) throw Error("查找失败，请重试。");
      return response.json();
    },
  });

  const courseById = useMemo(
    () => new Map(scopedCourses.map((c) => [c.id, c])),
    [scopedCourses],
  );

  return (
    <section className="stack">
      <div className="kb-header">
        <div>
          <h1>知识库</h1>
          <div className="kb-scope-bar">
            {childScopeLabel && (
              <span className="kb-badge sage">{childScopeLabel}</span>
            )}
            <span>人教版语文、数学 · 资料与进度仅对当前孩子生效</span>
          </div>
        </div>
        {track === "B" ? (
          <button
            type="button"
            className="soft"
            onClick={() => write(true)}
          >
            <NotebookPen />
            录入校本重点
          </button>
        ) : (
          <button
            type="button"
            className="soft"
            disabled={!chineseCourses.length}
            onClick={() => show(true)}
          >
            <Camera />
            拍课本校准词表
          </button>
        )}
      </div>

      <div className="segments">
        {(["A", "B"] as const).map((t) => (
          <button
            type="button"
            key={t}
            aria-pressed={track === t}
            onClick={() => selectTrack(t)}
          >
            {t === "A" ? "课本资料" : "我家资料"}
          </button>
        ))}
      </div>

      <label>
        <Search size={18} />
        {track === "A" ? "查找课本资料" : "查找我家资料"}
        <input
          type="search"
          value={term}
          maxLength={120}
          onChange={(e) => setTerm(e.target.value)}
          placeholder={
            track === "A"
              ? "搜课本单元、课文、生字或知识点"
              : "搜校本重点、校准词表或成长记录"
          }
        />
      </label>

      {note && (
        <p className="success" role="status">
          {note}
        </p>
      )}
      {deletion.error && (
        <div className="kb-alert-row" role="alert">
          <p>{deletion.error.message}</p>
        </div>
      )}
      {search.error && (
        <div className="kb-alert-row" role="alert">
          <p>{search.error.message}</p>
          <button
            type="button"
            className="soft"
            onClick={() => void search.refetch()}
          >
            <RotateCcw size={16} />
            重试查找
          </button>
        </div>
      )}

      {search.isLoading && (query || track === "B") && (
        <p className="muted" role="status">
          {track === "A" ? "正在查找课本资料…" : "正在读取我家资料…"}
        </p>
      )}

      {search.data?.items.map((item) => {
        const matchedCourse = courseById.get(item.node);
        return (
          <article className="sheet stack" key={item.id}>
            <div className="row">
              <span className={"pill source-" + track}>
                {sourceBadgeLabel(track, item.track)}
              </span>
              {matchedCourse && (
                <span className="kb-badge sage">
                  本册同步 · {matchedCourse.subject}
                </span>
              )}
              <h2>{item.title}</h2>
              {track === "B" && item.track === "school_private" && (
                <button
                  type="button"
                  className="link ml-auto"
                  disabled={deletion.isPending}
                  onClick={() => {
                    if (
                      window.confirm(
                        "删除《" + item.title + "》中的这段校本重点？",
                      )
                    ) {
                      say("");
                      deletion.mutate({ cid: child, id: item.id });
                    }
                  }}
                >
                  <Trash2 size={17} />
                  删除
                </button>
              )}
            </div>
            <p>{item.content}</p>
            {matchedCourse && (
              <button
                type="button"
                className="link"
                onClick={() => openCourse(matchedCourse)}
              >
                安排练习
                <ChevronRight />
              </button>
            )}
          </article>
        );
      })}

      {/* Empty states for search results and Track B */}
      {!search.data?.items.length &&
        !search.isLoading &&
        !search.error &&
        (query || track === "B") && (
          <div className="kb-empty-card stack" role="status">
            {track === "B" && !query ? (
              <>
                <h2>
                  <FolderOpen size={20} />
                  {childName ? `${childName}的` : ""}我家资料还是空的
                </h2>
                <p>
                  可以把老师发的校本重点、期中期末复习单或拍课本校准的词表存到这里；孩子做完练习后的订正顿悟也会自动沉淀到我家资料中，不会和其他孩子混淆。
                </p>
                <div className="row">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => write(true)}
                  >
                    <NotebookPen size={17} />
                    录入校本重点
                  </button>
                  <button
                    type="button"
                    className="soft"
                    onClick={() => selectTrack("A")}
                  >
                    <BookOpen size={17} />
                    浏览课本资料
                  </button>
                </div>
              </>
            ) : (
              <>
                <h2>
                  未找到与「{query}」相关的
                  {track === "A" ? "课本资料" : "我家资料"}
                </h2>
                <p>
                  {track === "A"
                    ? `当前查找范围以「${gradeLabel || "本册"}」为主，可以换个更短的关键词（如单元名、生字或题型），或者到「我家资料」中查一查。`
                    : `在「${childName || "当前孩子"}」的我家资料中暂无匹配内容，可以换个关键词，或直接把这条重点录入保存。`}
                </p>
                <div className="row">
                  <button
                    type="button"
                    className="soft"
                    onClick={() => setTerm("")}
                  >
                    清空搜索
                  </button>
                  <button
                    type="button"
                    className="soft"
                    onClick={() => selectTrack(track === "A" ? "B" : "A")}
                  >
                    {track === "A" ? "去我家资料找找" : "去课本资料找找"}
                  </button>
                  {track === "B" && (
                    <button
                      type="button"
                      className="primary"
                      onClick={() => write(true)}
                    >
                      <NotebookPen size={17} />
                      录入校本重点
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

      {/* Track A textbook browsing view (when not searching) */}
      {track === "A" && !query && !scopedCourses.length && (
        <div className="kb-empty-card stack" role="status">
          <h2>
            <BookOpen size={20} />
            {gradeLabel ? `${gradeLabel}暂无内置课本目录` : "当前册次暂无内置课本目录"}
          </h2>
          <p>
            目前内置同步课本覆盖一、二年级人教版语文与数学。你可以把学校资料录入「我家资料」，也可以核对孩子的年级与册次，或直接拍照批改现有作业。
          </p>
          <div className="row">
            <button
              type="button"
              className="primary"
              onClick={() => {
                selectTrack("B");
                write(true);
              }}
            >
              <NotebookPen size={17} />
              录入我家资料
            </button>
            <button
              type="button"
              className="soft"
              onClick={() => navigate("profile")}
            >
              核对档案年级册次
            </button>
            <button
              type="button"
              className="soft"
              onClick={() => open("photo")}
            >
              <Camera size={17} />
              拍照批改作业
            </button>
          </div>
        </div>
      )}

      {track === "A" && !query && scopedCourses.length > 0 && (
        <>
          {resumeInfo && (
            <div className="kb-resume-card stack">
              <div className="kb-resume-head">
                <span className="kb-badge sage">
                  <Clock3 size={13} />
                  {resumeInfo.source === "practice"
                    ? "按最近练习进度继续"
                    : resumeInfo.source === "browse"
                      ? "按上次浏览进度继续"
                      : "从本册同步课本开始"}
                </span>
                <span className="muted">
                  {resumeInfo.course.subject} · {resumeInfo.course.section}
                  {resumeInfo.course.category
                    ? " · " + resumeInfo.course.category
                    : ""}
                </span>
              </div>
              <p className="kb-resume-title">{resumeInfo.course.title}</p>
              <div className="row">
                <button
                  type="button"
                  className="primary"
                  onClick={() => openCourse(resumeInfo.course)}
                >
                  {resumeInfo.source === "start" ? "开始本课练习" : "继续本课练习"}
                  <ChevronRight size={17} />
                </button>
                <button
                  type="button"
                  className="soft"
                  onClick={() => locateCourse(resumeInfo.course)}
                >
                  定位到目录
                </button>
                {resumeInfo.nextCourse && (
                  <button
                    type="button"
                    className="link"
                    onClick={() => openCourse(resumeInfo.nextCourse!)}
                  >
                    下一课：{resumeInfo.nextCourse.title}
                    <ChevronRight size={16} />
                  </button>
                )}
              </div>
            </div>
          )}

          {chineseCourses.length > 0 && mathCourses.length > 0 && (
            <div className="kb-filter-row">
              <div className="row">
                {(
                  [
                    ["全部", scopedCourses.length],
                    ["语文", chineseCourses.length],
                    ["数学", mathCourses.length],
                  ] as const
                ).map(([label, count]) => (
                  <button
                    type="button"
                    key={label}
                    className="soft"
                    aria-pressed={subject === label}
                    onClick={() => selectSubject(label)}
                  >
                    {label}（{count}）
                  </button>
                ))}
              </div>
              <span className="muted">
                共 {visibleCourses.length} 个同步课次
              </span>
            </div>
          )}

          {groupedCourses.map((group) => (
            <div className="kb-section-group" key={group.key}>
              <div className="kb-section-title">
                <span>{group.label}</span>
                <span>{group.items.length} 课</span>
              </div>
              {group.items.map((c) => {
                const isLast =
                  c.id === highlightedUnitId ||
                  (resumeInfo?.source !== "start" &&
                    c.id === resumeInfo?.course.id);
                return (
                  <button
                    type="button"
                    ref={(el) => {
                      if (el) courseRefs.current.set(c.id, el);
                      else courseRefs.current.delete(c.id);
                    }}
                    className={"list-row kb-course-row" + (isLast ? " is-current" : "")}
                    key={c.id}
                    onClick={() => openCourse(c)}
                  >
                    <span>
                      <span className="kb-course-title">
                        {c.title}
                        {isLast && (
                          <span className="kb-badge sage">上次进度</span>
                        )}
                      </span>
                      <small>
                        {c.subject} · {c.section}
                        {c.category ? " · " + c.category : ""}
                        {c.page
                          ? (c.subject === "数学"
                              ? " · 单元起始页 "
                              : " · 第 ") +
                            c.page +
                            " 页"
                          : ""}
                      </small>
                    </span>
                    <b>{c.count} 题</b>
                    <ChevronRight />
                  </button>
                );
              })}
            </div>
          ))}
        </>
      )}

      {writing && (
        <SchoolNote
          key={bookKey}
          child={child}
          childScopeLabel={childScopeLabel}
          ai={ai}
          close={(m) => {
            write(false);
            if (m) {
              say(m);
              setTerm("");
              void cache.invalidateQueries({ queryKey: ["kb", child] });
            }
          }}
        />
      )}
      {drawer && (
        <Calibration
          key={bookKey}
          child={child}
          childScopeLabel={childScopeLabel}
          courses={chineseCourses}
          ai={ai}
          close={(msg) => {
            show(false);
            say(msg);
          }}
        />
      )}
    </section>
  );
}

function Calibration({
  child,
  childScopeLabel,
  courses,
  ai,
  close,
}: {
  child: string;
  childScopeLabel: string;
  courses: Course[];
  ai: boolean;
  close: (m: string) => void;
}) {
  const [unit, pick] = useState(courses[0]?.id ?? "");
  const [words, edit] = useState(courses[0]?.terms.join("、") ?? "");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  async function apply(file?: File) {
    wait(true);
    fail("");
    try {
      const canvas = document.createElement("canvas");
      if (file) await openImage(file, canvas);
      const response = await children.kb.calibrate.$post({
        param: { cid: child },
        json: {
          unit,
          ...(file
            ? { image: canvas.toDataURL("image/jpeg", 0.86) }
            : { words: words.split(/[、，,\s]+/).filter(Boolean) }),
        },
      });
      if (!response.ok) throw Error("请核对课次、照片和词表。");
      const data = await response.json();
      if (!data.saved) {
        edit(data.words.join("、"));
        return;
      }
      await cache.invalidateQueries({ queryKey: ["catalog"] });
      await cache.invalidateQueries({ queryKey: ["kb"] });
      await cache.invalidateQueries({ queryKey: ["family"] });
      close("新词表已保存到我家资料，下次听写生效。");
    } catch (e) {
      fail((e as Error).message);
    } finally {
      wait(false);
    }
  }
  return (
    <div className="drawer scrim">
      <div className="sidepanel stack" role="dialog" aria-modal="true">
        <div className="line">
          <h2>拍课本校准词表</h2>
          <button
            type="button"
            aria-label="关闭"
            onClick={() => close("")}
          >
            <X />
          </button>
        </div>
        {childScopeLabel && (
          <div className="kb-drawer-scope">
            当前校准档案：<strong>{childScopeLabel}</strong>
          </div>
        )}
        {courses.length ? (
          <>
            <label>
              课文
              <select
                value={unit}
                disabled={busy}
                onChange={(e) => {
                  pick(e.target.value);
                  edit(
                    courses
                      .find((c) => c.id === e.target.value)!
                      .terms.join("、"),
                  );
                }}
              >
                {courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="upload">
              <Camera />
              {ai ? "拍照或选择生字表" : "请在下方手动校准"}
              <input
                type="file"
                accept="image/*"
                className="sr-only"
                disabled={busy || !ai}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void apply(file);
                }}
              />
            </label>
            <label>
              核对词表
              <textarea
                rows={8}
                value={words}
                onChange={(e) => edit(e.target.value)}
              />
            </label>
            <button
              type="button"
              className="primary"
              disabled={busy || !words.trim()}
              onClick={() => void apply()}
            >
              <Check />
              {busy ? "处理中…" : "确认校准"}
            </button>
          </>
        ) : (
          <p className="muted">当前册次尚无可校准的语文课文。</p>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}

function SchoolNote({
  child,
  childScopeLabel,
  ai,
  close,
}: {
  child: string;
  childScopeLabel: string;
  ai: boolean;
  close: (message?: string) => void;
}) {
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [subject, setSubject] = useState<"语文" | "数学" | "综合">("数学");
  return (
    <div className="drawer scrim">
      <form
        className="sidepanel stack"
        role="dialog"
        aria-modal="true"
        aria-label="录入校本重点"
        onSubmit={async (e) => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          wait(true);
          fail("");
          try {
            const file = data.get("file");
            let image: string | undefined;
            if (file instanceof File && file.size) {
              const canvas = document.createElement("canvas");
              await openImage(file, canvas);
              image = canvas.toDataURL("image/jpeg", 0.86);
            }
            const content = String(data.get("content") || "").trim();
            if (!content && !image) throw Error("请填写重点或选择照片。");
            const r = await children.kb.notes.$post({
              param: { cid: child },
              json: {
                subject,
                title: String(data.get("title")),
                content,
                image,
              },
            });
            if (!r.ok) throw Error("录入失败，请检查照片与文本后重试。");
            close("已保存 " + (await r.json()).count + " 段校本重点到我家资料");
          } catch (e) {
            fail((e as Error).message);
          } finally {
            wait(false);
          }
        }}
      >
        <div className="line">
          <h2>录入校本重点</h2>
          <button
            type="button"
            disabled={busy}
            aria-label="关闭"
            onClick={() => close()}
          >
            <X />
          </button>
        </div>
        {childScopeLabel && (
          <div className="kb-drawer-scope">
            将存入 <strong>{childScopeLabel}</strong> 的「我家资料」
          </div>
        )}
        <label>
          标题
          <input
            required
            name="title"
            maxLength={100}
            placeholder="例如：第一单元听写易错词、期中复习要点"
          />
        </label>
        <label>
          学科
          <select
            value={subject}
            onChange={(e) => setSubject(e.target.value as typeof subject)}
          >
            <option>数学</option>
            <option>语文</option>
            <option>综合</option>
          </select>
        </label>
        <label>
          重点内容
          <textarea
            name="content"
            maxLength={12000}
            rows={8}
            placeholder="粘贴老师通知、重点句式、易错题提醒等"
          />
        </label>
        {ai && (
          <label>
            拍照识别
            <input type="file" name="file" accept="image/*" />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy}>
          <Check />
          {busy ? "正在保存…" : "保存重点"}
        </button>
      </form>
    </div>
  );
}
