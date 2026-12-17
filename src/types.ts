export type Role = "admin" | "professional" | "reception";

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
}

export interface User {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  passwordHash: string;
  role: Role;
  active: boolean;
  createdAt: Date;
}

export interface Patient {
  id: string;
  tenantId: string;
  name: string;
  email: string | null;
  phone: string | null;
  birthDate: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Professional {
  id: string;
  tenantId: string;
  name: string;
  specialty: string;
  email: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type AppointmentStatus = "scheduled" | "confirmed" | "cancelled" | "completed";

export interface Appointment {
  id: string;
  tenantId: string;
  patientId: string;
  professionalId: string;
  startsAt: Date;
  endsAt: Date;
  status: AppointmentStatus;
  reason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface RefreshToken {
  id: string;
  tenantId: string;
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

export interface AuditLog {
  id: string;
  tenantId: string;
  userId: string | null;
  action: string;
  entity: string;
  entityId: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface PageParams {
  page: number;
  pageSize: number;
  search?: string;
}

/**
 * Contrato de persistência. Toda leitura/escrita de dados de negócio recebe
 * tenantId explicitamente e DEVE filtrar por ele. O tenantId vem sempre do
 * token/sessão autenticada — nunca de parâmetros enviados pelo cliente.
 */
export interface Store {
  ping(): Promise<boolean>;

  createTenant(name: string, slug: string): Promise<Tenant>;
  getTenantBySlug(slug: string): Promise<Tenant | null>;
  getTenantById(id: string): Promise<Tenant | null>;

  createUser(input: Omit<User, "id" | "createdAt">): Promise<User>;
  getUserByEmail(tenantId: string, email: string): Promise<User | null>;
  getUserById(tenantId: string, id: string): Promise<User | null>;
  listUsers(tenantId: string, params: PageParams): Promise<Page<User>>;

  createPatient(input: Omit<Patient, "id" | "createdAt" | "updatedAt">): Promise<Patient>;
  getPatient(tenantId: string, id: string): Promise<Patient | null>;
  listPatients(tenantId: string, params: PageParams): Promise<Page<Patient>>;
  updatePatient(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Patient, "name" | "email" | "phone" | "birthDate" | "notes">>,
  ): Promise<Patient | null>;
  deletePatient(tenantId: string, id: string): Promise<boolean>;

  createProfessional(
    input: Omit<Professional, "id" | "createdAt" | "updatedAt">,
  ): Promise<Professional>;
  getProfessional(tenantId: string, id: string): Promise<Professional | null>;
  listProfessionals(tenantId: string, params: PageParams): Promise<Page<Professional>>;
  updateProfessional(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Professional, "name" | "specialty" | "email" | "active">>,
  ): Promise<Professional | null>;
  deleteProfessional(tenantId: string, id: string): Promise<boolean>;

  createAppointment(
    input: Omit<Appointment, "id" | "createdAt" | "updatedAt">,
  ): Promise<Appointment>;
  getAppointment(tenantId: string, id: string): Promise<Appointment | null>;
  listAppointments(tenantId: string, params: PageParams): Promise<Page<Appointment>>;
  updateAppointment(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Appointment, "startsAt" | "endsAt" | "status" | "reason">>,
  ): Promise<Appointment | null>;
  deleteAppointment(tenantId: string, id: string): Promise<boolean>;
  findOverlappingAppointment(
    tenantId: string,
    professionalId: string,
    startsAt: Date,
    endsAt: Date,
    excludeId?: string,
  ): Promise<Appointment | null>;

  createRefreshToken(input: Omit<RefreshToken, "id" | "createdAt">): Promise<RefreshToken>;
  getRefreshTokenByHash(tokenHash: string): Promise<RefreshToken | null>;
  revokeRefreshToken(id: string): Promise<void>;
  revokeRefreshFamily(familyId: string): Promise<void>;

  createAuditLog(input: Omit<AuditLog, "id" | "createdAt">): Promise<AuditLog>;
  listAuditLogs(tenantId: string, params: PageParams): Promise<Page<AuditLog>>;
}
