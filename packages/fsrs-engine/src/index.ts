import {
  createEmptyCard,
  fsrs,
  Rating,
  type Grade,
  type Card,
  type CardInput,
} from "ts-fsrs";
export { Rating, type Grade, type Card, type CardInput };
export type Behavior = {
  correct: boolean;
  hintsUsed: number;
  durationMs: number;
  isQuickOral: boolean;
};
export function mapBehaviorToRating(b: Behavior): Grade {
  if (!b.correct) return Rating.Again;
  if (b.hintsUsed > 0 || b.durationMs > 90000) return Rating.Hard;
  if (b.isQuickOral && b.durationMs > 0 && b.durationMs <= 5000)
    return Rating.Easy;
  return Rating.Good;
}
const engine = (request_retention: number) =>
  fsrs({ request_retention, enable_fuzz: false, enable_short_term: false });
const standard = engine(0.9),
  exam = engine(0.95);
export function schedule(
  card: CardInput | undefined,
  now: number,
  rating: Grade,
  examMode = false,
) {
  return (examMode ? exam : standard).next(
    card ?? createEmptyCard(new Date(now)),
    new Date(now),
    rating,
  );
}
export const dailyLimit = (grade: number) => (grade <= 3 ? 5 : 8);
export function releaseDue<T extends { due: number }>(
  items: T[],
  grade: number,
  now: number,
  used = 0,
) {
  const due = items.filter((x) => x.due <= now).sort((a, b) => a.due - b.due);
  const cap = dailyLimit(grade);
  // 长假后先从半天配额开始，逐步消化逾期卡。
  const backlog = due.length > cap && due[0].due <= now - 7 * 86400000;
  return due.slice(0, Math.max(0, (backlog ? Math.ceil(cap / 2) : cap) - used));
}
