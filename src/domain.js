/**
 * Dominio compartido y reglas de cálculo — Finanzas en Pareja (Checho y Nati).
 * Espejo exacto de las fórmulas de google-apps-script/Code.gs.
 */

export const DEFAULT_PERSONA_1 = "Checho";
export const DEFAULT_PERSONA_2 = "Nati";
export const DEFAULT_TIMEZONE = "America/Bogota";

export const CATEGORIAS = [
  "Mercado",
  "Restaurantes",
  "Hogar",
  "Servicios",
  "Transporte",
  "Salud",
  "Entretenimiento",
  "Viajes",
  "Compras",
  "Mascotas",
  "Otros"
];

export const MEDIOS_PAGO = [
  "Transferencia Bancolombia",
  "Tarjeta de crédito",
  "Tarjeta débito",
  "Nequi",
  "Daviplata",
  "Efectivo",
  "PSE",
  "Otro"
];

export function getPeople(env = {}) {
  const persona1 = String(env.PERSONA_1_NAME || DEFAULT_PERSONA_1).trim() || DEFAULT_PERSONA_1;
  const persona2 = String(env.PERSONA_2_NAME || DEFAULT_PERSONA_2).trim() || DEFAULT_PERSONA_2;
  return { persona1, persona2 };
}

export function getTimezone(env = {}) {
  return String(env.TIMEZONE || DEFAULT_TIMEZONE).trim() || DEFAULT_TIMEZONE;
}

export function todayInTimezone(tz = DEFAULT_TIMEZONE) {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function currentMonthInTimezone(tz = DEFAULT_TIMEZONE) {
  return todayInTimezone(tz).slice(0, 7);
}

/**
 * Convierte valores numéricos o cadenas en formato colombiano (ej: "$ 150.000,00",
 * "150000", "45.000", "45k", "45 mil") a un entero positivo en COP.
 */
export function parseCopAmount(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }

  let s = String(value ?? "").trim().toLowerCase();
  if (!s) return 0;

  // Jerga colombiana explícita: "45 mil", "45k", "45 lucas", "1.5 millones"
  const millonMatch = s.match(/^[\$\s]*(\d+(?:[.,]\d+)?)\s*(?:millon(?:es)?|m)\b/);
  if (millonMatch) {
    const n = Number(millonMatch[1].replace(",", "."));
    return Number.isFinite(n) ? Math.round(n * 1_000_000) : 0;
  }

  const milMatch = s.match(/^[\$\s]*(\d+(?:[.,]\d+)?)\s*(?:mil|k|lucas?)\b/);
  if (milMatch) {
    const n = Number(milMatch[1].replace(",", "."));
    return Number.isFinite(n) ? Math.round(n * 1_000) : 0;
  }

  // Limpiar moneda y espacios
  s = s.replace(/[^\d.,-]/g, "");
  if (!s) return 0;

  const hasDot = s.includes(".");
  const hasComma = s.includes(",");

  if (hasDot && hasComma) {
    // Determinar cuál es separador decimal por la última aparición
    const lastDot = s.lastIndexOf(".");
    const lastComma = s.lastIndexOf(",");
    if (lastComma > lastDot) {
      // Formato COP/ES: 150.000,00
      s = s.replace(/\./g, "").replace(",", ".");
    } else {
      // Formato US: 150,000.00
      s = s.replace(/,/g, "");
    }
  } else if (hasDot) {
    const parts = s.split(".");
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      // Separador de miles: 150.000 o 1.250.000
      s = s.replace(/\./g, "");
    }
  } else if (hasComma) {
    const parts = s.split(",");
    if (parts.length > 2 || (parts.length === 2 && parts[1].length === 3)) {
      // Separador de miles US: 150,000
      s = s.replace(/,/g, "");
    } else {
      // Decimal coma: 150000,50
      s = s.replace(",", ".");
    }
  }

  const parsed = Number(s);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.round(parsed));
}

export function normalizeCategory(value) {
  const raw = String(value || "").trim();
  if (!raw) return "Otros";
  const found = CATEGORIAS.find((c) => c.toLowerCase() === raw.toLowerCase());
  if (found) return found;
  const lower = raw.toLowerCase();
  if (lower.includes("super") || lower.includes("mercado") || lower.includes("tienda") || lower.includes("d1") || lower.includes("exito") || lower.includes("éxito") || lower.includes("ara") || lower.includes("carulla") || lower.includes("jumbo")) return "Mercado";
  if (lower.includes("restaur") || lower.includes("comida") || lower.includes("almuerz") || lower.includes("cena") || lower.includes("cafe") || lower.includes("café") || lower.includes("rappi") || lower.includes("domicilio") || lower.includes("desayun")) return "Restaurantes";
  if (lower.includes("servic") || lower.includes("luz") || lower.includes("agua") || lower.includes("gas") || lower.includes("internet") || lower.includes("epm") || lower.includes("enel") || lower.includes("celular") || lower.includes("energ")) return "Servicios";
  if (lower.includes("hogar") || lower.includes("casa") || lower.includes("arriend") || lower.includes("aseo") || lower.includes("admin") || lower.includes("apartamento") || lower.includes("mueble")) return "Hogar";
  if (lower.includes("transp") || lower.includes("uber") || lower.includes("didi") || lower.includes("taxi") || lower.includes("gasolin") || lower.includes("peaje") || lower.includes("parquead") || lower.includes("metro")) return "Transporte";
  if (lower.includes("salud") || lower.includes("farmac") || lower.includes("medic") || lower.includes("eps") || lower.includes("droguer") || lower.includes("odonto")) return "Salud";
  if (lower.includes("entreten") || lower.includes("cine") || lower.includes("netflix") || lower.includes("spotify") || lower.includes("concert") || lower.includes("bar") || lower.includes("juego")) return "Entretenimiento";
  if (lower.includes("viaj") || lower.includes("vuelo") || lower.includes("hotel") || lower.includes("airbnb") || lower.includes("paseo")) return "Viajes";
  if (lower.includes("mascota") || lower.includes("perro") || lower.includes("gato") || lower.includes("veterin")) return "Mascotas";
  if (lower.includes("compra") || lower.includes("ropa") || lower.includes("amazon") || lower.includes("mercado libre") || lower.includes("regalo")) return "Compras";
  return "Otros";
}

export function normalizePaymentMethod(value) {
  const raw = String(value || "").trim();
  if (!raw) return "Transferencia Bancolombia";
  const found = MEDIOS_PAGO.find((m) => m.toLowerCase() === raw.toLowerCase());
  if (found) return found;
  const lower = raw.toLowerCase();
  if (lower.includes("nequi")) return "Nequi";
  if (lower.includes("daviplata")) return "Daviplata";
  if (lower.includes("crédito") || lower.includes("credito") || lower.includes("visa") || lower.includes("mastercard") || lower.includes("amex") || lower.includes("t.c")) return "Tarjeta de crédito";
  if (lower.includes("débito") || lower.includes("debito") || lower.includes("t.d")) return "Tarjeta débito";
  if (lower.includes("efectivo") || lower.includes("cash")) return "Efectivo";
  if (lower.includes("pse")) return "PSE";
  if (lower.includes("bancolombia") || lower.includes("transferencia") || lower.includes("llave") || lower.includes("bre-b")) return "Transferencia Bancolombia";
  return "Otro";
}

export function normalizePerson(value, people) {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === people.persona2.toLowerCase() || raw === "nati" || raw === "natalia" || raw === "esposa" || raw === "ella" || raw === "p2") {
    return people.persona2;
  }
  return people.persona1;
}

/**
 * Normaliza y valida un movimiento y calcula su impacto exacto en el saldo continuo.
 * Impacto positivo (+) => persona2 (Nati) le debe a persona1 (Checho).
 * Impacto negativo (-) => persona1 (Checho) le debe a persona2 (Nati).
 */
export function normalizeMovement(input = {}, people = { persona1: DEFAULT_PERSONA_1, persona2: DEFAULT_PERSONA_2 }, tz = DEFAULT_TIMEZONE) {
  const p1 = people.persona1;
  const p2 = people.persona2;

  const tipoRaw = String(input.tipo || "Gasto").trim().toLowerCase();
  const tipo = tipoRaw === "abono" || tipoRaw === "cruce" ? "Abono" : "Gasto";

  const fechaRaw = String(input.fecha || "").trim();
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(fechaRaw) ? fechaRaw : todayInTimezone(tz);
  const mes = fecha.slice(0, 7);

  const monto = parseCopAmount(input.monto);
  const pagado_por = normalizePerson(input.pagado_por, people);

  const descripcion = String(input.descripcion || "").trim() ||
    (tipo === "Abono" ? "Cruce de cuentas" : "Gasto compartido");

  const categoria = tipo === "Abono" ? "Otros" : normalizeCategory(input.categoria);
  const medio_pago = normalizePaymentMethod(input.medio_pago);
  const notas = String(input.notas || "").trim().slice(0, 500);

  let division = String(input.division || (tipo === "Abono" ? "Cruce de cuentas" : "50/50")).trim();
  let pct_p1 = 50;
  let pct_p2 = 50;

  if (tipo === "Abono") {
    division = "Cruce de cuentas";
    pct_p1 = 0;
    pct_p2 = 0;
  } else {
    const divLower = division.toLowerCase();
    const rawPct1 = input.pct_p1 !== undefined && input.pct_p1 !== "" ? Number(input.pct_p1) : NaN;
    const rawPct2 = input.pct_p2 !== undefined && input.pct_p2 !== "" ? Number(input.pct_p2) : NaN;

    if (divLower === "50/50" || divLower === "mitad") {
      pct_p1 = 50;
      pct_p2 = 50;
      division = "50/50";
    } else if (divLower === `100% ${p2.toLowerCase()}` || divLower === "100_p2") {
      pct_p1 = 0;
      pct_p2 = 100;
      division = `100% ${p2}`;
    } else if (divLower === `100% ${p1.toLowerCase()}` || divLower === "100_p1") {
      pct_p1 = 100;
      pct_p2 = 0;
      division = `100% ${p1}`;
    } else if (Number.isFinite(rawPct1) && rawPct1 >= 0 && rawPct1 <= 100) {
      pct_p1 = Math.round(rawPct1);
      pct_p2 = 100 - pct_p1;
      if (pct_p1 === 50) division = "50/50";
      else if (pct_p1 === 0) division = `100% ${p2}`;
      else if (pct_p1 === 100) division = `100% ${p1}`;
      else division = "Personalizado";
    } else if (Number.isFinite(rawPct2) && rawPct2 >= 0 && rawPct2 <= 100) {
      pct_p2 = Math.round(rawPct2);
      pct_p1 = 100 - pct_p2;
      if (pct_p1 === 50) division = "50/50";
      else if (pct_p1 === 0) division = `100% ${p2}`;
      else if (pct_p1 === 100) division = `100% ${p1}`;
      else division = "Personalizado";
    } else {
      pct_p1 = 50;
      pct_p2 = 50;
      division = "50/50";
    }
  }

  const corresponde_p1 = tipo === "Gasto" ? Math.round((monto * pct_p1) / 100) : 0;
  const corresponde_p2 = tipo === "Gasto" ? monto - corresponde_p1 : 0;

  let impacto_saldo = 0;
  if (tipo === "Abono") {
    impacto_saldo = pagado_por === p1 ? monto : -monto;
  } else {
    impacto_saldo = pagado_por === p1 ? corresponde_p2 : -corresponde_p1;
  }

  const out = {
    fecha,
    mes,
    tipo,
    descripcion,
    categoria,
    medio_pago,
    pagado_por,
    monto,
    division,
    pct_p1,
    pct_p2,
    corresponde_p1,
    corresponde_p2,
    impacto_saldo,
    notas
  };

  if (input.id) out.id = String(input.id).trim();
  if (input.creado_el) out.creado_el = String(input.creado_el).trim();

  return out;
}

/**
 * Calcula el resumen continuo estilo Tricount + métricas por mes y categoría.
 */
export function computeBalanceSummary(movements = [], people = { persona1: DEFAULT_PERSONA_1, persona2: DEFAULT_PERSONA_2 }, activeMonth = currentMonthInTimezone()) {
  const p1 = people.persona1;
  const p2 = people.persona2;

  let saldoNeto = 0;
  let totalGastos = 0;
  let totalAbonos = 0;
  let totalPagadoP1 = 0;
  let totalPagadoP2 = 0;

  const monthsSet = new Set([activeMonth]);
  const byMonth = {};
  const categoryTotalsAll = {};

  for (const m of movements) {
    const mes = m.mes || (m.fecha ? String(m.fecha).slice(0, 7) : activeMonth);
    monthsSet.add(mes);

    if (!byMonth[mes]) {
      byMonth[mes] = {
        mes,
        total_gastos: 0,
        total_abonos: 0,
        pagado_p1: 0,
        pagado_p2: 0,
        corresponde_p1: 0,
        corresponde_p2: 0,
        abono_p1: 0,
        abono_p2: 0,
        cantidad_gastos: 0,
        cantidad_abonos: 0,
        categorias: {}
      };
    }

    const bucket = byMonth[mes];
    const monto = Number(m.monto) || 0;
    const impacto = Number(m.impacto_saldo) || 0;
    saldoNeto += impacto;

    if (m.tipo === "Abono") {
      totalAbonos += monto;
      bucket.total_abonos += monto;
      bucket.cantidad_abonos += 1;
      if (m.pagado_por === p1) bucket.abono_p1 += monto;
      else bucket.abono_p2 += monto;
    } else {
      totalGastos += monto;
      bucket.total_gastos += monto;
      bucket.cantidad_gastos += 1;
      if (m.pagado_por === p1) {
        totalPagadoP1 += monto;
        bucket.pagado_p1 += monto;
      } else {
        totalPagadoP2 += monto;
        bucket.pagado_p2 += monto;
      }
      bucket.corresponde_p1 += Number(m.corresponde_p1) || 0;
      bucket.corresponde_p2 += Number(m.corresponde_p2) || 0;

      const cat = m.categoria || "Otros";
      bucket.categorias[cat] = (bucket.categorias[cat] || 0) + monto;
      categoryTotalsAll[cat] = (categoryTotalsAll[cat] || 0) + monto;
    }
  }

  const meses = Array.from(monthsSet).sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  const mesActual = byMonth[activeMonth] || {
    mes: activeMonth,
    total_gastos: 0,
    total_abonos: 0,
    pagado_p1: 0,
    pagado_p2: 0,
    corresponde_p1: 0,
    corresponde_p2: 0,
    abono_p1: 0,
    abono_p2: 0,
    cantidad_gastos: 0,
    cantidad_abonos: 0,
    categorias: {}
  };

  const roundedNet = Math.round(saldoNeto);

  return {
    persona1: p1,
    persona2: p2,
    saldo_neto: roundedNet,
    deudor: roundedNet > 0 ? p2 : roundedNet < 0 ? p1 : null,
    acreedor: roundedNet > 0 ? p1 : roundedNet < 0 ? p2 : null,
    monto_deuda: Math.abs(roundedNet),
    total_gastos: Math.round(totalGastos),
    total_abonos: Math.round(totalAbonos),
    total_pagado_p1: Math.round(totalPagadoP1),
    total_pagado_p2: Math.round(totalPagadoP2),
    mes_actual_key: activeMonth,
    mes_actual: mesActual,
    por_mes: byMonth,
    categorias_total: categoryTotalsAll,
    meses
  };
}
