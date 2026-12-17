import { createHash, randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Config } from "./config";
import { unauthorized } from "./errors";
import type { Role, Store, User } from "./types";

export interface AccessClaims {
  sub: string;
  tenantId: string;
  role: Role;
  email: string;
}

const BCRYPT_COST = 12;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// Hash fictício para equalizar o tempo de resposta quando o usuário não
// existe (evita enumerar e-mails pelo tempo de resposta do login).
let dummyHash: string | null = null;
export async function verifyPasswordTimingSafe(
  password: string,
  hash: string | null,
): Promise<boolean> {
  if (!dummyHash) dummyHash = await bcrypt.hash(randomBytes(16).toString("hex"), BCRYPT_COST);
  const ok = await bcrypt.compare(password, hash ?? dummyHash);
  return hash !== null && ok;
}

export function signAccessToken(config: Config, user: User): string {
  const claims: AccessClaims = {
    sub: user.id,
    tenantId: user.tenantId,
    role: user.role,
    email: user.email,
  };
  return jwt.sign(claims, config.jwtSecret, {
    algorithm: "HS256",
    expiresIn: config.jwtAccessTtlSeconds,
    issuer: "clinic-gateway",
  });
}

export function verifyAccessToken(config: Config, token: string): AccessClaims {
  try {
    const payload = jwt.verify(token, config.jwtSecret, {
      algorithms: ["HS256"],
      issuer: "clinic-gateway",
    }) as jwt.JwtPayload;
    if (!payload.sub || !payload.tenantId || !payload.role) throw new Error("claims");
    return {
      sub: payload.sub,
      tenantId: payload.tenantId as string,
      role: payload.role as Role,
      email: payload.email as string,
    };
  } catch {
    throw unauthorized("Token de acesso inválido ou expirado");
  }
}

function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/**
 * Emite um par access+refresh. O refresh token é opaco, guardado apenas como
 * hash SHA-256 no banco, e pertence a uma "família" para detectar reuso.
 */
export async function issueTokenPair(
  config: Config,
  store: Store,
  user: User,
  familyId: string = randomUUID(),
): Promise<TokenPair> {
  const refreshToken = randomBytes(48).toString("base64url");
  await store.createRefreshToken({
    tenantId: user.tenantId,
    userId: user.id,
    familyId,
    tokenHash: hashRefreshToken(refreshToken),
    expiresAt: new Date(Date.now() + config.refreshTtlDays * 24 * 60 * 60 * 1000),
    revokedAt: null,
  });
  return {
    accessToken: signAccessToken(config, user),
    refreshToken,
    expiresIn: config.jwtAccessTtlSeconds,
  };
}

/**
 * Rotação de refresh token: o token apresentado é revogado e um novo é
 * emitido na mesma família. Se um token já revogado for apresentado de novo
 * (sinal de roubo/reuso), toda a família é revogada.
 */
export async function rotateRefreshToken(
  config: Config,
  store: Store,
  presented: string,
): Promise<TokenPair> {
  const record = await store.getRefreshTokenByHash(hashRefreshToken(presented));
  if (!record) throw unauthorized("Refresh token inválido");
  if (record.revokedAt) {
    await store.revokeRefreshFamily(record.familyId);
    throw unauthorized("Refresh token reutilizado; sessão revogada");
  }
  if (record.expiresAt.getTime() < Date.now()) {
    throw unauthorized("Refresh token expirado");
  }
  const user = await store.getUserById(record.tenantId, record.userId);
  if (!user || !user.active) throw unauthorized("Usuário inativo ou inexistente");
  await store.revokeRefreshToken(record.id);
  return issueTokenPair(config, store, user, record.familyId);
}

export async function revokeRefreshToken(store: Store, presented: string): Promise<void> {
  const record = await store.getRefreshTokenByHash(hashRefreshToken(presented));
  if (record) await store.revokeRefreshFamily(record.familyId);
}
