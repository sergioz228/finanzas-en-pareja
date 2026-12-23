/**
 * Finanzas en Pareja — Checho y Nati
 * Conector de Google Apps Script para Google Sheets.
 *
 * INSTRUCCIONES RÁPIDAS:
 * 1. Abre tu Google Sheet compartido.
 * 2. Ve a Extensiones -> Apps Script.
 * 3. Borra el contenido inicial y pega TODO este archivo.
 * 4. Cambia DEFAULT_SECRET abajo por una clave larga propia (o guárdala en
 *    Configuración del proyecto -> Propiedades del script como APPS_SCRIPT_SECRET).
 * 5. Guarda (Ctrl+S), selecciona la función `inicializarHoja` arriba y presiona "Ejecutar".
 * 6. Ve a Implementar -> Nueva implementación -> Tipo: App web:
 *      - Ejecutar como: Yo
 *      - Quién tiene acceso: Cualquier persona
 * 7. Copia la URL que termina en /exec y ponla en Cloudflare como APPS_SCRIPT_URL.
 */

var PERSONA_1 = "Checho";
var PERSONA_2 = "Nati";
var DEFAULT_SECRET = "CAMBIA_ESTE_SECRETO_LARGO";
var TIMEZONE = "America/Bogota";

var SHEET_MOVIMIENTOS = "Movimientos";
var SHEET_RESUMEN = "Resumen";

var CATEGORIAS = [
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

var MEDIOS_PAGO = [
  "Transferencia Bancolombia",
  "Tarjeta de crédito",
  "Tarjeta débito",
  "Nequi",
  "Daviplata",
  "Efectivo",
  "PSE",
  "Otro"
];

var COLOR_PRIMARY = "#0F766E";
var COLOR_PRIMARY_LIGHT = "#ECFDF5";
var COLOR_SUBHEADER = "#F1F5F9";
var COLOR_BORDER = "#CBD5E1";
var COLOR_TEXT = "#0F172A";
var COLOR_MUTED = "#475569";
var FORMAT_COP = '"$ "#,##0';
var FORMAT_DATE = "yyyy-mm-dd";

/**
 * Ejecuta esta función UNA sola vez desde el editor de Apps Script
 * para crear y formatear las pestañas `Movimientos` y `Resumen` con fórmulas.
 */
function inicializarHoja() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var movSheet = setupMovimientosSheet_(ss);
  setupResumenSheet_(ss);
  ss.setActiveSheet(movSheet);
  SpreadsheetApp.flush();
  return {
    ok: true,
    message: "Hojas Movimientos y Resumen listas."
  };
}

/**
 * Endpoint GET simple (no expone datos privados).
 */
function doGet() {
  return jsonResponse_({
    ok: true,
    service: "Finanzas " + PERSONA_1 + " y " + PERSONA_2 + " Apps Script"
  });
}

/**
 * Endpoint POST principal consumido por Cloudflare Worker.
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: "Solicitud vacía." });
    }

    var body = JSON.parse(e.postData.contents);
    var expectedSecret = getConfiguredSecret_();

    if (!expectedSecret || expectedSecret === "CAMBIA_ESTE_SECRETO_LARGO") {
      // Permitimos usar el secreto solo si fue cambiado, pero avisamos si sigue el de ejemplo.
      if (body.secret !== expectedSecret) {
        return jsonResponse_({ ok: false, error: "No autorizado (secreto inválido)." });
      }
    } else if (!constantTimeEquals_(String(body.secret || ""), expectedSecret)) {
      return jsonResponse_({ ok: false, error: "No autorizado (secreto inválido)." });
    }

    var action = String(body.action || "").trim();
    var payload = body.payload || {};

    if (action === "health") {
      var ssHealth = SpreadsheetApp.getActiveSpreadsheet();
      return jsonResponse_({
        ok: true,
        sheetName: ssHealth.getName(),
        persona1: PERSONA_1,
        persona2: PERSONA_2,
        initialized: Boolean(ssHealth.getSheetByName(SHEET_MOVIMIENTOS))
      });
    }

    if (action === "list") {
      return jsonResponse_(handleList_());
    }

    if (action === "create" || action === "update" || action === "delete") {
      var lock = LockService.getScriptLock();
      lock.waitLock(10000);
      try {
        if (action === "create") {
          return jsonResponse_(handleCreate_(payload));
        }
        if (action === "update") {
          return jsonResponse_(handleUpdate_(payload));
        }
        if (action === "delete") {
          return jsonResponse_(handleDelete_(payload));
        }
      } finally {
        lock.releaseLock();
      }
    }

    return jsonResponse_({ ok: false, error: "Acción desconocida: " + action });
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err && err.message ? String(err.message) : "Error interno en Apps Script."
    });
  }
}

/* =========================================================================
 * OPERACIONES CRUD
 * ========================================================================= */

function handleList_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureMovimientosSheet_(ss);
  var lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    return {
      ok: true,
      movements: [],
      summary: computeSummaryFromMovements_([])
    };
  }

  var values = sheet.getRange(2, 1, lastRow - 1, 17).getValues();
  var movements = [];

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var id = String(row[0] || "").trim();
    if (!id) continue;

    movements.push(rowToMovement_(row));
  }

  // Más reciente primero: Fecha desc, luego Creado el desc
  movements.sort(function (a, b) {
    if (a.fecha !== b.fecha) return a.fecha < b.fecha ? 1 : -1;
    return a.creado_el < b.creado_el ? 1 : a.creado_el > b.creado_el ? -1 : 0;
  });

  return {
    ok: true,
    movements: movements,
    summary: computeSummaryFromMovements_(movements)
  };
}

function handleCreate_(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureMovimientosSheet_(ss);

  var m = sanitizeMovementPayload_(payload, null);
  var rowIdx = sheet.getLastRow() + 1;

  writeMovementRow_(sheet, rowIdx, m);
  SpreadsheetApp.flush();

  var savedRow = sheet.getRange(rowIdx, 1, 1, 17).getValues()[0];
  return {
    ok: true,
    movement: rowToMovement_(savedRow)
  };
}

function handleUpdate_(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureMovimientosSheet_(ss);
  var targetId = String(payload.id || "").trim();
  if (!targetId) {
    return { ok: false, error: "Falta el ID del movimiento a actualizar." };
  }

  var rowIdx = findRowById_(sheet, targetId);
  if (rowIdx === -1) {
    return { ok: false, error: "No se encontró el movimiento con ID: " + targetId };
  }

  var existingCreatedAt = sheet.getRange(rowIdx, 17).getValue();
  var m = sanitizeMovementPayload_(payload, {
    id: targetId,
    creado_el: existingCreatedAt ? String(existingCreatedAt) : nowIso_()
  });

  writeMovementRow_(sheet, rowIdx, m);
  SpreadsheetApp.flush();

  var savedRow = sheet.getRange(rowIdx, 1, 1, 17).getValues()[0];
  return {
    ok: true,
    movement: rowToMovement_(savedRow)
  };
}

function handleDelete_(payload) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ensureMovimientosSheet_(ss);
  var targetId = String(payload.id || "").trim();
  if (!targetId) {
    return { ok: false, error: "Falta el ID del movimiento a eliminar." };
  }

  var rowIdx = findRowById_(sheet, targetId);
  if (rowIdx === -1) {
    return { ok: false, error: "No se encontró el movimiento con ID: " + targetId };
  }

  sheet.deleteRow(rowIdx);
  SpreadsheetApp.flush();

  return {
    ok: true,
    deletedId: targetId
  };
}

/* =========================================================================
 * ESCRITURA DE FILAS Y FÓRMULAS (COLUMNAS A–Q)
 *   A: ID                 B: Fecha              C: Mes (fórmula)
 *   D: Tipo               E: Descripción        F: Categoría
 *   G: Medio de pago      H: Pagado por         I: Monto (COP)
 *   J: División           K: % Checho           L: % Nati
 *   M: Corresponde Checho (fórmula)
 *   N: Corresponde Nati (fórmula)
 *   O: Impacto Saldo (fórmula)
 *   P: Notas              Q: Creado el
 * ========================================================================= */

function writeMovementRow_(sheet, rowIdx, m) {
  var dateObj = parseIsoDateLocal_(m.fecha);

  // Escribir columnas de datos (A..B, D..L, P..Q) respetando fórmulas en C, M, N, O
  sheet.getRange(rowIdx, 1, 1, 2).setValues([[m.id, dateObj]]);
  sheet.getRange(rowIdx, 4, 1, 9).setValues([[
    m.tipo,
    m.descripcion,
    m.categoria,
    m.medio_pago,
    m.pagado_por,
    m.monto,
    m.division,
    m.pct_p1,
    m.pct_p2
  ]]);
  sheet.getRange(rowIdx, 16, 1, 2).setValues([[m.notas, m.creado_el]]);

  // Escribir fórmulas exactas en C, M, N, O (en inglés para setFormula; independiente del locale)
  sheet.getRange(rowIdx, 3).setFormula(
    '=IF(B' + rowIdx + '="","",YEAR(B' + rowIdx + ')&"-"&RIGHT("0"&MONTH(B' + rowIdx + '),2))'
  );
  sheet.getRange(rowIdx, 13).setFormula(
    '=IF(D' + rowIdx + '="Gasto",ROUND(I' + rowIdx + '*K' + rowIdx + '/100,0),0)'
  );
  sheet.getRange(rowIdx, 14).setFormula(
    '=IF(D' + rowIdx + '="Gasto",I' + rowIdx + '-M' + rowIdx + ',0)'
  );
  // Impacto positivo (+) => Nati (P2) le debe a Checho (P1)
  // Impacto negativo (-) => Checho (P1) le debe a Nati (P2)
  sheet.getRange(rowIdx, 15).setFormula(
    '=IF(D' + rowIdx + '="Abono",IF(H' + rowIdx + '="' + PERSONA_1 + '",I' + rowIdx + ',-I' + rowIdx + '),IF(D' + rowIdx + '="Gasto",IF(H' + rowIdx + '="' + PERSONA_1 + '",N' + rowIdx + ',-M' + rowIdx + '),0))'
  );

  // Formatos numéricos y fecha
  sheet.getRange(rowIdx, 2).setNumberFormat(FORMAT_DATE);
  sheet.getRange(rowIdx, 9).setNumberFormat(FORMAT_COP);
  sheet.getRange(rowIdx, 11, 1, 2).setNumberFormat("0");
  sheet.getRange(rowIdx, 13, 1, 3).setNumberFormat(FORMAT_COP);
}

function rowToMovement_(row) {
  var fechaStr = formatDateCell_(row[1]);
  var mesStr = String(row[2] || "").trim();
  if (!mesStr && fechaStr.length >= 7) {
    mesStr = fechaStr.substring(0, 7);
  }

  var tipo = String(row[3] || "Gasto").trim();
  var monto = Math.round(Number(row[8]) || 0);
  var pagadoPor = String(row[7] || PERSONA_1).trim();
  var pctP1 = tipo === "Abono" ? 0 : Math.round(Number(row[10]));
  var pctP2 = tipo === "Abono" ? 0 : Math.round(Number(row[11]));
  if (isNaN(pctP1)) pctP1 = 50;
  if (isNaN(pctP2)) pctP2 = 100 - pctP1;

  var correspondeP1 = Number(row[12]);
  var correspondeP2 = Number(row[13]);
  var impactoSaldo = Number(row[14]);

  if (isNaN(correspondeP1)) {
    correspondeP1 = tipo === "Gasto" ? Math.round((monto * pctP1) / 100) : 0;
  }
  if (isNaN(correspondeP2)) {
    correspondeP2 = tipo === "Gasto" ? monto - correspondeP1 : 0;
  }
  if (isNaN(impactoSaldo)) {
    if (tipo === "Abono") {
      impactoSaldo = pagadoPor === PERSONA_1 ? monto : -monto;
    } else {
      impactoSaldo = pagadoPor === PERSONA_1 ? correspondeP2 : -correspondeP1;
    }
  }

  return {
    id: String(row[0] || "").trim(),
    fecha: fechaStr,
    mes: mesStr,
    tipo: tipo,
    descripcion: String(row[4] || "").trim(),
    categoria: String(row[5] || "Otros").trim(),
    medio_pago: String(row[6] || "Otro").trim(),
    pagado_por: pagadoPor,
    monto: monto,
    division: String(row[9] || (tipo === "Abono" ? "Cruce de cuentas" : "50/50")).trim(),
    pct_p1: pctP1,
    pct_p2: pctP2,
    corresponde_p1: Math.round(correspondeP1),
    corresponde_p2: Math.round(correspondeP2),
    impacto_saldo: Math.round(impactoSaldo),
    notas: String(row[15] || "").trim(),
    creado_el: String(row[16] || "").trim()
  };
}

function sanitizeMovementPayload_(input, existing) {
  var id = existing && existing.id
    ? existing.id
    : (String(input.id || "").trim() || ("mov_" + Date.now() + "_" + Math.floor(Math.random() * 10000)));

  var tipo = String(input.tipo || "Gasto").trim() === "Abono" ? "Abono" : "Gasto";
  var fechaRaw = String(input.fecha || "").trim();
  var fecha = /^\d{4}-\d{2}-\d{2}$/.test(fechaRaw) ? fechaRaw : todayIso_();

  var monto = Math.round(Number(input.monto) || 0);
  if (monto <= 0) {
    throw new Error("El monto debe ser mayor a $0.");
  }

  var pagadoPor = String(input.pagado_por || PERSONA_1).trim();
  if (pagadoPor !== PERSONA_1 && pagadoPor !== PERSONA_2) {
    pagadoPor = PERSONA_1;
  }

  var descripcion = String(input.descripcion || "").trim();
  if (!descripcion) {
    descripcion = tipo === "Abono" ? "Cruce de cuentas" : "Gasto compartido";
  }

  var categoria = String(input.categoria || (tipo === "Abono" ? "Otros" : "Otros")).trim();
  var medioPago = String(input.medio_pago || "Transferencia Bancolombia").trim();

  var division = String(input.division || (tipo === "Abono" ? "Cruce de cuentas" : "50/50")).trim();
  var pctP1 = 50;
  var pctP2 = 50;

  if (tipo === "Abono") {
    division = "Cruce de cuentas";
    pctP1 = 0;
    pctP2 = 0;
  } else {
    var rawPct1 = Number(input.pct_p1);
    if (division === "100% " + PERSONA_2) {
      pctP1 = 0;
      pctP2 = 100;
    } else if (division === "100% " + PERSONA_1) {
      pctP1 = 100;
      pctP2 = 0;
    } else if (division === "50/50") {
      pctP1 = 50;
      pctP2 = 50;
    } else if (!isNaN(rawPct1) && rawPct1 >= 0 && rawPct1 <= 100) {
      pctP1 = Math.round(rawPct1);
      pctP2 = 100 - pctP1;
      if (pctP1 === 50) division = "50/50";
      else if (pctP1 === 0) division = "100% " + PERSONA_2;
      else if (pctP1 === 100) division = "100% " + PERSONA_1;
      else division = "Personalizado";
    } else {
      division = "50/50";
      pctP1 = 50;
      pctP2 = 50;
    }
  }

  return {
    id: id,
    fecha: fecha,
    tipo: tipo,
    descripcion: descripcion,
    categoria: categoria,
    medio_pago: medioPago,
    pagado_por: pagadoPor,
    monto: monto,
    division: division,
    pct_p1: pctP1,
    pct_p2: pctP2,
    notas: String(input.notas || "").trim(),
    creado_el: existing && existing.creado_el ? existing.creado_el : (String(input.creado_el || "").trim() || nowIso_())
  };
}

function computeSummaryFromMovements_(movements) {
  var net = 0;
  var totalGastos = 0;
  var totalAbonos = 0;
  for (var i = 0; i < movements.length; i++) {
    var m = movements[i];
    net += m.impacto_saldo || 0;
    if (m.tipo === "Abono") totalAbonos += m.monto || 0;
    else totalGastos += m.monto || 0;
  }
  return {
    saldo_neto: Math.round(net),
    deudor: net > 0 ? PERSONA_2 : net < 0 ? PERSONA_1 : null,
    acreedor: net > 0 ? PERSONA_1 : net < 0 ? PERSONA_2 : null,
    monto_deuda: Math.abs(Math.round(net)),
    total_gastos: Math.round(totalGastos),
    total_abonos: Math.round(totalAbonos)
  };
}

/* =========================================================================
 * CONFIGURACIÓN AUTOMÁTICA DE LAS PESTAÑAS
 * ========================================================================= */

function ensureMovimientosSheet_(ss) {
  var sheet = ss.getSheetByName(SHEET_MOVIMIENTOS);
  if (!sheet) {
    sheet = setupMovimientosSheet_(ss);
  }
  return sheet;
}

function setupMovimientosSheet_(ss) {
  var sheet = ss.getSheetByName(SHEET_MOVIMIENTOS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_MOVIMIENTOS);
  }

  var headers = [
    "ID",
    "Fecha",
    "Mes",
    "Tipo",
    "Descripción",
    "Categoría",
    "Medio de pago",
    "Pagado por",
    "Monto (COP)",
    "División",
    "% " + PERSONA_1,
    "% " + PERSONA_2,
    "Corresponde " + PERSONA_1,
    "Corresponde " + PERSONA_2,
    "Impacto Saldo",
    "Notas",
    "Creado el"
  ];

  var headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange
    .setBackground(COLOR_PRIMARY)
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setVerticalAlignment("middle")
    .setWrap(true);
  sheet.setRowHeight(1, 34);
  sheet.setFrozenRows(1);

  // Anchos cómodos
  var widths = [170, 105, 85, 80, 230, 130, 185, 105, 120, 130, 80, 80, 130, 130, 130, 220, 160];
  for (var c = 0; c < widths.length; c++) {
    sheet.setColumnWidth(c + 1, widths[c]);
  }

  // Ocultar ID y Creado el para una vista más limpia (siguen intactos para el Worker)
  sheet.hideColumns(1);
  sheet.hideColumns(17);

  // Formatos en columna completa
  sheet.getRange("B2:B").setNumberFormat(FORMAT_DATE);
  sheet.getRange("I2:I").setNumberFormat(FORMAT_COP);
  sheet.getRange("K2:L").setNumberFormat("0");
  sheet.getRange("M2:O").setNumberFormat(FORMAT_COP);

  // Filtro automático
  if (sheet.getFilter()) {
    sheet.getFilter().remove();
  }
  sheet.getRange(1, 1, 1, headers.length).createFilter();

  return sheet;
}

function setupResumenSheet_(ss) {
  var sheet = ss.getSheetByName(SHEET_RESUMEN);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_RESUMEN);
  } else {
    sheet.clear();
  }

  // Título
  sheet.getRange("A1:D1").merge()
    .setValue("FINANZAS EN PAREJA — " + PERSONA_1.toUpperCase() + " & " + PERSONA_2.toUpperCase())
    .setBackground(COLOR_PRIMARY)
    .setFontColor("#FFFFFF")
    .setFontWeight("bold")
    .setFontSize(13)
    .setHorizontalAlignment("left")
    .setVerticalAlignment("middle");
  sheet.setRowHeight(1, 38);

  // Bloque 1: Saldo actual estilo Tricount
  sheet.getRange("A2:D2").merge()
    .setValue("1. Saldo actual continuo (estilo Tricount)")
    .setBackground(COLOR_SUBHEADER)
    .setFontColor(COLOR_TEXT)
    .setFontWeight("bold");

  sheet.getRange("A3").setValue("Saldo neto (" + PERSONA_1 + " - " + PERSONA_2 + ")").setFontWeight("bold");
  sheet.getRange("B3").setFormula("=SUM(" + SHEET_MOVIMIENTOS + "!O2:O)").setNumberFormat(FORMAT_COP).setFontWeight("bold");
  sheet.getRange("C3:D3").merge()
    .setFormula('=IF(B3>0,"' + PERSONA_2 + ' le debe a ' + PERSONA_1 + '",IF(B3<0,"' + PERSONA_1 + ' le debe a ' + PERSONA_2 + '","Están a paz y salvo"))')
    .setBackground(COLOR_PRIMARY_LIGHT)
    .setFontColor(COLOR_PRIMARY)
    .setFontWeight("bold")
    .setHorizontalAlignment("center");

  sheet.getRange("A4").setValue("Monto exacto a cruzar");
  sheet.getRange("B4").setFormula("=ABS(B3)").setNumberFormat(FORMAT_COP).setFontSize(14).setFontWeight("bold").setFontColor(COLOR_PRIMARY);
  sheet.getRange("C4:D4").merge()
    .setValue("Positivo: " + PERSONA_2 + " debe · Negativo: " + PERSONA_1 + " debe")
    .setFontColor(COLOR_MUTED)
    .setFontSize(9);

  // Bloque 2: Resumen del mes actual (sin tokens locale-dependientes)
  sheet.getRange("A6:D6").merge()
    .setValue("2. Resumen del mes actual")
    .setBackground(COLOR_SUBHEADER)
    .setFontColor(COLOR_TEXT)
    .setFontWeight("bold");

  sheet.getRange("A7").setValue("Mes actual (YYYY-MM)");
  sheet.getRange("B7").setFormula('=YEAR(TODAY())&"-"&RIGHT("0"&MONTH(TODAY()),2)').setFontWeight("bold").setHorizontalAlignment("center");

  var mesRows = [
    ["Total gastos del mes", '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!C:C,B7,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto")'],
    ["Pagado por " + PERSONA_1, '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!C:C,B7,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto",' + SHEET_MOVIMIENTOS + '!H:H,"' + PERSONA_1 + '")'],
    ["Pagado por " + PERSONA_2, '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!C:C,B7,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto",' + SHEET_MOVIMIENTOS + '!H:H,"' + PERSONA_2 + '")'],
    ["Corresponde a " + PERSONA_1, '=SUMIFS(' + SHEET_MOVIMIENTOS + '!M:M,' + SHEET_MOVIMIENTOS + '!C:C,B7,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto")'],
    ["Corresponde a " + PERSONA_2, '=SUMIFS(' + SHEET_MOVIMIENTOS + '!N:N,' + SHEET_MOVIMIENTOS + '!C:C,B7,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto")'],
    ["Abonos / Cruces del mes", '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!C:C,B7,' + SHEET_MOVIMIENTOS + '!D:D,"Abono")']
  ];
  for (var i = 0; i < mesRows.length; i++) {
    var r = 8 + i;
    sheet.getRange(r, 1).setValue(mesRows[i][0]);
    sheet.getRange(r, 2).setFormula(mesRows[i][1]).setNumberFormat(FORMAT_COP);
  }
  sheet.getRange("A8:B8").setFontWeight("bold");

  // Bloque 3: Gastos por categoría (Mes actual y Total histórico)
  var catHeaderRow = 15;
  sheet.getRange("A" + catHeaderRow + ":D" + catHeaderRow).merge()
    .setValue("3. Gastos por categoría")
    .setBackground(COLOR_SUBHEADER)
    .setFontColor(COLOR_TEXT)
    .setFontWeight("bold");

  sheet.getRange("A16:D16").setValues([["Categoría", "Mes actual", "Total histórico", "% del mes"]])
    .setFontWeight("bold")
    .setBorder(null, null, true, null, null, null, COLOR_BORDER, SpreadsheetApp.BorderStyle.SOLID);

  for (var k = 0; k < CATEGORIAS.length; k++) {
    var cr = 17 + k;
    sheet.getRange(cr, 1).setValue(CATEGORIAS[k]);
    sheet.getRange(cr, 2).setFormula(
      '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!C:C,$B$7,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto",' + SHEET_MOVIMIENTOS + '!F:F,A' + cr + ')'
    ).setNumberFormat(FORMAT_COP);
    sheet.getRange(cr, 3).setFormula(
      '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto",' + SHEET_MOVIMIENTOS + '!F:F,A' + cr + ')'
    ).setNumberFormat(FORMAT_COP);
    sheet.getRange(cr, 4).setFormula(
      '=IF($B$8>0,B' + cr + '/$B$8,0)'
    ).setNumberFormat("0.0%");
  }

  // Bloque 4: Totales históricos
  var histStart = 17 + CATEGORIAS.length + 1;
  sheet.getRange("A" + histStart + ":D" + histStart).merge()
    .setValue("4. Totales históricos acumulados")
    .setBackground(COLOR_SUBHEADER)
    .setFontColor(COLOR_TEXT)
    .setFontWeight("bold");

  var histRows = [
    ["Total gastos históricos", '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto")'],
    ["Total pagado por " + PERSONA_1, '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto",' + SHEET_MOVIMIENTOS + '!H:H,"' + PERSONA_1 + '")'],
    ["Total pagado por " + PERSONA_2, '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!D:D,"Gasto",' + SHEET_MOVIMIENTOS + '!H:H,"' + PERSONA_2 + '")'],
    ["Total abonos / cruces", '=SUMIFS(' + SHEET_MOVIMIENTOS + '!I:I,' + SHEET_MOVIMIENTOS + '!D:D,"Abono")']
  ];
  for (var h = 0; h < histRows.length; h++) {
    var hr = histStart + 1 + h;
    sheet.getRange(hr, 1).setValue(histRows[h][0]);
    sheet.getRange(hr, 2).setFormula(histRows[h][1]).setNumberFormat(FORMAT_COP);
  }
  sheet.getRange(histStart + 1, 1, 1, 2).setFontWeight("bold");

  // Ajustar anchos y vista limpia
  sheet.setColumnWidth(1, 240);
  sheet.setColumnWidth(2, 150);
  sheet.setColumnWidth(3, 150);
  sheet.setColumnWidth(4, 120);
  sheet.setHiddenGridlines(false);
}

/* =========================================================================
 * UTILIDADES
 * ========================================================================= */

function findRowById_(sheet, targetId) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || "").trim() === targetId) {
      return i + 2;
    }
  }
  return -1;
}

function getConfiguredSecret_() {
  var props = PropertiesService.getScriptProperties();
  var fromProps = props.getProperty("APPS_SCRIPT_SECRET");
  return fromProps ? String(fromProps).trim() : DEFAULT_SECRET;
}

function constantTimeEquals_(a, b) {
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function parseIsoDateLocal_(isoDate) {
  var parts = String(isoDate || "").split("-");
  if (parts.length !== 3) return new Date();
  var y = Number(parts[0]);
  var m = Number(parts[1]) - 1;
  var d = Number(parts[2]);
  return new Date(y, m, d, 12, 0, 0);
}

function formatDateCell_(cellValue) {
  if (!cellValue) return todayIso_();
  if (Object.prototype.toString.call(cellValue) === "[object Date]" && !isNaN(cellValue.getTime())) {
    return Utilities.formatDate(cellValue, TIMEZONE, "yyyy-MM-dd");
  }
  var s = String(cellValue).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.substring(0, 10);
  return todayIso_();
}

function todayIso_() {
  return Utilities.formatDate(new Date(), TIMEZONE, "yyyy-MM-dd");
}

function nowIso_() {
  return Utilities.formatDate(new Date(), "UTC", "yyyy-MM-dd'T'HH:mm:ss'Z'");
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
