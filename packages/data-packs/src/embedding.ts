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
  const apiKey = env.EMBEDDING_API_KEY || env.GEMINI_API_KEY;
  if (!apiKey) return;
  // Google 专用密钥只发送到官方端点。
  return {
    apiKey,
    baseUrl: (env.EMBEDDING_API_KEY && env.EMBEDDING_BASE_URL) || GOOGLE_URL,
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
export async function embedWithApi(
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
    if (
      res.status === 400 &&
      dimensions &&
      /dimensions/i.test(await res.text())
    ) {
      dimensions = undefined;
      continue;
    }
    if ([429, 503].includes(res.status) && retries < 3) {
      const details = await res.json().catch(() => null);
      const info = details?.error?.details;
      if (
        res.status === 429 &&
        Array.isArray(info) &&
        info.some((d) =>
          d.violations?.some((v: { quotaId?: string }) =>
            v.quotaId?.includes("PerDay"),
          ),
        )
      )
        throw Error("向量服务日额度已用完 HTTP 429");
      const hint = info?.find(
        (d: { retryDelay?: string }) => d.retryDelay,
      )?.retryDelay;
      const seconds = Number.parseFloat(
        res.headers.get("retry-after") ?? hint ?? "0",
      );
      const wait = Number.isFinite(seconds)
        ? Math.min(60000, seconds * 1000)
        : 0;
      await delay(Math.max(wait, 300 * 2 ** retries++));
      continue;
    }
    if (!res.ok) throw Error("向量服务请求失败 HTTP " + res.status);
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
