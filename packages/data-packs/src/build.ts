import { join } from "node:path";
import { dataRoot } from "../../../practice/resources.mjs";
import {
  buildSeed,
  familyFile,
  savedEmbedding,
  embeddingConfig,
} from "./index.ts";
const config =
  process.env.ZHIYA_AI_DISABLED === "1"
    ? null
    : (embeddingConfig(process.env) ??
      savedEmbedding(familyFile(process.env.DATA_DIR || dataRoot)));
console.log(
  await buildSeed(
    process.env.SEED_DB_PATH || join(dataRoot, "curriculum-seed.db"),
    { config },
  ),
);
