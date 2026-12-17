export interface Config {
  nodeEnv: string;
  port: number;
  databaseUrl: string | null;
  redisUrl: string | null;
  jwtSecret: string;
  jwtAccessTtlSeconds: number;
  refreshTtlDays: number;
  corsOrigin: string;
  logLevel: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const jwtSecret = env.JWT_SECRET ?? "";
  if (env.NODE_ENV === "production" && jwtSecret.length < 32) {
    throw new Error("JWT_SECRET deve ter pelo menos 32 caracteres em produção");
  }
  return {
    nodeEnv: env.NODE_ENV ?? "development",
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL || null,
    redisUrl: env.REDIS_URL || null,
    // Apenas para desenvolvimento/testes locais. Em produção é obrigatório
    // definir JWT_SECRET (validado acima).
    jwtSecret: jwtSecret || "dev-only-secret-change-me-please-32chars",
    jwtAccessTtlSeconds: Number(env.JWT_ACCESS_TTL_SECONDS ?? 900),
    refreshTtlDays: Number(env.REFRESH_TTL_DAYS ?? 7),
    corsOrigin: env.CORS_ORIGIN ?? "http://localhost:8080",
    logLevel: env.LOG_LEVEL ?? "info",
  };
}
