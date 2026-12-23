/**
 * Cliente API hacia el Cloudflare Worker (/api/*).
 */

const TOKEN_KEY = "finanzas_session_token_v1";

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignorar errores de almacenamiento
  }
}

async function apiFetch(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = getStoredToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let body = options.body;
  if (body && !(body instanceof FormData) && typeof body === "object") {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(body);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    body
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    const err = new Error(data.error || `Error de red (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const api = {
  health: () => apiFetch("/api/health", { method: "GET" }),
  login: (pin) => apiFetch("/api/auth/login", { method: "POST", body: { pin } }),
  session: () => apiFetch("/api/auth/session", { method: "GET" }),
  listMovements: () => apiFetch("/api/movements", { method: "GET" }),
  createMovement: (movement) => apiFetch("/api/movements", { method: "POST", body: movement }),
  updateMovement: (id, movement) =>
    apiFetch(`/api/movements/${encodeURIComponent(id)}`, { method: "PUT", body: movement }),
  deleteMovement: (id) =>
    apiFetch(`/api/movements/${encodeURIComponent(id)}`, { method: "DELETE" }),
  analyzeFormData: (formData) =>
    apiFetch("/api/analyze", { method: "POST", body: formData })
};
