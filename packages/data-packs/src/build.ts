import { join } from "node:path";
import { dataRoot } from "../../../practice/resources.mjs";
import { buildSeed } from "./index.ts";
console.log(
  await buildSeed(
    process.env.SEED_DB_PATH || join(dataRoot, "curriculum-seed.db"),
  ),
);
