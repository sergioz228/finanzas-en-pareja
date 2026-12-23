/**
 * Integración con Google Gemini API (Free Tier) para leer:
 * - Pantallazos de transferencias de Bancolombia / Nequi / apps de tarjeta
 * - Fotos de recibos / facturas / datáfono
 * - Texto libre o SMS bancarios pegados
 * - Notas de voz en español
 */

import {
  CATEGORIAS,
  MEDIOS_PAGO,
  getPeople,
  getTimezone,
  todayInTimezone,
  normalizeMovement
} from "./domain.js";

const DEFAULT_MODEL = "gemini-3.5-flash-lite";

function buildResponseSchema(p1, p2) {
  return {
    type: "OBJECT",
    properties: {
      tipo: {
        type: "STRING",
        enum: ["Gasto", "Abono"]
      },
      fecha: {
        type: "STRING",
        description: "Fecha en formato YYYY-MM-DD"
      },
      descripcion: {
        type: "STRING",
        description: "Descripción corta y clara del gasto o comercio"
      },
      categoria: {
        type: "STRING",
        enum: CATEGORIAS
      },
      medio_pago: {
        type: "STRING",
        enum: MEDIOS_PAGO
      },
      pagado_por: {
        type: "STRING",
        enum: [p1, p2]
      },
      monto: {
        type: "INTEGER",
        description: "Monto total en pesos colombianos (COP) sin puntos, comas ni decimales"
      },
      division: {
        type: "STRING",
        enum: ["50/50", `100% ${p2}`, `100% ${p1}`, "Personalizado", "Cruce de cuentas"]
      },
      pct_p1: {
        type: "INTEGER",
        description: `Porcentaje (0-100) que le corresponde pagar a ${p1}`
      },
      pct_p2: {
        type: "INTEGER",
        description: `Porcentaje (0-100) que le corresponde pagar a ${p2}`
      },
      notas: {
        type: "STRING",
        description: "Detalle adicional útil (ej: destinatario de transferencia o últimos 4 dígitos tarjeta)"
      },
      confianza: {
        type: "STRING",
        enum: ["alta", "media", "baja"]
      },
      observacion_ia: {
        type: "STRING",
        description: "Aviso breve en español si falta aclarar qué compraron o si algo no se ve bien"
      }
    },
    required: [
      "tipo",
      "fecha",
      "descripcion",
      "categoria",
      "medio_pago",
      "pagado_por",
      "monto",
      "division",
      "pct_p1",
      "pct_p2",
      "notas",
      "confianza",
      "observacion_ia"
    ]
  };
}

function buildSystemPrompt({ p1, p2, currentUser, today, forcedType }) {
  const other = currentUser === p1 ? p2 : p1;
  const forcedHint = forcedType === "Abono"
    ? `\nIMPORTANTE: El usuario indicó explícitamente que esto es un ABONO / CRUCE DE CUENTAS entre ${p1} y ${p2}. Usa tipo="Abono", division="Cruce de cuentas", pct_p1=0, pct_p2=0.`
    : "";

  return `Eres un asistente experto en finanzas de pareja en Colombia para ${p1} y ${p2}.
Hoy es ${today} (hora Colombia, America/Bogota).
Quien está subiendo este registro desde su celular es: ${currentUser} (la otra persona es ${other}).${forcedHint}

Tu tarea es extraer los datos estructurados del gasto o abono a partir de la imagen (comprobante de Bancolombia, Nequi, Daviplata, recibo de datáfono, factura, captura de tarjeta), el audio (nota de voz en español) y/o el texto/SMS bancario.

Reglas estrictas para pesos colombianos (COP):
1. El punto (.) es separador de miles en Colombia: "$ 150.000" o "$ 150.000,00" significa 150000. "$ 1.250.500" significa 1250500. Devuelve SIEMPRE un entero sin decimales en \`monto\`.
2. Interpreta jerga colombiana: "45 mil", "45k" o "45 lucas" = 45000; "1.2 millones" = 1200000.
3. Si el mensaje trae varias cifras (ej. cupo disponible o saldo), usa ÚNICAMENTE el valor de la compra/transferencia.

Reglas para tipo y división:
4. Por defecto, todo es \`tipo: "Gasto"\` y \`division: "50/50"\` (\`pct_p1: 50, pct_p2: 50\`).
5. Si el texto o audio dice que es un pago entre ellos / cruce / abono / "le transferí a ${other}" / "para cuadrar cuentas", usa \`tipo: "Abono"\`, \`division: "Cruce de cuentas"\`, \`pct_p1: 0, pct_p2: 0\`.
6. Si dice que es responsabilidad 100% de ${p2} / "100% de ella" (si ${other} es ${p2}) / "todo de ${p2}", usa \`division: "100% ${p2}"\`, \`pct_p1: 0, pct_p2: 100\`.
7. Si dice que es responsabilidad 100% de ${p1} / "todo de ${p1}" / "100% mío" (si ${currentUser} es ${p1}), usa \`division: "100% ${p1}"\`, \`pct_p1: 100, pct_p2: 0\`.
8. Si dice un porcentaje específico (ej. 70/30), usa \`division: "Personalizado"\` con \`pct_p1 + pct_p2 = 100\`.
9. Si no se indica quién pagó, asume \`pagado_por: "${currentUser}"\`.

Reglas para descripción, fecha y detalles:
10. Si es un pantallazo de transferencia de Bancolombia donde solo aparece el nombre de una persona/destinatario y NO dice qué compraron, pon una descripción corta (ej: "Transferencia a <nombre>"), guarda el detalle/cuenta/comprobante en \`notas\`, y explica en \`observacion_ia\` algo como: "Confirma en qué fue esta transferencia si quieres clasificarla mejor."
11. Si la fecha es visible (ej. "23 Dic 2026" o "23/12/2026"), conviértela a \`YYYY-MM-DD\`. Si no aparece fecha, usa "${today}".
12. Si es un comprobante de Bancolombia (QR, transferencia a cuenta, etc.), usa \`medio_pago: "Transferencia Bancolombia"\`. Si es alerta de compra con tarjeta de crédito o datáfono, usa \`"Tarjeta de crédito"\` (o \`"Tarjeta débito"\` si lo especifica).
13. Si todo está claro y legible, deja \`observacion_ia\` como cadena vacía \`""\` y \`confianza: "alta"\`.`;
}

export async function analyzeExpenseWithGemini(env, options = {}) {
  const apiKey = String(env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("Falta configurar GEMINI_API_KEY en las variables de Cloudflare.");
  }

  const people = getPeople(env);
  const tz = getTimezone(env);
  const today = todayInTimezone(tz);
  const model = String(env.GEMINI_MODEL || DEFAULT_MODEL).trim() || DEFAULT_MODEL;

  const currentUser = options.currentUser === people.persona2 ? people.persona2 : people.persona1;
  const forcedType = options.forcedType === "Abono" ? "Abono" : null;

  const parts = [];

  if (options.imageBase64 && options.imageMimeType) {
    parts.push({
      inline_data: {
        mime_type: options.imageMimeType,
        data: options.imageBase64
      }
    });
  }

  if (options.audioBase64 && options.audioMimeType) {
    parts.push({
      inline_data: {
        mime_type: options.audioMimeType,
        data: options.audioBase64
      }
    });
  }

  const text = String(options.text || "").trim();
  if (text) {
    parts.push({
      text: `Texto / mensaje / SMS del usuario:\n${text}`
    });
  }

  if (parts.length === 0) {
    throw new Error("Envía una imagen, una nota de voz o un texto para analizar.");
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const requestBody = {
    system_instruction: {
      parts: [
        {
          text: buildSystemPrompt({
            p1: people.persona1,
            p2: people.persona2,
            currentUser,
            today,
            forcedType
          })
        }
      ]
    },
    contents: [
      {
        role: "user",
        parts
      }
    ],
    generationConfig: {
      temperature: 0.1,
      responseMimeType: "application/json",
      responseSchema: buildResponseSchema(people.persona1, people.persona2)
    }
  };

  let response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(requestBody)
    });
  } catch (err) {
    throw new Error(`No se pudo conectar con Gemini IA: ${err?.message || "error de red"}.`);
  }

  const rawText = await response.text();
  if (!response.ok) {
    let detail = "";
    try {
      const errJson = JSON.parse(rawText);
      detail = errJson?.error?.message || "";
    } catch {
      detail = "";
    }
    if (response.status === 429) {
      throw new Error("Se alcanzó temporalmente el límite gratuito de Gemini. Espera unos segundos e intenta de nuevo.");
    }
    throw new Error(`Error de Gemini (${response.status})${detail ? `: ${detail}` : "."}`);
  }

  let data;
  try {
    data = JSON.parse(rawText);
  } catch {
    throw new Error("Respuesta inválida de Gemini IA.");
  }

  const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  if (!candidateText) {
    throw new Error("La IA no pudo interpretar este archivo. Intenta con otra foto o ingrésalo manualmente.");
  }

  let parsed;
  try {
    parsed = JSON.parse(candidateText);
  } catch {
    // Intento de rescate si viniera envuelto en backticks
    const cleaned = candidateText.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    parsed = JSON.parse(cleaned);
  }

  if (forcedType === "Abono") {
    parsed.tipo = "Abono";
    parsed.division = "Cruce de cuentas";
    parsed.pct_p1 = 0;
    parsed.pct_p2 = 0;
  }

  const normalized = normalizeMovement(parsed, people, tz);

  return {
    ...normalized,
    confianza: parsed.confianza || "media",
    observacion_ia: String(parsed.observacion_ia || "").trim()
  };
}
