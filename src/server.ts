import { serve } from "@hono/node-server";
import { createApp } from "./app.ts";
import { HttpB3IQClient } from "./b3iq.ts";
import { loadConfig } from "./config.ts";
import { BattleStore } from "./db.ts";
import { CyberArenaOrchestrator } from "./orchestrator.ts";

const config = loadConfig();
const store = new BattleStore(config.dbPath);
const client = new HttpB3IQClient(config);
const orchestrator = new CyberArenaOrchestrator(config, client, store);
const app = createApp(config, orchestrator);

const server = serve(
  {
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  },
  (info) => {
    console.log(
      `[b3-cyber-arena] listening on http://${info.address}:${info.port} (mode=${config.demoMode ? "demo" : "live"} redteam=${config.redteamUrl || "local-fair-fight"})`,
    );
  },
);

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
}
