"use strict";

// UI mínima de demonstração (HTML/CSS/JS puro, sem build). O foco do projeto
// é a API; em um produto real esta camada seria Angular — stack principal do
// autor — consumindo os mesmos endpoints.
const API = "/api/v1";
let accessToken = null;
let refreshToken = null;

const $ = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const res = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      ...(options.headers || {}),
    },
  });
  if (res.status === 401 && refreshToken && path !== "/auth/refresh") {
    const refreshed = await fetch(`${API}/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken }),
    });
    if (refreshed.ok) {
      const pair = await refreshed.json();
      accessToken = pair.accessToken;
      refreshToken = pair.refreshToken;
      return api(path, options);
    }
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message || `Erro ${res.status}`);
  }
  return res.status === 204 ? null : res.json();
}

function renderList(id, items, text) {
  const ul = $(id);
  ul.innerHTML = "";
  if (!items.length) {
    ul.innerHTML = "<li><em>Nenhum registro.</em></li>";
    return;
  }
  for (const item of items) {
    const li = document.createElement("li");
    li.textContent = text(item);
    ul.appendChild(li);
  }
}

async function loadAll() {
  const [me, patients, professionals, appointments] = await Promise.all([
    api("/auth/me"),
    api("/patients?pageSize=50"),
    api("/professionals?pageSize=50"),
    api("/appointments?pageSize=50"),
  ]);
  $("who").textContent = `${me.tenant.name} — ${me.user.name} (${me.user.role})`;
  renderList("patients", patients.items, (p) => `${p.name}${p.phone ? ` · ${p.phone}` : ""}`);
  renderList("professionals", professionals.items, (p) => `${p.name} · ${p.specialty}`);
  const patientName = new Map(patients.items.map((p) => [p.id, p.name]));
  const professionalName = new Map(professionals.items.map((p) => [p.id, p.name]));
  renderList(
    "appointments",
    appointments.items,
    (a) =>
      `${new Date(a.startsAt).toLocaleString("pt-BR")} — ` +
      `${patientName.get(a.patientId) || "paciente"} com ` +
      `${professionalName.get(a.professionalId) || "profissional"} (${a.status})`,
  );
}

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("login-error").textContent = "";
  const data = Object.fromEntries(new FormData(event.target));
  try {
    const pair = await api("/auth/login", { method: "POST", body: JSON.stringify(data) });
    accessToken = pair.accessToken;
    refreshToken = pair.refreshToken;
    $("login-box").hidden = true;
    $("app-box").hidden = false;
    await loadAll();
  } catch (err) {
    $("login-error").textContent = err.message;
  }
});

$("patient-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.target));
  if (!data.phone) delete data.phone;
  await api("/patients", { method: "POST", body: JSON.stringify(data) });
  event.target.reset();
  await loadAll();
});

$("logout").addEventListener("click", async () => {
  if (refreshToken) {
    await api("/auth/logout", {
      method: "POST",
      body: JSON.stringify({ refreshToken }),
    }).catch(() => {});
  }
  accessToken = null;
  refreshToken = null;
  $("app-box").hidden = true;
  $("login-box").hidden = false;
});
