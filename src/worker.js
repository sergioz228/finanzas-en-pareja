/**
 * Punto de entrada del Cloudflare Worker — Finanzas en Pareja (Checho y Nati).
 * Sirve la API privada (/api/*) y delega los archivos estáticos de la PWA a env.ASSETS.
 */

import {
  CATEGORIAS,
  MEDIOS_PAGO,
  getPeople,
  getTimezone,
  currentMonthInTimezone,
  normalizeMovement,
  computeBalanceSummary
} from "./domain.js";
import { verifyPin, createSessionToken, verifySessionToken } from "./auth.js";
import { callAppsScript } from "./sheets.js";
import { analyzeExpenseWithGemini } from "./gemini.js";

const MAX_FILE_BYTES = 8 * 1024 * 1024; // 8 MB

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json;charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function getMissingSecrets(env) {
  const missing = [];
  if (!String(env.APP_PIN || "").trim()) missing.push("APP_PIN");
  if (!String(env.GEMINI_API_KEY || "").trim()) missing.push("GEMINI_API_KEY");
  if (!String(env.APPS_SCRIPT_URL || "").trim()) missing.push("APPS_SCRIPT_URL");
  if (!String(env.APPS_SCRIPT_SECRET || "").trim()) missing.push("APPS_SCRIPT_SECRET");
  return missing;
}

function buildPublicConfig(env) {
  const { persona1, persona2 } = getPeople(env);
  const sheetUrl = String(env.SHEET_URL || "").trim();
  return {
    persona1,
    persona2,
    sheetUrl: sheetUrl || null,
    categorias: CATEGORIAS,
    mediosPago: MEDIOS_PAGO,
    timezone: getTimezone(env)
  };
}

/**
 * Convierte ArrayBuffer a Base64 en bloques seguros para evitar stack overflow.
 */
function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

function cleanMimeType(raw, fallback) {
  const s = String(raw || "").split(";")[0].trim().toLowerCase();
  if (!s) return fallback;
  return s;
}

async function requireAuth(request, env) {
  const ok = await verifySessionToken(request, env);
  if (!ok) {
    return json({ ok: false, error: "Sesión vencida o no autorizada. Ingresa el PIN nuevamente." }, 401);
  }
  return null;
}

async function handleAnalyze(request, env) {
  const contentType = request.headers.get("Content-Type") || "";
  const people = getPeople(env);

  let text = "";
  let currentUser = people.persona1;
  let forcedType = "";
  let imageBase64 = "";
  let imageMimeType = "";
  let audioBase64 = "";
  let audioMimeType = "";

  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData();
    text = String(form.get("text") || "").trim();
    currentUser = String(form.get("currentUser") || people.persona1).trim();
    forcedType = String(form.get("forcedType") || "").trim();

    const imageFile = form.get("image");
    if (imageFile && typeof imageFile === "object" && typeof imageFile.arrayBuffer === "function" && imageFile.size > 0) {
      if (imageFile.size > MAX_FILE_BYTES) {
        return json({ ok: false, error: "La imagen es demasiado grande (máximo 8 MB)." }, 400);
      }
      const buf = await imageFile.arrayBuffer();
      imageBase64 = arrayBufferToBase64(buf);
      imageMimeType = cleanMimeType(imageFile.type, "image/jpeg");
    }

    const audioFile = form.get("audio");
    if (audioFile && typeof audioFile === "object" && typeof audioFile.arrayBuffer === "function" && audioFile.size > 0) {
      if (audioFile.size > MAX_FILE_BYTES) {
        return json({ ok: false, error: "La nota de voz es demasiado grande (máximo 8 MB)." }, 400);
      }
      const buf = await audioFile.arrayBuffer();
      audioBase64 = arrayBufferToBase64(buf);
      audioMimeType = cleanMimeType(audioFile.type, "audio/mp4");
    }
  } else {
    const body = await request.json().catch(() => ({}));
    text = String(body.text || "").trim();
    currentUser = String(body.currentUser || people.persona1).trim();
    forcedType = String(body.forcedType || "").trim();
    if (body.imageBase64) {
      imageBase64 = String(body.imageBase64);
      imageMimeType = cleanMimeType(body.imageMimeType, "image/jpeg");
    }
    if (body.audioBase64) {
      audioBase64 = String(body.audioBase64);
      audioMimeType = cleanMimeType(body.audioMimeType, "audio/mp4");
    }
  }

  const draft = await analyzeExpenseWithGemini(env, {
    text,
    imageBase64,
    imageMimeType,
    audioBase64,
    audioMimeType,
    currentUser,
    forcedType
  });

  return json({ ok: true, draft });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    try {
      // Fallback de Web Share Target si el Service Worker aún no se activó
      if (path === "/share-target" && method === "POST") {
        return Response.redirect(new URL("/?share_fallback=1", url.origin).toString(), 303);
      }

      if (!path.startsWith("/api/")) {
        return env.ASSETS.fetch(request);
      }

      // ---- Salud pública (no expone secretos) ----
      if (path === "/api/health" && method === "GET") {
        const missing = getMissingSecrets(env);
        return json({
          ok: missing.length === 0,
          configured: missing.length === 0,
          missing,
          config: buildPublicConfig(env)
        });
      }

      // ---- Autenticación ----
      if (path === "/api/auth/login" && method === "POST") {
        if (!String(env.APP_PIN || "").trim()) {
          return json({
            ok: false,
            error: "Falta configurar la variable secreta APP_PIN en Cloudflare Workers."
          }, 500);
        }
        const body = await request.json().catch(() => ({}));
        const valid = await verifyPin(body.pin, env.APP_PIN);
        if (!valid) {
          return json({ ok: false, error: "PIN incorrecto. Intenta de nuevo." }, 401);
        }
        const token = await createSessionToken(env);
        return json({
          ok: true,
          token,
          config: buildPublicConfig(env)
        });
      }

      if (path === "/api/auth/session" && method === "GET") {
        const authErr = await requireAuth(request, env);
        if (authErr) return authErr;
        return json({
          ok: true,
          config: buildPublicConfig(env)
        });
      }

      // ---- Todas las rutas siguientes requieren sesión válida ----
      const authErr = await requireAuth(request, env);
      if (authErr) return authErr;

      if (path === "/api/analyze" && method === "POST") {
        return await handleAnalyze(request, env);
      }

      const people = getPeople(env);
      const tz = getTimezone(env);

      if (path === "/api/movements" && method === "GET") {
        const data = await callAppsScript(env, "list");
        const movements = Array.isArray(data.movements) ? data.movements : [];
        const summary = computeBalanceSummary(movements, people, currentMonthInTimezone(tz));
        return json({
          ok: true,
          movements,
          summary,
          config: buildPublicConfig(env)
        });
      }

      if (path === "/api/movements" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const normalized = normalizeMovement(body, people, tz);
        if (normalized.monto <= 0) {
          return json({ ok: false, error: "El monto debe ser mayor a $0." }, 400);
        }
        const created = await callAppsScript(env, "create", normalized);
        return json({ ok: true, movement: created.movement }, 201);
      }

      const itemMatch = path.match(/^\/api\/movements\/([^/]+)$/);
      if (itemMatch) {
        const id = decodeURIComponent(itemMatch[1]);
        if (method === "PUT") {
          const body = await request.json().catch(() => ({}));
          const normalized = normalizeMovement({ ...body, id }, people, tz);
          if (normalized.monto <= 0) {
            return json({ ok: false, error: "El monto debe ser mayor a $0." }, 400);
          }
          const updated = await callAppsScript(env, "update", normalized);
          return json({ ok: true, movement: updated.movement });
        }
        if (method === "DELETE") {
          await callAppsScript(env, "delete", { id });
          return json({ ok: true, deletedId: id });
        }
      }

      return json({ ok: false, error: "Ruta API no encontrada." }, 404);
    } catch (err) {
      return json({
        ok: false,
        error: err?.message || "Error inesperado en el servidor."
      }, 500);
    }
  }
};
