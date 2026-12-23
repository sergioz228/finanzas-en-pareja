/**
 * Cliente HTTP hacia la Web App de Google Apps Script (Google Sheets).
 */

export async function callAppsScript(env, action, payload = {}) {
  const url = String(env.APPS_SCRIPT_URL || "").trim();
  const secret = String(env.APPS_SCRIPT_SECRET || "").trim();

  if (!url) {
    throw new Error("Falta configurar APPS_SCRIPT_URL en las variables de Cloudflare.");
  }
  if (!secret) {
    throw new Error("Falta configurar APPS_SCRIPT_SECRET en las variables de Cloudflare.");
  }

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        // text/plain evita preflights y funciona de forma confiable con redirects 302 de Apps Script
        "Content-Type": "text/plain;charset=utf-8"
      },
      body: JSON.stringify({
        secret,
        action,
        payload
      }),
      redirect: "follow"
    });
  } catch (err) {
    throw new Error(`No se pudo conectar con Google Sheets: ${err?.message || "error de red"}.`);
  }

  const rawText = await response.text();
  if (!response.ok) {
    throw new Error(`Google Apps Script devolvió HTTP ${response.status}. Verifica que la Web App esté implementada con acceso "Cualquier persona".`);
  }

  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    if (rawText.includes("<!DOCTYPE html") || rawText.includes("<html")) {
      throw new Error("Google Apps Script devolvió una página HTML en vez de JSON. Revisa que la implementación sea 'App web' con acceso 'Cualquier persona' y que la URL termine en /exec.");
    }
    throw new Error("Respuesta inválida de Google Sheets.");
  }

  if (!data || data.ok === false) {
    throw new Error(data?.error || "Error devuelto por Google Sheets.");
  }

  return data;
}
