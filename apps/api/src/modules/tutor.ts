import { enqueueReflection } from "./profiles.ts";
import { dictationStatus } from "./dictation.ts";
import type { Attempt } from "../growth.ts";
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { Env } from "../middleware/auth.ts";
import { courses, units, dateKey, type Services } from "../context.ts";
import { InputError } from "@zhiya/shared";
import { questionRef, answerInput } from "@zhiya/shared";
import { analyze, guide } from "../coaching.ts";
import { grade } from "../questions.ts";
import { saveProgress } from "../db/task-history.ts";
export function tutor({
  db,
  getTask,
  lastGuide,
  canShowExample,
  speech,
  provider,
  authorize,
  transaction,
}: Services) {
  return new Hono<Env>()
    .post(
      "/api/asr",
      zValidator(
        "json",
        z.object({
          audio: z.string().max(7000000),
          hint: z.string().trim().max(120).optional(),
        }),
      ),
      async (c) => {
        const { audio, hint } = c.req.valid("json");
        const match =
          /^data:(audio\/(?:webm|mp4|mpeg|ogg|wav)(?:;codecs=[^;,\r\n]+)?);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
            audio,
          );
        if (!match) throw new InputError("音频格式无效。");
        const bytes = Buffer.from(match[2], "base64");
        if (
          !bytes.length ||
          bytes.length > 5 * 1024 * 1024 ||
          bytes.toString("base64").replace(/=+$/, "") !==
            match[2].replace(/=+$/, "")
        )
          throw new InputError("请选择 5 MB 以内的录音。");
        const text = await provider.transcribeAudio(bytes, match[1], hint);
        authorize(c.get("token"), c.get("child"));
        return c.json({ text });
      },
    )
    .post(
      "/api/speech",
      zValidator(
        "json",
        questionRef.extend({ kind: z.enum(["read", "hint"]) }).strict(),
      ),
      async (c) => {
        const { task, index, kind } = c.req.valid("json");
        const child = c.get("child");
        const row = getTask(task);
        if (
          !child ||
          !row ||
          row.child !== child ||
          index >
            Math.max(
              JSON.parse(row.progress).length,
              row.kind === "dictation" ? dictationStatus(db, task) : 0,
            )
        )
          return c.json({ error: "请打开当前练习" }, 403);
        const item = JSON.parse(row.items)[index];
        const text =
          kind === "hint"
            ? lastGuide(task, index)?.hint
            : item?.voice || item?.stem;
        if (!item || !text) return c.json({ error: "没有可朗读的内容" }, 404);
        if (!speech) return c.json({ fallbackText: String(text) });
        let mp3;
        try {
          mp3 = await speech(text);
        } catch {
          authorize(c.get("token"), child);
          return c.json({ fallbackText: String(text) });
        }
        authorize(c.get("token"), child);
        return c.body(new Uint8Array(mp3), 200, {
          "Content-Type": "audio/mpeg",
        });
      },
    )
    .post("/api/diagnose", zValidator("json", questionRef), async (c) => {
      const { task, index } = c.req.valid("json");
      const row = getTask(task);
      const first = row && JSON.parse(row.progress)[index];
      if (
        !row ||
        !first ||
        first.correct ||
        !provider.available("socratic_tutor")
      )
        throw new InputError("请选择已答错的题目并配置 AI 服务。");
      const item = JSON.parse(row.items)[index];
      const unit = units.find((u: any) => u.id === item.unit);
      if (!unit || item.voice) throw new InputError("请家长对照教材核对。");
      const result = await analyze(item, unit, first.value, provider);
      authorize(c.get("token"), null);
      return c.json(result);
    })
    .post(
      "/api/hint",
      zValidator(
        "json",
        questionRef.extend({
          level: z.number().int().min(1).max(3).default(1),
        }),
      ),
      async (c) => {
        const { task, index, level } = c.req.valid("json");
        const child = c.get("child");
        const row = getTask(task);
        if (!row || row.child !== child)
          return c.json({ error: "请刷新进度" }, 403);
        const progress: Attempt[] = JSON.parse(row.progress);
        const first = progress[index];
        const item = JSON.parse(row.items)[index];
        const unit = units.find((u: any) => u.id === item?.unit);
        if (
          !unit ||
          item.voice ||
          index > progress.length ||
          first?.correct ||
          first?.correction
        )
          return c.json({ error: "这道题现在不能使用提示" }, 409);
        const last = lastGuide(task, index);
        if (last && last.level >= level) return c.json(last);
        if (
          level !== (last?.level ?? 0) + 1 ||
          (level === 3 && !canShowExample(task, index, item))
        )
          return c.json({ error: "先试试上一步吧。" }, 409);
        const step = await guide(item, unit, level);
        authorize(c.get("token"), child);
        if (getTask(task)?.progress !== row.progress)
          return c.json({ error: "进度已更新，请刷新。" }, 409);
        db.prepare("INSERT OR IGNORE INTO coaching VALUES(?,?,?,?)").run(
          task,
          index,
          level,
          JSON.stringify(step),
        );
        return c.json(lastGuide(task, index)!);
      },
    )
    .post("/api/answer", zValidator("json", answerInput), (c) => {
      const input = c.req.valid("json");
      const row = getTask(input.task);
      if (!row || row.child !== c.get("child"))
        return c.json({ error: "仅当前孩子可作答" }, 403);
      if (row.kind === "dictation" && dictationStatus(db, row.id))
        return c.json({ error: "已开始纸笔听写，请回清单继续。" }, 409);
      const item = JSON.parse(row.items)[input.index];
      const progress = JSON.parse(row.progress);
      if (
        !item ||
        input.index > progress.length ||
        (progress[input.index] && progress[input.index].value !== input.value)
      )
        return c.json({ error: "进度已改变，请刷新" }, 409);
      if (input.index === progress.length) {
        if (item.options && !item.options.includes(input.value))
          throw new InputError("请选择一个选项");
        const helped =
          !!lastGuide(row.id, input.index) ||
          !!db
            .prepare("SELECT 1 FROM hints WHERE task=? AND seq=?")
            .get(row.id, input.index);
        progress.push({
          value: input.value,
          correct: grade(item, input.value),
          help: helped,
          at: Date.now(),
        });
        transaction(() => {
          saveProgress(db, row, progress, input.index);
          const attempt = progress[input.index];
          enqueueReflection(db, row.child, {
            topic: item.unit,
            correct: attempt.correct,
            ref: row.id + ":" + input.index,
            label: attempt.correct
              ? attempt.help
                ? "借助提示完成练习"
                : "独立完成练习"
              : "练习需要订正",
            detail: item.stem,
          });
        });
      }
      return c.json({
        reply: progress[input.index],
        ...(progress[input.index].correct || progress[input.index].correction
          ? { answer: item.answer, explanation: item.explanation }
          : {}),
      });
    });
}
