import { database } from "./db/client.ts";
import { auth } from "./middleware/auth.ts";
import { family } from "./modules/family.ts";
import { planRoutes } from "./modules/plan.ts";
import { paper } from "./modules/paper.ts";
import { tutor } from "./modules/tutor.ts";
import { growth } from "./modules/growth.ts";
import { drills } from "./modules/drills.ts";
import { createContext } from "./context.ts";
import type { Provider } from "./provider.ts";
import type { Speech } from "./speech.ts";
export function createApp(
  filename: string,
  provider: Provider | null,
  speech: Speech | null = null,
) {
  const store = database(filename);
  const security = auth(store.db);
  const ctx = createContext(store, security, provider, speech);
  const app = security.routes
    .route("/", family(ctx))
    .route("/", planRoutes(ctx))
    .route("/", paper(ctx))
    .route("/", tutor(ctx))
    .route("/", growth(ctx))
    .route("/", drills(ctx));
  return { app, close: store.close };
}
export type AppType = ReturnType<typeof createApp>["app"];
