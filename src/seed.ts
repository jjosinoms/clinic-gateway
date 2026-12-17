import { loadConfig } from "./config";
import { createLogger } from "./logger";
import { PgStore } from "./pg-store";
import { runSeed } from "./seed-data";

async function main() {
  const config = loadConfig();
  if (!config.databaseUrl) throw new Error("DATABASE_URL é obrigatório para o seed");
  const logger = createLogger(config.logLevel);
  const store = new PgStore(config.databaseUrl);
  await store.migrate();
  await runSeed(store, logger, process.env.SEED_PASSWORD ?? "Demo@12345");
  await store.close();
  console.log("Seed concluído (idempotente).");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
