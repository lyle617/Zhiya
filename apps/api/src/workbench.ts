import type { Accounts } from "./middleware/accounts.ts";
import { weekly } from "./modules/weekly.ts";
import { poemRoutes } from "./modules/poems.ts";
import { sessions } from "./modules/sessions.ts";
import { profiles } from "./modules/profiles.ts";
import { startRunner } from "./workers/job-runner.ts";
import { database } from "./db/client.ts";
import { auth } from "./middleware/auth.ts";
import { family } from "./modules/family.ts";
import { planRoutes } from "./modules/plan.ts";
import { paper } from "./modules/paper.ts";
import { tutor } from "./modules/tutor.ts";
import { growth } from "./modules/growth.ts";
import { drills } from "./modules/drills.ts";
import { dictation } from "./modules/dictation.ts";
import { createContext } from "./context.ts";
import { createRouter, type Env } from "./ai/router.ts";
import { kb } from "./modules/kb.ts";
import { initIndex, LOCAL_MODEL, EMBEDDING_DIMS } from "@zhiya/data-packs";
import { ops } from "./modules/ops.ts";
import type { Speech } from "./speech.ts";
export function createApp(
  filename: string,
  env: Env | null,
  speech: Speech | null = null,
  accounts: Accounts | null = null,
) {
  const store = database(filename);
  const provider = createRouter(store.db, env ?? {});
  const security = auth(store.db, accounts);
  const ctx = createContext(
    store,
    security,
    provider,
    speech,
    initIndex(store.db, false, {
      embedding_model: provider.settings("embedding").model_id || LOCAL_MODEL,
      embedding_dims: EMBEDDING_DIMS,
    }).native,
  );
  const worker = startRunner(ctx);
  const tutoring = sessions(ctx);
  const app = security.routes
    .route("/", tutoring.routes)
    .route("/", profiles(ctx))
    .route("/", kb(ctx))
    .route("/", ops(ctx))
    .route("/", family(ctx))
    .route("/", planRoutes(ctx))
    .route("/", paper(ctx))
    .route("/", tutor(ctx))
    .route("/", poemRoutes(ctx))
    .route("/", growth(ctx))
    .route("/", weekly(ctx))
    .route("/", dictation(ctx))
    .route("/", drills(ctx));
  return {
    app,
    worker,
    close: () => {
      tutoring.shutdown();
      worker.stop();
      store.close();
    },
  };
}
export type AppType = ReturnType<typeof createApp>["app"];
