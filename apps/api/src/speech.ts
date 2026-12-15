import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";

export type Speech = (text: string) => Promise<Uint8Array>;

export function configuredSpeech(): Speech | null {
  const file =
    process.env.ZHIYA_SPEECH_CONFIG ||
    join(homedir(), ".config", "zhiya", "speech.env");
  const env = process.env.MINIMAX_API_KEY
    ? process.env
    : existsSync(file)
      ? parseEnv(readFileSync(file, "utf8"))
      : process.env;
  const {
    MINIMAX_API_KEY: key,
    MINIMAX_TTS_MODEL: model,
    MINIMAX_VOICE_ID: voice,
  } = env;
  if (!key || !model || !voice) return null;
  const base = env.MINIMAX_BASE_URL || "https://api.minimax.cn/v1";
  const url = new URL(base.replace(/\/+$/, "") + "/t2a_v2");
  if (url.protocol !== "https:" || url.username || url.password)
    throw Error("请检查语音服务地址");
  const timeout = Math.min(
    30000,
    Math.max(1000, Number(env.MINIMAX_TIMEOUT_MS) || 15000),
  );
  async function synthesize(text: string) {
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + key,
      },
      body: JSON.stringify({
        model,
        text: text
          .replace(/[＋+]/g, "加")
          .replace(/[−－]/g, "减")
          .replace(/(\d)\s*-\s*(?=\d)/g, "$1减")
          .replaceAll("×", "乘以")
          .replaceAll("÷", "除以")
          .replace(/[=＝]/g, "等于")
          .replaceAll("□", "多少"),
        stream: false,
        output_format: "hex",
        language_boost: "Chinese",
        voice_setting: { voice_id: voice, speed: 0.9 },
        audio_setting: {
          format: "mp3",
          sample_rate: 32000,
          bitrate: 128000,
          channel: 1,
        },
      }),
    });
    if (!response.ok) throw Error("语音请求失败 " + response.status);
    const result = await response.json();
    const audio = result.data?.audio;
    if (
      result.base_resp?.status_code !== 0 ||
      typeof audio !== "string" ||
      !audio.length ||
      audio.length % 2 ||
      !/^[a-f0-9]+$/i.test(audio)
    )
      throw Error("语音合成失败 " + Number(result.base_resp?.status_code));
    return Buffer.from(audio, "hex");
  }
  // 请求尚未完成时，重复点按也共用同一次合成。
  const cache = new Map<string, Promise<Uint8Array>>();
  return (text) => {
    const cached = cache.get(text);
    if (cached) return cached;
    const pending = synthesize(text).catch((error) => {
      if (cache.get(text) === pending) cache.delete(text);
      throw error;
    });
    if (cache.size >= 48) cache.delete(cache.keys().next().value!);
    cache.set(text, pending);
    return pending;
  };
}
