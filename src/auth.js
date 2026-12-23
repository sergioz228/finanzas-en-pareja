/**
 * Autenticación por PIN compartido + token firmado HMAC-SHA256.
 * Usa exclusivamente Web Crypto API nativa de Cloudflare Workers.
 */

const TOKEN_TTL_SECONDS = 60 * 60 * 24 * 180; // 180 días
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(str) {
  let b64 = String(str).replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4 !== 0) b64 += "=";
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function timingSafeEqualBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function sha256Bytes(text) {
  const buf = await crypto.subtle.digest("SHA-256", encoder.encode(String(text)));
  return new Uint8Array(buf);
}

async function getSigningKey(env) {
  const secretSeed = `${env.APP_PIN || ""}|${env.APPS_SCRIPT_SECRET || ""}|finanzas-checho-nati-v1`;
  const keyBytes = await sha256Bytes(secretSeed);
  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

/**
 * Comparación en tiempo constante del PIN ingresado contra env.APP_PIN.
 */
export async function verifyPin(inputPin, envPin) {
  const expected = String(envPin || "").trim();
  const provided = String(inputPin || "").trim();
  if (!expected || !provided) return false;

  const [hashA, hashB] = await Promise.all([
    sha256Bytes(provided),
    sha256Bytes(expected)
  ]);
  return timingSafeEqualBytes(hashA, hashB);
}

/**
 * Genera un token firmado HMAC-SHA256 con duración de 180 días.
 */
export async function createSessionToken(env) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    v: 1,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS
  };
  const payloadB64 = bytesToBase64Url(encoder.encode(JSON.stringify(payload)));
  const key = await getSigningKey(env);
  const sigBuf = await crypto.subtle.sign("HMAC", key, encoder.encode(payloadB64));
  const sigB64 = bytesToBase64Url(new Uint8Array(sigBuf));
  return `${payloadB64}.${sigB64}`;
}

/**
 * Valida Authorization: Bearer <token>. Devuelve true si es válido y no ha expirado.
 */
export async function verifySessionToken(request, env) {
  const authHeader = request.headers.get("Authorization") || "";
  if (!authHeader.startsWith("Bearer ")) return false;

  const token = authHeader.slice(7).trim();
  const dotIdx = token.indexOf(".");
  if (dotIdx <= 0) return false;

  const payloadB64 = token.slice(0, dotIdx);
  const sigB64 = token.slice(dotIdx + 1);
  if (!payloadB64 || !sigB64) return false;

  try {
    const key = await getSigningKey(env);
    const sigBytes = base64UrlToBytes(sigB64);
    const ok = await crypto.subtle.verify("HMAC", key, sigBytes, encoder.encode(payloadB64));
    if (!ok) return false;

    const payloadJson = decoder.decode(base64UrlToBytes(payloadB64));
    const payload = JSON.parse(payloadJson);
    const now = Math.floor(Date.now() / 1000);
    return typeof payload.exp === "number" && payload.exp > now;
  } catch {
    return false;
  }
}
