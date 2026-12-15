import { hc } from "hono/client";
import type { AppType } from "../../api/src/workbench";
import type { Attempt, Goal } from "../../api/src/growth";
import type { Guide } from "../../api/src/coaching";
export type { Goal };
import { create } from "zustand";
import { QueryClient } from "@tanstack/react-query";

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
  terms: string[];
  method: string;
  goal: string;
  count: number;
};
export type Profile = {
  id: string;
  name: string;
  grade: number;
  term: "上" | "下";
  interests: string;
  minutes: 10 | 15 | 20;
};
export type Item = {
  guide?: Guide;
  canExample?: boolean;
  stem: string;
  unit: string;
  answer?: string;
  explanation?: string;
  voice?: string;
  options?: string[];
};
export type Task = {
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
  locked: boolean;
  role: "child" | "parent";
  children: Profile[];
  tasks: Task[];
  growth: Goal[];
  papers: {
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
    words: number;
    types: string[];
  }[];
  hasPin: boolean;
  ai: boolean;
  pack: string;
  reviews: {
    id: string;
    child: string;
    kind: string;
    body: string;
    created: number;
  }[];
};
export type Action = (endpoint: string, body: unknown) => Promise<any>;
export async function send(path: string, body: unknown) {
  const r = await fetch("/api/" + path, {
    method: "POST",
    headers: { "X-Zhiya": "1", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await r.json();
  if (!r.ok)
    throw Error(
      json.error && typeof json.error === "string"
        ? json.error
        : "请检查填写的内容。",
    );
  return json;
}
export async function fetchState(): Promise<State> {
  const r = await client.state.$post();
  if (!r.ok) throw Error("读取家庭资料失败");
  return (await r.json()) as State;
}
export const useView = create<{
  page: string;
  profile: string;
  navigate: (page: string) => void;
  select: (profile: string) => void;
}>((set) => ({
  page: "home",
  profile: sessionStorage.getItem("child") || "",
  navigate: (page) => {
    set({ page });
    window.scrollTo(0, 0);
  },
  select: (profile) => {
    sessionStorage.setItem("child", profile);
    set({ profile, page: "home" });
  },
}));
export const labels: Record<string, string> = {
  sync: "同步练习",
  mistake: "错题追练",
  transfer: "举一反三",
  weak: "薄弱强化",
  unit: "单元小测",
  print: "巩固卷",
  oral: "口算热身",
  dictation: "生字听写",
  challenge: "互动闯关",
  revisit: "隔天复习",
  paper: "拍照批改",
};
export const needsCorrection = (p?: Attempt) =>
  p?.correct === false && !p.correction;
export const localDay = (at: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(at);
export const completed = (task: Task) =>
  task.progress.length === task.items.length;
export const gradeName = (p: Profile) =>
  (p.grade === 1 ? "一" : "二") + "年级" + p.term + "册";
