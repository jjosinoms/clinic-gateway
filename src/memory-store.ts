import { randomUUID } from "node:crypto";
import type {
  Appointment,
  AuditLog,
  Page,
  PageParams,
  Patient,
  Professional,
  RefreshToken,
  Store,
  Tenant,
  User,
} from "./types";

function paginate<T>(all: T[], params: PageParams): Page<T> {
  const start = (params.page - 1) * params.pageSize;
  return {
    items: all.slice(start, start + params.pageSize),
    total: all.length,
    page: params.page,
    pageSize: params.pageSize,
  };
}

function matches(search: string | undefined, ...fields: (string | null)[]): boolean {
  if (!search) return true;
  const q = search.toLowerCase();
  return fields.some((f) => f?.toLowerCase().includes(q));
}

/**
 * Implementação em memória usada nos testes de integração e para rodar a API
 * sem banco em desenvolvimento. Aplica exatamente o mesmo filtro por
 * tenantId da implementação PostgreSQL.
 */
export class MemoryStore implements Store {
  tenants: Tenant[] = [];
  users: User[] = [];
  patients: Patient[] = [];
  professionals: Professional[] = [];
  appointments: Appointment[] = [];
  refreshTokens: RefreshToken[] = [];
  auditLogs: AuditLog[] = [];

  async ping(): Promise<boolean> {
    return true;
  }

  async createTenant(name: string, slug: string): Promise<Tenant> {
    const tenant: Tenant = { id: randomUUID(), name, slug, createdAt: new Date() };
    this.tenants.push(tenant);
    return tenant;
  }
  async getTenantBySlug(slug: string): Promise<Tenant | null> {
    return this.tenants.find((t) => t.slug === slug) ?? null;
  }
  async getTenantById(id: string): Promise<Tenant | null> {
    return this.tenants.find((t) => t.id === id) ?? null;
  }

  async createUser(input: Omit<User, "id" | "createdAt">): Promise<User> {
    const user: User = { ...input, id: randomUUID(), createdAt: new Date() };
    this.users.push(user);
    return user;
  }
  async getUserByEmail(tenantId: string, email: string): Promise<User | null> {
    return (
      this.users.find(
        (u) => u.tenantId === tenantId && u.email.toLowerCase() === email.toLowerCase(),
      ) ?? null
    );
  }
  async getUserById(tenantId: string, id: string): Promise<User | null> {
    return this.users.find((u) => u.tenantId === tenantId && u.id === id) ?? null;
  }
  async listUsers(tenantId: string, params: PageParams): Promise<Page<User>> {
    const all = this.users
      .filter((u) => u.tenantId === tenantId && matches(params.search, u.name, u.email))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return paginate(all, params);
  }

  async createPatient(
    input: Omit<Patient, "id" | "createdAt" | "updatedAt">,
  ): Promise<Patient> {
    const now = new Date();
    const patient: Patient = { ...input, id: randomUUID(), createdAt: now, updatedAt: now };
    this.patients.push(patient);
    return patient;
  }
  async getPatient(tenantId: string, id: string): Promise<Patient | null> {
    return this.patients.find((p) => p.tenantId === tenantId && p.id === id) ?? null;
  }
  async listPatients(tenantId: string, params: PageParams): Promise<Page<Patient>> {
    const all = this.patients
      .filter((p) => p.tenantId === tenantId && matches(params.search, p.name, p.email, p.phone))
      .sort((a, b) => a.name.localeCompare(b.name));
    return paginate(all, params);
  }
  async updatePatient(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Patient, "name" | "email" | "phone" | "birthDate" | "notes">>,
  ): Promise<Patient | null> {
    const patient = await this.getPatient(tenantId, id);
    if (!patient) return null;
    Object.assign(patient, patch, { updatedAt: new Date() });
    return patient;
  }
  async deletePatient(tenantId: string, id: string): Promise<boolean> {
    const before = this.patients.length;
    this.patients = this.patients.filter((p) => !(p.tenantId === tenantId && p.id === id));
    return this.patients.length < before;
  }

  async createProfessional(
    input: Omit<Professional, "id" | "createdAt" | "updatedAt">,
  ): Promise<Professional> {
    const now = new Date();
    const professional: Professional = {
      ...input,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    this.professionals.push(professional);
    return professional;
  }
  async getProfessional(tenantId: string, id: string): Promise<Professional | null> {
    return this.professionals.find((p) => p.tenantId === tenantId && p.id === id) ?? null;
  }
  async listProfessionals(
    tenantId: string,
    params: PageParams,
  ): Promise<Page<Professional>> {
    const all = this.professionals
      .filter(
        (p) => p.tenantId === tenantId && matches(params.search, p.name, p.specialty, p.email),
      )
      .sort((a, b) => a.name.localeCompare(b.name));
    return paginate(all, params);
  }
  async updateProfessional(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Professional, "name" | "specialty" | "email" | "active">>,
  ): Promise<Professional | null> {
    const professional = await this.getProfessional(tenantId, id);
    if (!professional) return null;
    Object.assign(professional, patch, { updatedAt: new Date() });
    return professional;
  }
  async deleteProfessional(tenantId: string, id: string): Promise<boolean> {
    const before = this.professionals.length;
    this.professionals = this.professionals.filter(
      (p) => !(p.tenantId === tenantId && p.id === id),
    );
    return this.professionals.length < before;
  }

  async createAppointment(
    input: Omit<Appointment, "id" | "createdAt" | "updatedAt">,
  ): Promise<Appointment> {
    const now = new Date();
    const appointment: Appointment = {
      ...input,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    this.appointments.push(appointment);
    return appointment;
  }
  async getAppointment(tenantId: string, id: string): Promise<Appointment | null> {
    return this.appointments.find((a) => a.tenantId === tenantId && a.id === id) ?? null;
  }
  async listAppointments(
    tenantId: string,
    params: PageParams,
  ): Promise<Page<Appointment>> {
    const all = this.appointments
      .filter((a) => a.tenantId === tenantId)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    return paginate(all, params);
  }
  async updateAppointment(
    tenantId: string,
    id: string,
    patch: Partial<Pick<Appointment, "startsAt" | "endsAt" | "status" | "reason">>,
  ): Promise<Appointment | null> {
    const appointment = await this.getAppointment(tenantId, id);
    if (!appointment) return null;
    Object.assign(appointment, patch, { updatedAt: new Date() });
    return appointment;
  }
  async deleteAppointment(tenantId: string, id: string): Promise<boolean> {
    const before = this.appointments.length;
    this.appointments = this.appointments.filter(
      (a) => !(a.tenantId === tenantId && a.id === id),
    );
    return this.appointments.length < before;
  }
  async findOverlappingAppointment(
    tenantId: string,
    professionalId: string,
    startsAt: Date,
    endsAt: Date,
    excludeId?: string,
  ): Promise<Appointment | null> {
    return (
      this.appointments.find(
        (a) =>
          a.tenantId === tenantId &&
          a.professionalId === professionalId &&
          a.id !== excludeId &&
          a.status !== "cancelled" &&
          a.startsAt < endsAt &&
          startsAt < a.endsAt,
      ) ?? null
    );
  }

  async createRefreshToken(
    input: Omit<RefreshToken, "id" | "createdAt">,
  ): Promise<RefreshToken> {
    const token: RefreshToken = { ...input, id: randomUUID(), createdAt: new Date() };
    this.refreshTokens.push(token);
    return token;
  }
  async getRefreshTokenByHash(tokenHash: string): Promise<RefreshToken | null> {
    return this.refreshTokens.find((t) => t.tokenHash === tokenHash) ?? null;
  }
  async revokeRefreshToken(id: string): Promise<void> {
    const token = this.refreshTokens.find((t) => t.id === id);
    if (token && !token.revokedAt) token.revokedAt = new Date();
  }
  async revokeRefreshFamily(familyId: string): Promise<void> {
    for (const token of this.refreshTokens) {
      if (token.familyId === familyId && !token.revokedAt) token.revokedAt = new Date();
    }
  }

  async createAuditLog(input: Omit<AuditLog, "id" | "createdAt">): Promise<AuditLog> {
    const log: AuditLog = { ...input, id: randomUUID(), createdAt: new Date() };
    this.auditLogs.push(log);
    return log;
  }
  async listAuditLogs(tenantId: string, params: PageParams): Promise<Page<AuditLog>> {
    const all = this.auditLogs
      .filter((l) => l.tenantId === tenantId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return paginate(all, params);
  }
}
