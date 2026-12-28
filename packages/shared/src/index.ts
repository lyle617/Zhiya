import { z } from "zod";
export const grades = [1, 2, 3, 4, 5, 6] as const;
export const gradeNames = ["一", "二", "三", "四", "五", "六"] as const;
export const gradeTrack = (grade: number) =>
  grade <= 3 ? "低龄轨" : "中高龄轨";
export const errorCodes = {
  unauthorized: "AUTH_REQUIRED",
  forbidden: "FORBIDDEN",
  conflict: "CONFLICT",
  invalid: "INVALID_INPUT",
  missing: "NOT_FOUND",
} as const;
export const lifecycle = z.enum(["red_bud", "yellow_bud", "green_leaf"]);
export const versions = z.record(z.string(), z.string().max(50));
export const policy = z
  .object({
    examMode: z.boolean().optional(),
    autoFeedback: z.boolean().optional(),
  })
  .catchall(z.union([z.boolean(), z.number(), z.string()]));
export const profile = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(12),
  grade: z.number().int().min(1).max(6),
  term: z.enum(["上", "下"]),
  minutes: z.union([z.literal(10), z.literal(15), z.literal(20)]),
  interests: z.string().trim().max(60),
  textbookVersions: versions.optional(),
  policy: policy.optional(),
});
export const ChildProfile = profile.extend({
  starsCount: z.number().int().nonnegative().default(0),
  id: z.string().uuid(),
  textbookVersions: versions,
  policy,
});
export type ChildProfile = z.infer<typeof ChildProfile>;
export const Box2D = z
  .tuple([z.number(), z.number(), z.number(), z.number()])
  .refine(
    ([x, y, w, h]) =>
      x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= 100 && y + h <= 100,
  );
export type Box2D = z.infer<typeof Box2D>;
export const GradingItem = z.object({
  number: z.string(),
  stem: z.string(),
  value: z.string(),
  answer: z.string(),
  box: Box2D.optional(),
  unit: z.string(),
  status: z.enum(["pending", "accept", "ignore"]),
  reason: z.string(),
  archived: z.boolean(),
});
export type GradingItem = z.infer<typeof GradingItem>;
export const MistakeRecord = z.object({
  childId: z.string(),
  pluginType: z.string(),
  drillPayload: z.record(z.string(), z.unknown()),
  lifecycleState: lifecycle,
  errorTag: z.string(),
  answer: z.string(),
});
export type MistakeRecord = z.infer<typeof MistakeRecord>;
export const CompactStudentProfile = z.object({
  childId: z.string(),
  summary: z.string(),
  strengths: z.array(z.string()),
  weaknesses: z.array(z.string()),
  updatedAt: z.number(),
});
export type CompactStudentProfile = z.infer<typeof CompactStudentProfile>;
export const PracticePluginMeta = z.object({
  type: z.string(),
  subject: z.enum(["语文", "数学", "英语"]),
  gradeRange: z.tuple([z.number(), z.number()]),
  supportedSkins: z.array(z.string()),
});
export type PracticePluginMeta = z.infer<typeof PracticePluginMeta>;
export const drillType = z.enum([
  "cn.pinyin_to_word",
  "cn.word_to_pinyin",
  "math.calc_choice",
]);
export type DrillType = z.infer<typeof drillType>;
export const gameMode = z.enum([
  "fishing",
  "space_launch",
  "memory_flip",
  "dino_bridge",
  "lego_tower",
  "bubble_pop",
  "match_pairs",
]);
export type GameMode = z.infer<typeof gameMode>;
export const drillNames: Record<DrillType, string> = {
  "cn.pinyin_to_word": "看拼音选词语",
  "cn.word_to_pinyin": "看词语选拼音",
  "math.calc_choice": "计算题选答案",
};
export const gameNames: Record<GameMode, string> = {
  fishing: "深海钓鱼",
  space_launch: "星际发射",
  memory_flip: "记忆翻牌",
  dino_bridge: "🦖 恐龙过河",
  lego_tower: "🧱 乐高拼塔",
  bubble_pop: "🫧 泡泡点点乐",
  match_pairs: "🔗 配对消消乐",
};
export const spec = z.object({
  unit: z.string().max(100),
  count: z.number().int().min(3).max(6),
  mode: z.enum(["bank", "ai"]),
  kind: z.enum([
    "sync",
    "mistake",
    "transfer",
    "weak",
    "unit",
    "print",
    "oral",
    "dictation",
    "challenge",
    "interactive_drill",
  ]),
  pluginType: drillType.optional(),
  gameMode: gameMode.optional(),
  original: z.string().max(300).optional(),
  cause: z.string().max(300).optional(),
});
export const plan = z.object({
  child: z.string().uuid(),
  key: z.string().uuid(),
  items: z.array(spec).min(1).max(4),
});
export const questionRef = z.object({
  task: z.string().uuid(),
  index: z.number().int().nonnegative(),
});
export const answerInput = z.object({
  task: z.string().uuid(),
  index: z.number().int().nonnegative(),
  value: z.string().trim().min(1).max(80),
});

export class InputError extends Error {}

export const ASR_SAMPLE_RATE = 16000;

// 单声道 PCM16，小端序。输入已重采样到 ASR_SAMPLE_RATE。
export function encodeAsrWav(samples: Float32Array) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = new TextEncoder();
  bytes.set(ascii.encode("RIFF"));
  view.setUint32(4, bytes.length - 8, true);
  bytes.set(ascii.encode("WAVEfmt "), 8);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, ASR_SAMPLE_RATE, true);
  view.setUint32(28, ASR_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  bytes.set(ascii.encode("data"), 36);
  view.setUint32(40, bytes.length - 44, true);
  for (let i = 0; i < samples.length; i++) {
    const value = Math.min(1, Math.max(-1, samples[i]));
    view.setInt16(
      44 + i * 2,
      Math.round(value * (value < 0 ? 32768 : 32767)),
      true,
    );
  }
  return bytes;
}
