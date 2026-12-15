import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { fileURLToPath } from "node:url";
import { relative, join } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { createApp } from "./workbench.ts";
import { configuredProvider } from "./provider.ts";
import { configuredSpeech } from "./speech.ts";
import { dataRoot } from "../../../practice/bank.mjs";

const directory = process.env.DATA_DIR || dataRoot;
mkdirSync(directory, { recursive: true });
const legacy = join(directory, "family.sqlite");
const { app, close } = createApp(
  process.env.FAMILY_DB_PATH ||
    (existsSync(legacy) ? legacy : join(directory, "family.db")),
  configuredProvider(),
  configuredSpeech(),
);
const root = relative(
  process.cwd(),
  fileURLToPath(new URL("../../web/dist/", import.meta.url)),
);
app.use("*", serveStatic({ root }));
const server = serve(
  {
    fetch: app.fetch,
    hostname: process.env.ZHIYA_BIND_HOST || "0.0.0.0",
    port: Number(process.env.PORT || 3217),
  },
  (info) => {
    console.log("知芽 · http://127.0.0.1:" + info.port);
  },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => server.close(() => close()));
