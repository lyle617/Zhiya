import { randomBytes, scryptSync, scrypt, timingSafeEqual } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { z } from "zod";

const verifier = z.string().regex(/^[a-f0-9]{32}:[a-f0-9]{64}$/);
const accounts = z
  .object({
    pxc: verifier,
    lyy: verifier,
    childId: z.string().uuid().optional(),
  })
  .strict();
export type Accounts = z.infer<typeof accounts>;
export function loadAccounts(file: string) {
  if (!existsSync(file)) return null;
  return accounts.parse(JSON.parse(readFileSync(file, "utf8")));
}

const cost = { N: 65536, r: 8, p: 1, maxmem: 96 * 1024 * 1024 };
export function passwordHash(password: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + scryptSync(password, salt, 32, cost).toString("hex");
}
export async function matches(password: string, stored: string) {
  const [salt, hash] = stored.split(":");
  const derived = await new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, cost, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
  return timingSafeEqual(derived, Buffer.from(hash, "hex"));
}
