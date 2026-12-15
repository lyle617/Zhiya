import type { Database } from "./db/client.ts";
import type { auth } from "./middleware/auth.ts";
import type { Provider } from "./provider.ts";
import type { Speech } from "./speech.ts";
import { exampleFor, type Guide } from "./coaching.ts";
import { bank } from "../../../practice/bank.mjs";
import { dayOf } from "./growth.ts";
export const courses = bank.units.filter((u: any) => !u.extension);
export const units = courses.map((u: any) => ({
  id: u.id,
  title: u.title,
  section: u.section,
  subject: u.subject,
  grade: u.grade,
  term: u.term,
  page: u.page,
  count: u.items.length,
  terms: u.terms || [],
  goal: u.goal,
  method: u.method,
}));
export const dateKey = () => dayOf(Date.now());
export function createContext(
  store: Database,
  security: ReturnType<typeof auth>,
  provider: Provider | null,
  speech: Speech | null,
) {
  const { db } = store;
  const lastGuide = (task: string, index: number): Guide | undefined => {
    const record = db
      .prepare(
        "SELECT body FROM coaching WHERE task=? AND seq=? ORDER BY level DESC LIMIT 1",
      )
      .get(task, index);
    if (record) return JSON.parse(String(record.body));
  };
  function canShowExample(
    task: string,
    index: number,
    item: Parameters<typeof exampleFor>[0],
  ) {
    return (
      !!exampleFor(item) &&
      Number(
        db
          .prepare("SELECT count(*) AS n FROM retries WHERE task=? AND seq=?")
          .get(task, index)?.n,
      ) >= 3
    );
  }
  return {
    ...store,
    authorize: security.authorize,
    setting: security.setting,
    lock: security.lock,
    lastGuide,
    canShowExample,
    provider,
    speech,
  };
}
export type Services = ReturnType<typeof createContext>;
