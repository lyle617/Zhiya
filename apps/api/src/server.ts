import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { fileURLToPath } from "node:url";
import { relative, join } from "node:path";
import { createApp } from "./workbench.ts";
import { configuredProvider } from "./provider.ts";
import { configuredSpeech } from "./speech.ts";
import { dataRoot } from "../../../practice/bank.mjs";

const { app, close } = createApp(
  join(dataRoot, "family.sqlite"),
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
    hostname: "127.0.0.1",
    port: Number(process.env.PORT || 3217),
  },
  (info) => {
    console.log("知芽 · http://127.0.0.1:" + info.port);
  },
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => server.close(() => close()));
