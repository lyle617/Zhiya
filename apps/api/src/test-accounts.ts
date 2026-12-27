import { randomUUID } from "node:crypto";
import { passwordHash } from "./middleware/accounts.ts";
export const testParent = { username: "pxc", password: randomUUID() };
export const testStudent = { username: "lyy", password: randomUUID() };
export const testAccounts = {
  pxc: passwordHash(testParent.password),
  lyy: passwordHash(testStudent.password),
};
