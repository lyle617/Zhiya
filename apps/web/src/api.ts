import {
  type DrillType,
  type GameMode,
  gradeNames,
  type ChildProfile,
} from "@zhiya/shared";
import { hc, type InferRequestType, type InferResponseType } from "hono/client";
import type { AppType } from "../../api/src/workbench";
import type { Attempt, Goal } from "../../api/src/growth";
import type { Guide } from "../../api/src/coaching";
export type { Goal };
import { create } from "zustand";
import { QueryClient } from "@tanstack/react-query";

export function uuid(): string {
  const native = globalThis.crypto?.randomUUID?.();
  if (native) return native;
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

export const client = hc<AppType>("/", { headers: { "X-Zhiya": "1" } }).api;
export const cache = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } },
});
export type Course = {
  id: string;
  title: string;
  section: string;
  subject: string;
  grade: number;
  term: string;
  page: number;
  category?: string;
  reviewYear?: number;
  subtitle?: string;
  terms: string[];
  method: string;
  goal: string;
  count: number;
};
export type Profile = ChildProfile;
export type Item = {
  cropFile?: string;
  subject?: string;
  guide?: Guide;
  canExample?: boolean;
  stem: string;
  unit: string;
  answer?: string;
  explanation?: string;
  voice?: string;
  dictation?: boolean;
  options?: string[];
};
export type Task = {
  plannedCount?: number;
  written?: number;
  origin?: "free_drill" | "assigned_drill";
  paperId?: string;
  paperResolved?: number;
  paperIgnored?: number;
  paperMissing?: number;
  self?: boolean;
  paperStatus?: "printed" | "partial" | "graded";
  solvedCount?: number;
  started?: boolean;
  pluginType?: DrillType;
  gameMode?: GameMode;
  id: string;
  kind: string;
  title: string;
  day: string;
  child: string;
  created: number;
  items: Item[];
  progress: Attempt[];
};
export type State = {
  islands: {
    mode: GameMode;
    subject: DrillType;
    clears: number;
    nextCount: number;
  }[];
  needsConfirmation: boolean;
  recitations: InferResponseType<
    typeof client.history.$get,
    200
  >["recitations"];
  locked: boolean;
  role: "child" | "parent";
  children: Profile[];
  tasks: Task[];
  growth: Goal[];
  correctCount: number;
  papers: {
    taskId?: string;
    archived?: number;
    missing?: string[];
    id: string;
    child: string;
    total: number;
    pending: number;
    created: number;
  }[];
  today: string;
  courses: Course[];
  chinese: {
    id: string;
    title: string;
    section: string;
    category?: string;
    subtitle?: string;
    page?: number;
    words: number;
    types: string[];
  }[];
  ai: boolean;
  features: { vision: boolean; essay: boolean; tutor: boolean; asr: boolean };
  pack: string;
  reviews: {
    id: string;
    child: string;
    kind: string;
    body: string;
    created: number;
  }[];
};
type Endpoints = typeof client;
type Path = {
  [K in keyof Endpoints]: Endpoints[K] extends { $post: unknown } ? K : never;
}[keyof Endpoints];
type Post<K extends Path> = Endpoints[K]["$post"];
export type Body<K extends Path> =
  InferRequestType<Post<K>> extends { json: infer B } ? B : never;
export type Endpoint = Exclude<Path, "state" | "speech">;
export async function send<K extends Endpoint>(
  path: K,
  body: Body<K>,
): Promise<InferResponseType<Post<K>, 200>> {
  const call = client[path].$post as (arg: {
    json: Body<K>;
  }) => Promise<Response>;
  const response = await call({ json: body });
  const json = await response.json();
  if (!response.ok)
    throw Error(
      typeof json.error === "string" ? json.error : "请检查填写的内容。",
    );
  return json;
}
export type Action = typeof send;
export async function refreshFamily() {
  await cache.invalidateQueries({ queryKey: ["receipts"] });
  await cache.invalidateQueries({ queryKey: ["family"] });
}
export async function listPlugins() {
  const response = await client.plugins.$get();
  if (!response.ok) throw Error("加载闯关题型失败");
  return (await response.json()).plugins;
}
export async function batchDrill(
  type: DrillType,
  seed: number,
  task?: Task,
  count = 4,
) {
  const response = await client.drills.batch.$post({
    json: {
      type,
      seed,
      count: task?.plannedCount ?? task?.items.length ?? count,
      taskId: task?.id,
    },
  });
  if (!response.ok) throw Error("闯关加载失败，请回清单确认任务。");
  return response.json();
}
export async function generateDrill(
  type: string,
  seed: number,
  retryId?: string,
  unit?: string,
) {
  const response = await client.drills.generate.$post({
    json: { type, seed, retryId, unit },
  });
  if (!response.ok) throw Error("本册暂时没有这类题，请换一种练习。");
  return response.json();
}
export async function submitDrill(id: string, answer: string, mode: GameMode) {
  const response = await client.drills.submit.$post({
    json: { id, answer, mode },
  });
  if (!response.ok) throw Error("提交失败，请重试。");
  return response.json();
}
export async function fetchState(
  selected: string,
  full: boolean,
): Promise<State> {
  let r = await client.state.$post({
    query: selected ? { childId: selected } : {},
  });
  if (r.status === 403 && selected) r = await client.state.$post({ query: {} });
  if (!r.ok) throw Error("读取家庭资料失败");
  const state = await r.json();
  if (state.locked) return state as State;
  const { childId, role } = state;
  const query = { childId };
  const courses = await cache.fetchQuery({
    queryKey: [
      "catalog",
      role,
      childId,
      state.children.find((p) => p.id === childId)?.grade,
      state.children.find((p) => p.id === childId)?.term,
    ],
    staleTime: Infinity,
    queryFn: async () => {
      const result = await client.courses.$get({ query });
      if (!result.ok) throw Error("加载课程失败");
      return result.json();
    },
  });
  const history = await cache.fetchQuery({
    queryKey: ["receipts", role, childId, full],
    staleTime: 60000,
    queryFn: async () => {
      const result = await client.history.$get({
        query: { childId, view: full ? "full" : "recent" },
      });
      if (!result.ok) throw Error("读取回执失败");
      return result.json();
    },
  });
  const current = new Set(state.tasks.map((t) => t.id));
  return {
    ...state,
    ...courses,
    ...history,
    tasks: [...state.tasks, ...history.tasks.filter((t) => !current.has(t.id))],
  } as State;
}
// Browser history entries are private to this login and selected child.
// A reload keeps the current entry, while account changes retire its scope.
const viewStorage =
  typeof window === "undefined" ? undefined : window.sessionStorage;
const viewScope = viewStorage?.getItem("view-scope") || uuid();
viewStorage?.setItem("view-scope", viewScope);
function restoredPage(entry: History["state"]) {
  return entry?.scope === viewScope &&
    entry.profile === (sessionStorage.getItem("child") || "") &&
    typeof entry.page === "string"
    ? entry.page
    : "home";
}
export const useView = create<{
  guideVersion: number;
  page: string;
  profile: string;
  navigate: (page: string, replace?: boolean) => void;
  select: (profile: string) => void;
}>((set, get) => ({
  guideVersion: 0,
  page: typeof window === "undefined" ? "home" : restoredPage(history.state),
  profile: viewStorage?.getItem("child") || "",
  navigate: (page, replace = false) => {
    if (page === get().page) return;
    const entry = { page, scope: viewScope, profile: get().profile };
    if (replace) history.replaceState(entry, "");
    else history.pushState(entry, "");
    set({ page });
    window.scrollTo(0, 0);
  },
  select: (profile) => {
    sessionStorage.setItem("child", profile);
    history.replaceState({ scope: viewScope, page: "home", profile }, "");
    set({ profile, page: "home" });
    window.scrollTo(0, 0);
  },
}));
if (typeof window !== "undefined") {
  window.addEventListener("popstate", (e) => {
    useView.setState({ page: restoredPage(e.state) });
  });
}
export const labels: Record<string, string> = {
  sync: "同步练习",
  mistake: "错题追练",
  transfer: "举一反三",
  weak: "薄弱强化",
  unit: "单元小测",
  print: "巩固卷",
  oral: "口算热身",
  dictation: "生字听写",
  challenge: "语文专项",
  interactive_drill: "互动闯关",
  revisit: "隔天复习",
  paper: "拍照批改",
};
export const needsCorrection = (p?: Attempt) =>
  p?.correct === false && !p.correction;
export const localDay = (at: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(at);
export const completed = (task: Task) =>
  task.paperStatus === "graded" ||
  (task.solvedCount ?? task.progress.length) ===
    (task.plannedCount ?? task.items.length);
export const gradeName = (p: Profile) =>
  gradeNames[p.grade - 1] + "年级" + p.term + "册";

type LessonLabel = Pick<
  Course,
  "id" | "section" | "title" | "category" | "subtitle"
>;
export function firstLesson<T extends LessonLabel>(lessons: T[]) {
  return (
    lessons.find(
      (u) => u.category !== "入学教育" && !u.id.includes(".intro-"),
    ) ?? lessons[0]
  );
}
export function lessonLabel(u: LessonLabel) {
  const lesson = [u.title, u.subtitle].filter(Boolean).join(" · ");
  if (u.id.startsWith("cnm_"))
    return [u.category, u.section, lesson].filter(Boolean).join(" · ");
  return [u.section, [u.category, lesson].filter(Boolean).join(" ")].join(
    " · ",
  );
}
