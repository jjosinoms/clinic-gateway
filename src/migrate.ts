import { loadConfig } from "./config";
import { PgStore } from "./pg-store";

async function main() {
  const config = loadConfig();
  if (!config.databaseUrl) throw new Error("DATABASE_URL é obrigatório para migrar");
  const store = new PgStore(config.databaseUrl);
  await store.migrate();
  await store.close();
  console.log("Migrações aplicadas.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
