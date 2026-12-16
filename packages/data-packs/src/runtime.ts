import { createDecipheriv, scryptSync } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { EmbeddingConfig } from "./embedding.ts";

export function familyFile(directory: string) {
  const legacy = join(directory, "family.sqlite");
  return (
    process.env.FAMILY_DB_PATH ||
    (existsSync(legacy) ? legacy : join(directory, "family.db"))
  );
}
export function readMasterSecret() {
  if (process.env.MASTER_SECRET) return process.env.MASTER_SECRET;
  const file = join(homedir(), ".config", "zhiya", "master.key");
  if (!existsSync(file)) return;
  const stat = statSync(file);
  if (!stat.isFile() || stat.mode & 0o077)
    throw Error("请将本机主密钥文件权限设置为 0600");
  return readFileSync(file, "utf8").trim();
}
export function unseal(secret: string, bytes: Buffer, context: string) {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    scryptSync(secret, bytes.subarray(0, 16), 32),
    bytes.subarray(16, 28),
  );
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(bytes.subarray(28, 44));
  return Buffer.concat([decipher.update(bytes.subarray(44)), decipher.final()]);
}

export function savedEmbedding(file: string): EmbeddingConfig | undefined {
  if (!existsSync(file)) return;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (
      !db
        .prepare(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_route_configs'",
        )
        .get()
    )
      return;
    const row = db
      .prepare(
        "SELECT base_url,model_id,encrypted_api_key,timeout_ms FROM ai_route_configs WHERE task_key='embedding'",
      )
      .get();
    if (!row?.encrypted_api_key) return;
    const secret = readMasterSecret();
    if (!secret) throw Error("请配置 MASTER_SECRET 以使用已保存的向量路由");
    const baseUrl = String(row.base_url);
    const apiKey = unseal(
      secret,
      Buffer.from(String(row.encrypted_api_key), "base64"),
      "embedding|" + baseUrl,
    ).toString();
    return {
      baseUrl,
      model: String(row.model_id),
      apiKey,
      timeoutMs: Number(row.timeout_ms),
    };
  } finally {
    db.close();
  }
}
