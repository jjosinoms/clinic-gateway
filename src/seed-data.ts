import { hashPassword } from "./auth";
import type { Logger } from "./logger";
import type { Role, Store } from "./types";

/**
 * Seed de demonstração idempotente: pode rodar várias vezes sem duplicar
 * dados (verifica existência por slug/e-mail/nome antes de criar).
 * Todos os dados são fictícios.
 */
export async function runSeed(store: Store, logger: Logger, seedPassword: string) {
  const tenants = [
    { name: "Clínica Vida", slug: "clinica-vida" },
    { name: "Consultório Sorriso", slug: "consultorio-sorriso" },
  ];

  for (const tenantDef of tenants) {
    let tenant = await store.getTenantBySlug(tenantDef.slug);
    if (!tenant) {
      tenant = await store.createTenant(tenantDef.name, tenantDef.slug);
      logger.info({ slug: tenant.slug }, "seed: tenant criado");
    }

    const users: { name: string; email: string; role: Role }[] = [
      { name: "Admin Demo", email: `admin@${tenantDef.slug}.local`, role: "admin" },
      { name: "Dra. Demo", email: `profissional@${tenantDef.slug}.local`, role: "professional" },
      { name: "Recepção Demo", email: `recepcao@${tenantDef.slug}.local`, role: "reception" },
    ];
    for (const userDef of users) {
      const existing = await store.getUserByEmail(tenant.id, userDef.email);
      if (!existing) {
        await store.createUser({
          tenantId: tenant.id,
          name: userDef.name,
          email: userDef.email,
          passwordHash: await hashPassword(seedPassword),
          role: userDef.role,
          active: true,
        });
        logger.info({ email: userDef.email }, "seed: usuário criado");
      }
    }

    const professionals = [
      { name: "Dra. Ana Exemplo", specialty: "Clínica geral" },
      { name: "Dr. Bruno Exemplo", specialty: "Odontologia" },
    ];
    const professionalIds: string[] = [];
    const existingProfessionals = await store.listProfessionals(tenant.id, {
      page: 1,
      pageSize: 100,
    });
    for (const def of professionals) {
      const found = existingProfessionals.items.find((p) => p.name === def.name);
      if (found) {
        professionalIds.push(found.id);
      } else {
        const created = await store.createProfessional({
          tenantId: tenant.id,
          name: def.name,
          specialty: def.specialty,
          email: null,
          active: true,
        });
        professionalIds.push(created.id);
      }
    }

    const patients = [
      { name: "Paciente Exemplo Um", phone: "+55 21 90000-0001" },
      { name: "Paciente Exemplo Dois", phone: "+55 21 90000-0002" },
      { name: "Paciente Exemplo Três", phone: "+55 21 90000-0003" },
    ];
    const patientIds: string[] = [];
    const existingPatients = await store.listPatients(tenant.id, { page: 1, pageSize: 100 });
    for (const def of patients) {
      const found = existingPatients.items.find((p) => p.name === def.name);
      if (found) {
        patientIds.push(found.id);
      } else {
        const created = await store.createPatient({
          tenantId: tenant.id,
          name: def.name,
          email: null,
          phone: def.phone,
          birthDate: null,
          notes: "Paciente fictício do seed de demonstração.",
        });
        patientIds.push(created.id);
      }
    }

    const existingAppointments = await store.listAppointments(tenant.id, {
      page: 1,
      pageSize: 1,
    });
    if (existingAppointments.total === 0) {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(9, 0, 0, 0);
      for (let i = 0; i < patientIds.length; i += 1) {
        const startsAt = new Date(tomorrow.getTime() + i * 60 * 60 * 1000);
        const endsAt = new Date(startsAt.getTime() + 45 * 60 * 1000);
        await store.createAppointment({
          tenantId: tenant.id,
          patientId: patientIds[i],
          professionalId: professionalIds[i % professionalIds.length],
          startsAt,
          endsAt,
          status: "scheduled",
          reason: "Consulta de demonstração",
        });
      }
      logger.info({ slug: tenant.slug }, "seed: agendamentos criados");
    }
  }
}
