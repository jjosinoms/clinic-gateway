import type { NextFunction, Request, Response } from "express";
import { createClient, type RedisClientType } from "redis";

export interface RateLimitOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
}

/**
 * Rate limiting por IP. Usa Redis quando REDIS_URL está definido (correto
 * com múltiplas instâncias da API); caso contrário, contador em memória
 * (adequado para desenvolvimento e instância única).
 */
export function createRateLimiter(options: RateLimitOptions, redisUrl: string | null) {
  const memory = new Map<string, { count: number; resetAt: number }>();
  let redis: RedisClientType | null = null;
  let redisReady = false;

  if (redisUrl) {
    redis = createClient({ url: redisUrl });
    redis.on("error", () => {
      redisReady = false;
    });
    redis
      .connect()
      .then(() => {
        redisReady = true;
      })
      .catch(() => {
        redisReady = false;
      });
  }

  return async function rateLimit(req: Request, res: Response, next: NextFunction) {
    const key = `${options.keyPrefix}:${req.ip ?? "unknown"}`;
    try {
      let count: number;
      let ttlSeconds: number;
      if (redis && redisReady) {
        count = await redis.incr(key);
        if (count === 1) await redis.pExpire(key, options.windowMs);
        ttlSeconds = Math.max(1, Math.ceil((await redis.pTTL(key)) / 1000));
      } else {
        const now = Date.now();
        const entry = memory.get(key);
        if (!entry || entry.resetAt <= now) {
          memory.set(key, { count: 1, resetAt: now + options.windowMs });
          count = 1;
          ttlSeconds = Math.ceil(options.windowMs / 1000);
        } else {
          entry.count += 1;
          count = entry.count;
          ttlSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
        }
      }
      res.setHeader("RateLimit-Limit", String(options.max));
      res.setHeader("RateLimit-Remaining", String(Math.max(0, options.max - count)));
      if (count > options.max) {
        res.setHeader("Retry-After", String(ttlSeconds));
        return res.status(429).json({
          error: { code: "rate_limited", message: "Muitas requisições; tente novamente depois" },
        });
      }
      return next();
    } catch {
      // Falha no limitador não deve derrubar a API.
      return next();
    }
  };
}
