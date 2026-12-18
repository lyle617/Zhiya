import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
export const EMBEDDING_DIMS = 768;
export const LOCAL_MODEL = "zhiya-local-ngram-v2";
export const GOOGLE_MODEL = "gemini-embedding-2";
export const GOOGLE_URL =
  "https://generativelanguage.googleapis.com/v1beta/openai/";
export type EmbeddingConfig = {
  baseUrl: string;
  model: string;
  apiKey: string;
  dims?: number;
  timeoutMs?: number;
  onUsage?: (tokens: number) => void;
};
export function embeddingConfig(
  env: Record<string, string | undefined>,
): EmbeddingConfig | undefined {
  const custom = env.EMBEDDING_API_KEYS || env.EMBEDDING_API_KEY;
  const apiKey = custom || env.GEMINI_API_KEYS || env.GEMINI_API_KEY;
  if (!apiKey) return;
  return {
    apiKey,
    baseUrl:
      (custom ? env.EMBEDDING_BASE_URL : env.GEMINI_BASE_URL) || GOOGLE_URL,
    model: env.EMBEDDING_MODEL || GOOGLE_MODEL,
  };
}
export function quantizeInt8(values: number[], dims = EMBEDDING_DIMS) {
  const vector = values.slice(0, dims);
  if (!vector.every(Number.isFinite)) throw Error("向量包含无效数值");
  const norm = Math.hypot(...vector) || 1;
  const result = new Int8Array(dims);
  vector.forEach((v, i) => (result[i] = Math.round((v / norm) * 127)));
  return result;
}
export function embed(input: string, dims = EMBEDDING_DIMS) {
  const x = input
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\d]/gu, "");
  const values = Array<number>(dims).fill(0);
  for (let i = 0; i < x.length; i++) {
    let hash = 2166136261;
    for (let k = 0; k < 3 && i + k < x.length; k++) {
      hash = Math.imul(hash ^ x.charCodeAt(i + k), 16777619);
      values[(hash >>> 0) % dims] += (hash < 0 ? -1 : 1) * (k + 1);
    }
  }
  return quantizeInt8(values, dims);
}
export function embeddingKeys(value: string) {
  return [...new Set(value.split(/[\s,，]+/).filter(Boolean))];
}
const blocked = new Map<string, { until: number; error: Error }>();

class CredentialError extends Error {
  readonly cooldown: number;
  constructor(message: string, cooldown: number) {
    super(message);
    this.cooldown = cooldown;
  }
}

export async function embedWithApi(
  text: string,
  config: EmbeddingConfig,
): Promise<Int8Array> {
  let last: Error | undefined;
  const keys = embeddingKeys(config.apiKey);
  if (keys.length === 1)
    return requestVector(text, { ...config, apiKey: keys[0] });
  for (const apiKey of keys) {
    const id = createHash("sha256")
      .update(JSON.stringify([config.baseUrl, config.model, apiKey]))
      .digest("hex");
    const block = blocked.get(id);
    if (block && block.until > Date.now()) {
      last = block.error;
      continue;
    }
    blocked.delete(id);
    try {
      return await requestVector(text, { ...config, apiKey });
    } catch (e) {
      if (!(e instanceof CredentialError)) throw e;
      blocked.set(id, { until: Date.now() + e.cooldown, error: e });
      last = e;
    }
  }
  throw last ?? Error("未配置向量密钥");
}

async function requestVector(
  text: string,
  config: EmbeddingConfig,
): Promise<Int8Array> {
  const url = config.baseUrl.replace(/\/+$/, "") + "/embeddings";
  const dims = config.dims ?? EMBEDDING_DIMS;
  let dimensions: number | undefined = dims;
  let retries = 0;
  for (;;) {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + config.apiKey,
        "Content-Type": "application/json",
      },
      redirect: "error",
      body: JSON.stringify({ input: text, model: config.model, dimensions }),
      signal: AbortSignal.timeout(config.timeoutMs ?? 30000),
    }).catch(() => {
      throw Error("向量服务连接失败");
    });
    if (!res.ok) {
      const body = await res.text();
      if (res.status === 400 && dimensions && /dimensions/i.test(body)) {
        dimensions = undefined;
        continue;
      }
      if (
        [401, 402, 403].includes(res.status) ||
        (res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(body))
      )
        throw new CredentialError(
          "向量凭据不可用 HTTP " + res.status,
          15 * 60000,
        );
      let info: { retryDelay?: string; violations?: { quotaId?: string }[] }[] =
        [];
      try {
        const details = JSON.parse(body)?.error?.details;
        if (Array.isArray(details)) info = details;
      } catch {
        /* 非 JSON 错误仅记录状态码 */
      }
      const hint = info.find((d) => d.retryDelay)?.retryDelay;
      const seconds = Number.parseFloat(
        res.headers.get("retry-after") ?? hint ?? "0",
      );
      if (
        res.status === 429 &&
        info.some((d) =>
          d.violations?.some((v) => v.quotaId?.includes("PerDay")),
        )
      ) {
        const cooldown =
          Number.isFinite(seconds) && seconds > 0
            ? seconds * 1000 + 1000
            : 3600000;
        throw new CredentialError("向量服务日额度已用完 HTTP 429", cooldown);
      }
      if (![429, 503].includes(res.status) || retries >= 3)
        throw Error("向量服务请求失败 HTTP " + res.status);
      const wait = Number.isFinite(seconds)
        ? Math.min(60000, seconds * 1000)
        : 0;
      await delay(Math.max(wait, 300 * 2 ** retries++));
      continue;
    }
    const data = await res.json().catch(() => {
      throw Error("向量服务响应无效");
    });
    const vector = data?.data?.[0]?.embedding;
    if (
      !Array.isArray(vector) ||
      vector.length < dims ||
      !vector.slice(0, dims).some((v) => v !== 0)
    )
      throw Error("向量维度或内容无效");
    config.onUsage?.(Number(data.usage?.total_tokens) || 0);
    return quantizeInt8(vector, dims);
  }
}
