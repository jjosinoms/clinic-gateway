import { createApp } from "./app";
import { loadConfig } from "./config";
import { createLogger } from "./logger";
import { MemoryStore } from "./memory-store";
import { PgStore } from "./pg-store";
import { runSeed } from "./seed-data";
import type { Store } from "./types";

async function main() {
  const config = loadConfig();
  const logger = createLogger(config.logLevel);

  let store: Store;
  if (config.databaseUrl) {
    const pg = new PgStore(config.databaseUrl);
    await pg.migrate();
    store = pg;
    logger.info("usando PostgreSQL");
  } else {
    store = new MemoryStore();
    logger.warn("DATABASE_URL não definido: usando armazenamento em memória (só desenvolvimento)");
  }

  if (process.env.SEED_ON_START === "true") {
    await runSeed(store, logger, process.env.SEED_PASSWORD ?? "Demo@12345");
  }

  const app = createApp({ config, store, logger });
  const server = app.listen(config.port, () => {
    logger.info({ port: config.port }, "clinic-gateway ouvindo");
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, "encerrando");
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
