import { Pool, type QueryResultRow } from "pg";
import { MIGRATION_SQL } from "./migrations";
import type {
  Appointment,
  AuditLog,
  Page,
  PageParams,
  Patient,
  Professional,
  RefreshToken,
  Role,
  Store,
  Tenant,
  User,
} from "./types";

/**
 * Implementação PostgreSQL. Todas as consultas de dados de negócio filtram
 * por tenant_id e usam parâmetros ($1, $2...) — nunca interpolação de string.
 */
export class PgStore implements Store {
  private pool: Pool;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl, max: 10 });
  }

  async migrate(): Promise<void> {
    await this.pool.query(MIGRATION_SQL);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async ping(): Promise<boolean> {
    try {
      await this.pool.query("SELECT 1");
      return true;
    } catch {
      return false;
    }
  }

  private async page<T extends QueryResultRow>(
    countSql: string,
    listSql: string,
    values: unknown[],
    params: PageParams,
    map: (row: T) => unknown,
  ): Promise<Page<never>> {
    const count = await this.pool.query<{ total: string }>(countSql, values);
    const offset = (params.page - 1) * params.pageSize;
    const rows = await this.pool.query<T>(listSql, [...values, params.pageSize, offset]);
    return {
      items: rows.rows.map(map) as never[],
      total: Number(count.rows[0]?.total ?? 0),
      page: params.page,
      pageSize: params.pageSize,
    };
  }

  // ---- tenants ----
  async createTenant(name: string, slug: string): Promise<Tenant> {
    const { rows } = await this.pool.query(
      "INSERT INTO tenants (name, slug) VALUES ($1,$2) RETURNING *",
      [name, slug],
    );
    return mapTenant(rows[0]);
  }
  async getTenantBySlug(slug: string): Promise<Tenant | null> {
    const { rows } = await this.pool.query("SELECT * FROM tenants WHERE slug=$1", [slug]);
    return rows[0] ? mapTenant(rows[0]) : null;
  }
  async getTenantById(id: string): Promise<Tenant | null> {
    const { rows } = await this.pool.query("SELECT * FROM tenants WHERE id=$1", [id]);
    return rows[0] ? mapTenant(rows[0]) : null;
  }

  // ---- users ----
  async createUser(input: Omit<User, "id" | "createdAt">): Promise<User> {
    const { rows } = await this.pool.query(
      `INSERT INTO users (tenant_id,name,email,password_hash,role,active)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [input.tenantId, input.name, input.email, input.passwordHash, input.role, input.active],
    );
    return mapUser(rows[0]);
  }
  async getUserByEmail(tenantId: string, email: string): Promise<User | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE tenant_id=$1 AND lower(email)=lower($2)",
      [tenantId, email],
    );
    return rows[0] ? mapUser(rows[0]) : null;
  }
  async getUserById(tenantId: string, id: string): Promise<User | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM users WHERE tenant_id=$1 AND id=$2",
      [tenantId, id],
    );
    return rows[0] ? mapUser(rows[0]) : null;
  }
  async listUsers(tenantId: string, params: PageParams): Promise<Page<User>> {
    const search = params.search ? `%${params.search}%` : null;
    return this.page(
      `SELECT count(*)::text AS total FROM users
       WHERE tenant_id=$1 AND ($2::text IS NULL OR name ILIKE $2 OR email ILIKE $2)`,
      `SELECT * FROM users
       WHERE tenant_id=$1 AND ($2::text IS NULL OR name ILIKE $2 OR email ILIKE $2)
       ORDER BY created_at LIMIT $3 OFFSET $4`,
      [tenantId, search],
      params,
      mapUser,
    ) as Promise<Page<User>>;
  }

  // ---- patients ----
  async createPatient(
    input: Omit<Patient, "id" | "createdAt" | "updatedAt">,
  ): Promise<Patient> {
    const { rows } = await this.pool.query(
      `INSERT INTO patients (tenant_id,name,email,phone,birth_date,notes)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [input.tenantId, input.name, input.email, input.phone, input.birthDate, input.notes],
    );
    return mapPatient(rows[0]);
  }
  async getPatient(tenantId: string, id: string): Promise<Patient | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM patients WHERE tenant_id=$1 AND id=$2",
      [tenantId, id],
    );
    return rows[0] ? mapPatient(rows[0]) : null;
  }
  async listPatients(tenantId: string, params: PageParams): Promise<Page<Patient>> {
    const search = params.search ? `%${params.search}%` : null;
    return this.page(
      `SELECT count(*)::text AS total FROM patients
       WHERE tenant_id=$1 AND ($2::text IS NULL OR name ILIKE $2 OR email ILIKE $2 OR phone ILIKE $2)`,
      `SELECT * FROM patients
       WHERE tenant_id=$1 AND ($2::text IS NULL OR name ILIKE $2 OR email ILIKE $2 OR phone ILIKE $2)
       ORDER BY name LIMIT $3 OFFSET $4`,
      [tenantId, search],
      params,
      mapPatient,
    ) as Promise<Page<Patient>>;
  }
  async updatePatient(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Patient, "name" | "email" | "phone" | "birthDate" | "notes">>,
  ): Promise<Patient | null> {
    const current = await this.getPatient(tenantId, id);
    if (!current) return null;
    const next = { ...current, ...patch };
    const { rows } = await this.pool.query(
      `UPDATE patients SET name=$3,email=$4,phone=$5,birth_date=$6,notes=$7,updated_at=now()
       WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [tenantId, id, next.name, next.email, next.phone, next.birthDate, next.notes],
    );
    return rows[0] ? mapPatient(rows[0]) : null;
  }
  async deletePatient(tenantId: string, id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      "DELETE FROM patients WHERE tenant_id=$1 AND id=$2",
      [tenantId, id],
    );
    return (rowCount ?? 0) > 0;
  }

  // ---- professionals ----
  async createProfessional(
    input: Omit<Professional, "id" | "createdAt" | "updatedAt">,
  ): Promise<Professional> {
    const { rows } = await this.pool.query(
      `INSERT INTO professionals (tenant_id,name,specialty,email,active)
       VALUES ($1,$2,$3,$4,$5) RETURNING *`,
      [input.tenantId, input.name, input.specialty, input.email, input.active],
    );
    return mapProfessional(rows[0]);
  }
  async getProfessional(tenantId: string, id: string): Promise<Professional | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM professionals WHERE tenant_id=$1 AND id=$2",
      [tenantId, id],
    );
    return rows[0] ? mapProfessional(rows[0]) : null;
  }
  async listProfessionals(
    tenantId: string,
    params: PageParams,
  ): Promise<Page<Professional>> {
    const search = params.search ? `%${params.search}%` : null;
    return this.page(
      `SELECT count(*)::text AS total FROM professionals
       WHERE tenant_id=$1 AND ($2::text IS NULL OR name ILIKE $2 OR specialty ILIKE $2 OR email ILIKE $2)`,
      `SELECT * FROM professionals
       WHERE tenant_id=$1 AND ($2::text IS NULL OR name ILIKE $2 OR specialty ILIKE $2 OR email ILIKE $2)
       ORDER BY name LIMIT $3 OFFSET $4`,
      [tenantId, search],
      params,
      mapProfessional,
    ) as Promise<Page<Professional>>;
  }
  async updateProfessional(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Professional, "name" | "specialty" | "email" | "active">>,
  ): Promise<Professional | null> {
    const current = await this.getProfessional(tenantId, id);
    if (!current) return null;
    const next = { ...current, ...patch };
    const { rows } = await this.pool.query(
      `UPDATE professionals SET name=$3,specialty=$4,email=$5,active=$6,updated_at=now()
       WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [tenantId, id, next.name, next.specialty, next.email, next.active],
    );
    return rows[0] ? mapProfessional(rows[0]) : null;
  }
  async deleteProfessional(tenantId: string, id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      "DELETE FROM professionals WHERE tenant_id=$1 AND id=$2",
      [tenantId, id],
    );
    return (rowCount ?? 0) > 0;
  }

  // ---- appointments ----
  async createAppointment(
    input: Omit<Appointment, "id" | "createdAt" | "updatedAt">,
  ): Promise<Appointment> {
    const { rows } = await this.pool.query(
      `INSERT INTO appointments
         (tenant_id,patient_id,professional_id,starts_at,ends_at,status,reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [
        input.tenantId,
        input.patientId,
        input.professionalId,
        input.startsAt,
        input.endsAt,
        input.status,
        input.reason,
      ],
    );
    return mapAppointment(rows[0]);
  }
  async getAppointment(tenantId: string, id: string): Promise<Appointment | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM appointments WHERE tenant_id=$1 AND id=$2",
      [tenantId, id],
    );
    return rows[0] ? mapAppointment(rows[0]) : null;
  }
  async listAppointments(
    tenantId: string,
    params: PageParams,
  ): Promise<Page<Appointment>> {
    return this.page(
      "SELECT count(*)::text AS total FROM appointments WHERE tenant_id=$1",
      `SELECT * FROM appointments WHERE tenant_id=$1
       ORDER BY starts_at LIMIT $2 OFFSET $3`,
      [tenantId],
      params,
      mapAppointment,
    ) as Promise<Page<Appointment>>;
  }
  async updateAppointment(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Appointment, "startsAt" | "endsAt" | "status" | "reason">>,
  ): Promise<Appointment | null> {
    const current = await this.getAppointment(tenantId, id);
    if (!current) return null;
    const next = { ...current, ...patch };
    const { rows } = await this.pool.query(
      `UPDATE appointments SET starts_at=$3,ends_at=$4,status=$5,reason=$6,updated_at=now()
       WHERE tenant_id=$1 AND id=$2 RETURNING *`,
      [tenantId, id, next.startsAt, next.endsAt, next.status, next.reason],
    );
    return rows[0] ? mapAppointment(rows[0]) : null;
  }
  async deleteAppointment(tenantId: string, id: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      "DELETE FROM appointments WHERE tenant_id=$1 AND id=$2",
      [tenantId, id],
    );
    return (rowCount ?? 0) > 0;
  }
  async findOverlappingAppointment(
    tenantId: string,
    professionalId: string,
    startsAt: Date,
    endsAt: Date,
    excludeId?: string,
  ): Promise<Appointment | null> {
    const { rows } = await this.pool.query(
      `SELECT * FROM appointments
       WHERE tenant_id=$1 AND professional_id=$2 AND status <> 'cancelled'
         AND starts_at < $4 AND $3 < ends_at
         AND ($5::uuid IS NULL OR id <> $5)
       LIMIT 1`,
      [tenantId, professionalId, startsAt, endsAt, excludeId ?? null],
    );
    return rows[0] ? mapAppointment(rows[0]) : null;
  }

  // ---- refresh tokens ----
  async createRefreshToken(
    input: Omit<RefreshToken, "id" | "createdAt">,
  ): Promise<RefreshToken> {
    const { rows } = await this.pool.query(
      `INSERT INTO refresh_tokens (tenant_id,user_id,family_id,token_hash,expires_at,revoked_at)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [
        input.tenantId,
        input.userId,
        input.familyId,
        input.tokenHash,
        input.expiresAt,
        input.revokedAt,
      ],
    );
    return mapRefreshToken(rows[0]);
  }
  async getRefreshTokenByHash(tokenHash: string): Promise<RefreshToken | null> {
    const { rows } = await this.pool.query(
      "SELECT * FROM refresh_tokens WHERE token_hash=$1",
      [tokenHash],
    );
    return rows[0] ? mapRefreshToken(rows[0]) : null;
  }
  async revokeRefreshToken(id: string): Promise<void> {
    await this.pool.query(
      "UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL",
      [id],
    );
  }
  async revokeRefreshFamily(familyId: string): Promise<void> {
    await this.pool.query(
      "UPDATE refresh_tokens SET revoked_at=now() WHERE family_id=$1 AND revoked_at IS NULL",
      [familyId],
    );
  }

  // ---- audit ----
  async createAuditLog(input: Omit<AuditLog, "id" | "createdAt">): Promise<AuditLog> {
    const { rows } = await this.pool.query(
      `INSERT INTO audit_logs (tenant_id,user_id,action,entity,entity_id,metadata)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING *`,
      [
        input.tenantId,
        input.userId,
        input.action,
        input.entity,
        input.entityId,
        JSON.stringify(input.metadata),
      ],
    );
    return mapAuditLog(rows[0]);
  }
  async listAuditLogs(tenantId: string, params: PageParams): Promise<Page<AuditLog>> {
    return this.page(
      "SELECT count(*)::text AS total FROM audit_logs WHERE tenant_id=$1",
      `SELECT * FROM audit_logs WHERE tenant_id=$1
       ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [tenantId],
      params,
      mapAuditLog,
    ) as Promise<Page<AuditLog>>;
  }
}

type Row = Record<string, unknown>;

function mapTenant(r: Row): Tenant {
  return {
    id: r.id as string,
    name: r.name as string,
    slug: r.slug as string,
    createdAt: new Date(r.created_at as string),
  };
}
function mapUser(r: Row): User {
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    name: r.name as string,
    email: r.email as string,
    passwordHash: r.password_hash as string,
    role: r.role as Role,
    active: r.active as boolean,
    createdAt: new Date(r.created_at as string),
  };
}
function mapPatient(r: Row): Patient {
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    name: r.name as string,
    email: (r.email as string | null) ?? null,
    phone: (r.phone as string | null) ?? null,
    birthDate: r.birth_date ? String(r.birth_date).slice(0, 10) : null,
    notes: (r.notes as string | null) ?? null,
    createdAt: new Date(r.created_at as string),
    updatedAt: new Date(r.updated_at as string),
  };
}
function mapProfessional(r: Row): Professional {
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    name: r.name as string,
    specialty: r.specialty as string,
    email: (r.email as string | null) ?? null,
    active: r.active as boolean,
    createdAt: new Date(r.created_at as string),
    updatedAt: new Date(r.updated_at as string),
  };
}
function mapAppointment(r: Row): Appointment {
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    patientId: r.patient_id as string,
    professionalId: r.professional_id as string,
    startsAt: new Date(r.starts_at as string),
    endsAt: new Date(r.ends_at as string),
    status: r.status as Appointment["status"],
    reason: (r.reason as string | null) ?? null,
    createdAt: new Date(r.created_at as string),
    updatedAt: new Date(r.updated_at as string),
  };
}
function mapRefreshToken(r: Row): RefreshToken {
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    userId: r.user_id as string,
    familyId: r.family_id as string,
    tokenHash: r.token_hash as string,
    expiresAt: new Date(r.expires_at as string),
    revokedAt: r.revoked_at ? new Date(r.revoked_at as string) : null,
    createdAt: new Date(r.created_at as string),
  };
}
function mapAuditLog(r: Row): AuditLog {
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    userId: (r.user_id as string | null) ?? null,
    action: r.action as string,
    entity: r.entity as string,
    entityId: (r.entity_id as string | null) ?? null,
    metadata: (r.metadata as Record<string, unknown>) ?? {},
    createdAt: new Date(r.created_at as string),
  };
}
