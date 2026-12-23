/**
 * Formateadores y utilidades seguras de UI — Finanzas en Pareja.
 */

export const CATEGORY_ICONS = {
  Mercado: "🛒",
  Restaurantes: "🍽️",
  Hogar: "🏠",
  Servicios: "💡",
  Transporte: "🚗",
  Salud: "💊",
  Entretenimiento: "🎬",
  Viajes: "✈️",
  Compras: "🛍️",
  Mascotas: "🐾",
  Otros: "📌"
};

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function getCategoryIcon(category, tipo = "Gasto") {
  if (tipo === "Abono") return "🤝";
  return CATEGORY_ICONS[category] || "📌";
}

export function formatCOP(value) {
  const num = Math.round(Number(value) || 0);
  const absFormatted = Math.abs(num).toLocaleString("es-CO", {
    maximumFractionDigits: 0
  });
  return num < 0 ? `-$ ${absFormatted}` : `$ ${absFormatted}`;
}

export function formatDigitsWithDots(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  const num = Number(digits);
  if (!Number.isFinite(num)) return "";
  return num.toLocaleString("es-CO", { maximumFractionDigits: 0 });
}

export function parseDigitsToInt(raw) {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return 0;
  const num = Number(digits);
  return Number.isFinite(num) ? Math.round(num) : 0;
}

export function formatMonthLabel(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return String(ym || "");
  const [y, m] = ym.split("-").map(Number);
  const months = [
    "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
    "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"
  ];
  return `${months[(m || 1) - 1] || ""} ${y}`;
}

export function formatShortDate(iso) {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return String(iso || "");
  const [y, m, d] = iso.split("-").map(Number);
  const shortMonths = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
  return `${d} ${shortMonths[(m || 1) - 1] || ""} ${y}`;
}

export function todayIsoLocal() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const min = Math.floor(s / 60);
  const sec = String(s % 60).padStart(2, "0");
  return `${min}:${sec}`;
}
