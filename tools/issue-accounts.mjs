// 仅在可信管理机运行。把 accounts.json 放到服务端 DATA_DIR，重启生效。
import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { passwordHash } from "../apps/api/src/middleware/accounts.ts";
const [directory, childId] = process.argv.slice(2);
if (
  !directory ||
  (childId && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(childId))
)
  throw Error(
    "用法：node tools/issue-accounts.mjs <新的私有目录> [学生档案 UUID]",
  );
const dir = resolve(directory);
mkdirSync(dir, { mode: 0o700 });
const accounts = { childId };
for (const name of ["pxc", "lyy"]) {
  const password = randomBytes(18).toString("base64url");
  accounts[name] = passwordHash(password);
  writeFileSync(
    join(dir, name + ".txt"),
    ["知芽家庭伴学", "账号 " + name, "密码 " + password, ""].join("\n"),
    { mode: 0o600, flag: "wx" },
  );
}
writeFileSync(join(dir, "accounts.json"), JSON.stringify(accounts) + "\n", {
  mode: 0o600,
  flag: "wx",
});
console.log(
  "已生成两份独立的登录凭据。仅将 accounts.json 部署到服务端数据目录。",
);
