import { describe, expect, it } from "vitest";
import { createLogger } from "../src/logger";
import { MemoryStore } from "../src/memory-store";
import { runSeed } from "../src/seed-data";

describe("seed", () => {
  it("é idempotente: rodar duas vezes não duplica dados", async () => {
    const store = new MemoryStore();
    const logger = createLogger("silent");
    await runSeed(store, logger, "Demo@12345");
    await runSeed(store, logger, "Demo@12345");

    expect(store.tenants).toHaveLength(2);
    expect(store.users).toHaveLength(6);
    expect(store.patients).toHaveLength(6);
    expect(store.professionals).toHaveLength(4);
    expect(store.appointments).toHaveLength(6);

    const tenant = await store.getTenantBySlug("clinica-vida");
    expect(tenant).not.toBeNull();
    const admin = await store.getUserByEmail(tenant!.id, "admin@clinica-vida.local");
    expect(admin?.role).toBe("admin");
    expect(admin?.passwordHash).not.toContain("Demo@12345");
  }, 30_000);
});
