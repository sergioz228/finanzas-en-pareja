/**
 * Lógica principal de la PWA — Finanzas en Pareja (Checho y Nati).
 */

import { api, getStoredToken, setStoredToken } from "./api.js";
import {
  escapeHtml,
  formatCOP,
  formatDigitsWithDots,
  parseDigitsToInt,
  formatMonthLabel,
  todayIsoLocal,
  formatTimer
} from "./format.js";
import {
  renderBalanceCard,
  renderMovementsList,
  renderSummaryTab,
  populateSelectOptions
} from "./ui.js";

const ACTIVE_USER_KEY = "finanzas_active_user_v1";
const SHARE_CACHE_NAME = "finanzas-share-v1";

const DEFAULT_CONFIG = {
  persona1: "Checho",
  persona2: "Nati",
  sheetUrl: null,
  categorias: [
    "Mercado", "Restaurantes", "Hogar", "Servicios", "Transporte",
    "Salud", "Entretenimiento", "Viajes", "Compras", "Mascotas", "Otros"
  ],
  mediosPago: [
    "Transferencia Bancolombia", "Tarjeta de crédito", "Tarjeta débito",
    "Nequi", "Daviplata", "Efectivo", "PSE", "Otro"
  ]
};

const state = {
  config: { ...DEFAULT_CONFIG },
  activeUser: localStorage.getItem(ACTIVE_USER_KEY) || "Checho",
  movements: [],
  summary: null,
  activeTab: "home",
  modalTipo: "Gasto",
  modalPayer: "Checho",
  modalDivisionMode: "50/50", // "50/50" | "100_p2" | "100_p1" | "custom"
  isAnalyzing: false,
  recorder: null,
  recStream: null,
  recChunks: [],
  recTimerId: null,
  recSeconds: 0,
  recCanceled: false,
  toastTimerId: null
};

const el = (id) => document.getElementById(id);

/* =========================================================================
 * TOASTS & HELPERS
 * ========================================================================= */

function showToast(message, type = "info") {
  const toast = el("toast");
  toast.textContent = message;
  toast.className = `toast ${type === "error" ? "is-error" : type === "success" ? "is-success" : ""}`;
  clearTimeout(state.toastTimerId);
  state.toastTimerId = setTimeout(() => {
    toast.classList.add("hidden");
  }, 3200);
}

function setAnalyzing(active, label = "Leyendo comprobante con IA…") {
  state.isAnalyzing = active;
  el("analyzing-banner").classList.toggle("hidden", !active);
  el("analyzing-label").textContent = label;
  el("upload-image-btn").disabled = active;
  el("record-voice-btn").disabled = active;
  el("analyze-text-btn").disabled = active;
}

function applyConfigLabels() {
  const { persona1: p1, persona2: p2, sheetUrl, categorias, mediosPago } = state.config;

  if (state.activeUser !== p1 && state.activeUser !== p2) {
    state.activeUser = p1;
    localStorage.setItem(ACTIVE_USER_KEY, state.activeUser);
  }

  el("auth-subtitle").textContent = `${p1} & ${p2}`;
  el("pick-p1").textContent = p1;
  el("pick-p2").textContent = p2;
  el("mov-payer-p1").textContent = p1;
  el("mov-payer-p2").textContent = p2;
  el("div-100-p2").textContent = `100% ${p2}`;
  el("div-100-p1").textContent = `100% ${p1}`;
  el("custom-pct-label").textContent = `% ${p1}`;

  syncActiveUserUi();

  populateSelectOptions(el("mov-categoria"), categorias);
  populateSelectOptions(el("mov-medio-pago"), mediosPago);
  populateSelectOptions(el("filter-category"), categorias, "Todas las categorías");
  populateSelectOptions(
    el("filter-person"),
    [
      { value: p1, label: `Pagó ${p1}` },
      { value: p2, label: `Pagó ${p2}` }
    ],
    "Ambos"
  );

  const sheetLink = el("open-sheet-link");
  if (sheetUrl) {
    sheetLink.href = sheetUrl;
    sheetLink.classList.remove("hidden");
  } else {
    sheetLink.classList.add("hidden");
  }
}

function syncActiveUserUi() {
  const { persona1: p1, persona2: p2 } = state.config;
  const isP1 = state.activeUser === p1;

  const pill = el("switch-user-btn");
  pill.classList.toggle("is-p1", isP1);
  pill.classList.toggle("is-p2", !isP1);
  el("active-user-label").textContent = isP1 ? p1 : p2;

  el("pick-p1").classList.toggle("is-active", isP1);
  el("pick-p2").classList.toggle("is-active", !isP1);
}

function toggleActiveUser() {
  const { persona1: p1, persona2: p2 } = state.config;
  state.activeUser = state.activeUser === p1 ? p2 : p1;
  localStorage.setItem(ACTIVE_USER_KEY, state.activeUser);
  syncActiveUserUi();
  showToast(`Ahora registras como ${state.activeUser}`, "success");
}

/* =========================================================================
 * NAVEGACIÓN & RENDERIZADO
 * ========================================================================= */

function switchTab(tab) {
  state.activeTab = tab;
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tab === tab);
  });
  el("tab-home").classList.toggle("hidden", tab !== "home");
  el("tab-history").classList.toggle("hidden", tab !== "history");
  el("tab-summary").classList.toggle("hidden", tab !== "summary");

  if (tab === "history") renderHistory();
  if (tab === "summary") renderSummary();
}

function updateMonthDropdowns() {
  const months = state.summary?.meses?.length
    ? state.summary.meses
    : [todayIsoLocal().slice(0, 7)];
  const items = months.map((m) => ({ value: m, label: formatMonthLabel(m) }));

  populateSelectOptions(el("filter-month"), items, "Todos los meses");
  const sumSelect = el("summary-month-select");
  const prev = sumSelect.value;
  populateSelectOptions(sumSelect, items);
  if (!prev || !months.includes(prev)) {
    sumSelect.value = state.summary?.mes_actual_key || months[0];
  }
}

function renderAll() {
  updateMonthDropdowns();
  renderBalanceCard(state.summary, state.config);
  renderMovementsList(
    el("recent-list"),
    state.movements.slice(0, 5),
    state.config,
    "Aún no hay movimientos. Sube un pantallazo, dicta un audio o escribe un gasto arriba."
  );
  renderHistory();
  renderSummary();
}

function renderHistory() {
  const q = el("filter-search").value.trim().toLowerCase();
  const month = el("filter-month").value;
  const person = el("filter-person").value;
  const tipo = el("filter-type").value;
  const category = el("filter-category").value;

  const filtered = state.movements.filter((m) => {
    if (month !== "all" && (m.mes || String(m.fecha).slice(0, 7)) !== month) return false;
    if (person !== "all" && m.pagado_por !== person) return false;
    if (tipo !== "all" && m.tipo !== tipo) return false;
    if (category !== "all" && m.categoria !== category) return false;
    if (q) {
      const hay = `${m.descripcion} ${m.categoria} ${m.medio_pago} ${m.notas} ${m.pagado_por}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const gastosSum = filtered
    .filter((m) => m.tipo === "Gasto")
    .reduce((acc, m) => acc + (Number(m.monto) || 0), 0);

  el("history-count").textContent = `${filtered.length} ${filtered.length === 1 ? "movimiento" : "movimientos"}`;
  el("history-total").textContent = `Gastos: ${formatCOP(gastosSum)}`;

  renderMovementsList(
    el("history-list"),
    filtered,
    state.config,
    "No encontramos movimientos con esos filtros."
  );
}

function renderSummary() {
  const selected = el("summary-month-select").value || state.summary?.mes_actual_key || todayIsoLocal().slice(0, 7);
  renderSummaryTab(state.summary, selected, state.config);
}

/* =========================================================================
 * CARGA DE DATOS & AUTENTICACIÓN
 * ========================================================================= */

function showAuthScreen(warningText = "") {
  el("main-shell").classList.add("hidden");
  el("auth-screen").classList.remove("hidden");
  const warn = el("auth-config-warning");
  if (warningText) {
    warn.textContent = warningText;
    warn.classList.remove("hidden");
  } else {
    warn.classList.add("hidden");
  }
}

function showMainApp() {
  el("auth-screen").classList.add("hidden");
  el("main-shell").classList.remove("hidden");
}

async function loadMovements({ silent = false } = {}) {
  const btn = el("refresh-btn");
  btn.classList.add("is-spinning");
  try {
    const data = await api.listMovements();
    if (data.config) {
      state.config = { ...DEFAULT_CONFIG, ...data.config };
      applyConfigLabels();
    }
    state.movements = Array.isArray(data.movements) ? data.movements : [];
    state.summary = data.summary || null;
    renderAll();
    if (!silent) showToast("Datos actualizados", "success");
  } catch (err) {
    if (err.status === 401) {
      setStoredToken("");
      showAuthScreen("Tu sesión venció. Ingresa el PIN nuevamente.");
      return;
    }
    showToast(err.message || "Error al cargar Google Sheets", "error");
    el("recent-list").innerHTML = `<div class="empty-state">${escapeHtml(err.message || "No se pudo conectar con Google Sheets.")}</div>`;
  } finally {
    btn.classList.remove("is-spinning");
  }
}

async function handleLoginSubmit(event) {
  event.preventDefault();
  const pin = el("pin-input").value.trim();
  const errEl = el("login-error");
  const btn = el("login-btn");
  errEl.classList.add("hidden");
  btn.disabled = true;
  btn.textContent = "Verificando…";

  try {
    const data = await api.login(pin);
    setStoredToken(data.token);
    if (data.config) {
      state.config = { ...DEFAULT_CONFIG, ...data.config };
    }
    applyConfigLabels();
    el("pin-input").value = "";
    showMainApp();
    await loadMovements({ silent: true });
    await consumeSharedTargetIfAny();
  } catch (err) {
    errEl.textContent = err.message || "PIN incorrecto.";
    errEl.classList.remove("hidden");
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar a nuestras finanzas";
  }
}

/* =========================================================================
 * COMPRESIÓN DE IMAGEN, VOZ & ANÁLISIS IA
 * ========================================================================= */

async function compressImageFile(file, maxDim = 1400, quality = 0.82) {
  if (!file || !file.type.startsWith("image/")) return file;
  return new Promise((resolve) => {
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      let { width, height } = img;
      if (width <= maxDim && height <= maxDim && file.size < 900 * 1024) {
        resolve(file);
        return;
      }
      if (width >= height && width > maxDim) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else if (height > maxDim) {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (blob) => resolve(blob || file),
        "image/jpeg",
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(file);
    };
    img.src = objUrl;
  });
}

async function analyzeWithAI({ imageFile = null, audioBlob = null, audioMime = "", text = "" }) {
  if (state.isAnalyzing) return;
  const label = audioBlob
    ? "Escuchando nota de voz con IA…"
    : imageFile
      ? "Leyendo comprobante con IA…"
      : "Analizando texto con IA…";
  setAnalyzing(true, label);

  try {
    const form = new FormData();
    form.append("currentUser", state.activeUser);
    if (text) form.append("text", text);

    if (imageFile) {
      const compressed = await compressImageFile(imageFile);
      form.append("image", compressed, "comprobante.jpg");
    }

    if (audioBlob) {
      const ext = audioMime.includes("mp4") ? "m4a" : audioMime.includes("ogg") ? "ogg" : "webm";
      form.append("audio", audioBlob, `voz.${ext}`);
    }

    const res = await api.analyzeFormData(form);
    if (res.draft) {
      openMovementModal(res.draft, { isEdit: false, fromAI: true });
      if (text) el("quick-text-input").value = "";
    }
  } catch (err) {
    if (err.status === 401) {
      setStoredToken("");
      showAuthScreen("Tu sesión venció. Ingresa el PIN nuevamente.");
      return;
    }
    showToast(err.message || "No se pudo analizar con IA", "error");
  } finally {
    setAnalyzing(false);
  }
}

function getSupportedAudioMime() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/aac",
    "audio/ogg;codecs=opus"
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

async function startRecording() {
  if (state.recorder) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showToast("Tu navegador no permite grabar audio aquí.", "error");
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    state.recStream = stream;
    state.recChunks = [];
    state.recCanceled = false;
    state.recSeconds = 0;

    const mimeType = getSupportedAudioMime();
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    state.recorder = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) state.recChunks.push(ev.data);
    };

    recorder.onstop = async () => {
      clearInterval(state.recTimerId);
      el("recording-panel").classList.add("hidden");
      el("record-voice-btn").classList.remove("is-recording");

      const finalMime = recorder.mimeType || mimeType || "audio/mp4";
      const chunks = state.recChunks.slice();
      state.recChunks = [];
      state.recorder = null;

      if (state.recStream) {
        state.recStream.getTracks().forEach((t) => t.stop());
        state.recStream = null;
      }

      if (state.recCanceled || chunks.length === 0) return;
      const blob = new Blob(chunks, { type: finalMime });
      await analyzeWithAI({ audioBlob: blob, audioMime: finalMime });
    };

    recorder.start();
    el("recording-timer").textContent = "0:00";
    el("recording-panel").classList.remove("hidden");
    el("record-voice-btn").classList.add("is-recording");
    state.recTimerId = setInterval(() => {
      state.recSeconds += 1;
      el("recording-timer").textContent = formatTimer(state.recSeconds);
      if (state.recSeconds >= 60) {
        stopRecording(false);
      }
    }, 1000);
  } catch {
    showToast("Necesitas permitir el acceso al micrófono para dictar gastos.", "error");
  }
}

function stopRecording(cancel = false) {
  state.recCanceled = cancel;
  if (state.recorder && state.recorder.state !== "inactive") {
    state.recorder.stop();
  }
}

/* =========================================================================
 * ANDROID WEB SHARE TARGET
 * ========================================================================= */

async function consumeSharedTargetIfAny() {
  const params = new URLSearchParams(window.location.search);
  const hasShared = params.get("shared") === "1";
  const isFallback = params.get("share_fallback") === "1";

  if (!hasShared && !isFallback) return;

  // Limpiar query param para no repetir el análisis al recargar
  window.history.replaceState({}, "", window.location.pathname);

  if (isFallback) {
    showToast("Abre la app una vez más y vuelve a compartir el pantallazo.", "info");
    return;
  }

  if (!("caches" in window)) return;
  try {
    const cache = await caches.open(SHARE_CACHE_NAME);
    const fileRes = await cache.match("/__shared_file__");
    const metaRes = await cache.match("/__shared_meta__");

    let imageFile = null;
    let sharedText = "";

    if (fileRes) {
      const blob = await fileRes.blob();
      const mime = blob.type || "image/jpeg";
      imageFile = new File([blob], "compartido.jpg", { type: mime });
      await cache.delete("/__shared_file__");
    }

    if (metaRes) {
      const meta = await metaRes.json().catch(() => ({}));
      sharedText = String(meta.text || "").trim();
      await cache.delete("/__shared_meta__");
    }

    if (imageFile || sharedText) {
      await analyzeWithAI({ imageFile, text: sharedText });
    }
  } catch {
    showToast("No se pudo leer el archivo compartido.", "error");
  }
}

/* =========================================================================
 * MODAL DE VISTA PREVIA / EDICIÓN / CRUCE DE CUENTAS
 * ========================================================================= */

function updateModalTipoUi() {
  const isAbono = state.modalTipo === "Abono";
  document.querySelectorAll(".seg-btn").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.tipo === state.modalTipo);
  });
  el("division-block").classList.toggle("hidden", isAbono);
  el("category-field-group").classList.toggle("hidden", isAbono);
  el("mov-pagado-label").textContent = isAbono ? "¿Quién hizo el abono / transferencia?" : "¿Quién pagó?";
  updateSplitPreview();
}

function updateModalPayerUi() {
  const isP1 = state.modalPayer === state.config.persona1;
  el("mov-payer-p1").classList.toggle("is-active", isP1);
  el("mov-payer-p2").classList.toggle("is-active", !isP1);
  updateSplitPreview();
}

function updateDivisionUi() {
  document.querySelectorAll(".div-chip").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.div === state.modalDivisionMode);
  });
  el("custom-pct-row").classList.toggle("hidden", state.modalDivisionMode !== "custom");
  updateSplitPreview();
}

function getSelectedPercentages() {
  if (state.modalTipo === "Abono") return { pctP1: 0, pctP2: 0, division: "Cruce de cuentas" };
  const p1 = state.config.persona1;
  const p2 = state.config.persona2;
  if (state.modalDivisionMode === "50/50") return { pctP1: 50, pctP2: 50, division: "50/50" };
  if (state.modalDivisionMode === "100_p2") return { pctP1: 0, pctP2: 100, division: `100% ${p2}` };
  if (state.modalDivisionMode === "100_p1") return { pctP1: 100, pctP2: 0, division: `100% ${p1}` };
  let pctP1 = Number(el("mov-pct-p1").value);
  if (!Number.isFinite(pctP1)) pctP1 = 50;
  pctP1 = Math.max(0, Math.min(100, Math.round(pctP1)));
  const pctP2 = 100 - pctP1;
  const division = pctP1 === 50 ? "50/50" : pctP1 === 0 ? `100% ${p2}` : pctP1 === 100 ? `100% ${p1}` : "Personalizado";
  return { pctP1, pctP2, division };
}

function updateSplitPreview() {
  const { persona1: p1, persona2: p2 } = state.config;
  const monto = parseDigitsToInt(el("mov-monto").value);
  const { pctP1, pctP2 } = getSelectedPercentages();
  el("custom-pct-p2-preview").textContent = `${p2}: ${pctP2}%`;

  if (state.modalTipo === "Abono") return;
  const share1 = Math.round((monto * pctP1) / 100);
  const share2 = monto - share1;
  el("split-preview").textContent = `${p1}: ${formatCOP(share1)} (${pctP1}%) · ${p2}: ${formatCOP(share2)} (${pctP2}%)`;
}

function openMovementModal(data = {}, { isEdit = false, fromAI = false } = {}) {
  const { persona1: p1, persona2: p2 } = state.config;
  el("mov-id").value = isEdit && data.id ? data.id : "";
  el("modal-title").textContent = isEdit
    ? "Editar movimiento"
    : data.tipo === "Abono"
      ? "Registrar cruce / abono"
      : "Nuevo gasto";

  el("modal-ai-badge").classList.toggle("hidden", !fromAI);
  const aiNote = el("modal-ai-note");
  if (fromAI && data.observacion_ia) {
    aiNote.textContent = `💡 ${data.observacion_ia}`;
    aiNote.classList.remove("hidden");
  } else {
    aiNote.classList.add("hidden");
  }

  state.modalTipo = data.tipo === "Abono" ? "Abono" : "Gasto";
  state.modalPayer = data.pagado_por === p2 ? p2 : data.pagado_por === p1 ? p1 : state.activeUser;

  const pct1 = data.pct_p1 !== undefined ? Number(data.pct_p1) : 50;
  if (data.division === `100% ${p2}` || pct1 === 0) state.modalDivisionMode = "100_p2";
  else if (data.division === `100% ${p1}` || pct1 === 100) state.modalDivisionMode = "100_p1";
  else if (data.division === "50/50" || pct1 === 50) state.modalDivisionMode = "50/50";
  else state.modalDivisionMode = "custom";

  el("mov-pct-p1").value = String(Number.isFinite(pct1) ? Math.round(pct1) : 50);
  el("mov-monto").value = data.monto ? formatDigitsWithDots(data.monto) : "";
  el("mov-descripcion").value = data.descripcion || "";
  el("mov-fecha").value = /^\d{4}-\d{2}-\d{2}$/.test(data.fecha || "") ? data.fecha : todayIsoLocal();
  el("mov-notas").value = data.notas || "";

  if (data.categoria && state.config.categorias.includes(data.categoria)) {
    el("mov-categoria").value = data.categoria;
  } else {
    el("mov-categoria").value = "Otros";
  }

  if (data.medio_pago && state.config.mediosPago.includes(data.medio_pago)) {
    el("mov-medio-pago").value = data.medio_pago;
  } else {
    el("mov-medio-pago").value = "Transferencia Bancolombia";
  }

  el("mov-delete-btn").classList.toggle("hidden", !isEdit);
  el("mov-save-btn").textContent = isEdit ? "Guardar cambios" : "Guardar en Sheets";

  updateModalTipoUi();
  updateModalPayerUi();
  updateDivisionUi();

  el("modal-backdrop").classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeMovementModal() {
  el("modal-backdrop").classList.add("hidden");
  document.body.style.overflow = "";
}

function openSettleModal() {
  const s = state.summary;
  const payer = s?.deudor || state.activeUser;
  const amount = s?.monto_deuda || 0;
  openMovementModal(
    {
      tipo: "Abono",
      pagado_por: payer,
      monto: amount > 0 ? amount : "",
      descripcion: s?.deudor
        ? `Cruce de cuentas (${s.deudor} → ${s.acreedor})`
        : "Cruce de cuentas",
      medio_pago: "Transferencia Bancolombia",
      fecha: todayIsoLocal()
    },
    { isEdit: false, fromAI: false }
  );
}

async function handleSaveMovement(event) {
  event.preventDefault();
  const id = el("mov-id").value.trim();
  const monto = parseDigitsToInt(el("mov-monto").value);
  if (monto <= 0) {
    showToast("Ingresa un monto válido mayor a $0.", "error");
    el("mov-monto").focus();
    return;
  }

  const { pctP1, pctP2, division } = getSelectedPercentages();
  const payload = {
    tipo: state.modalTipo,
    fecha: el("mov-fecha").value || todayIsoLocal(),
    descripcion: el("mov-descripcion").value.trim(),
    categoria: state.modalTipo === "Abono" ? "Otros" : el("mov-categoria").value,
    medio_pago: el("mov-medio-pago").value,
    pagado_por: state.modalPayer,
    monto,
    division,
    pct_p1: pctP1,
    pct_p2: pctP2,
    notas: el("mov-notas").value.trim()
  };

  const saveBtn = el("mov-save-btn");
  saveBtn.disabled = true;
  saveBtn.textContent = "Guardando…";

  try {
    if (id) {
      await api.updateMovement(id, payload);
      showToast("Movimiento actualizado ✓", "success");
    } else {
      await api.createMovement(payload);
      showToast(payload.tipo === "Abono" ? "Cruce registrado ✓" : "Gasto guardado ✓", "success");
    }
    closeMovementModal();
    await loadMovements({ silent: true });
  } catch (err) {
    showToast(err.message || "Error al guardar en Google Sheets", "error");
  } finally {
    saveBtn.disabled = false;
    saveBtn.textContent = id ? "Guardar cambios" : "Guardar en Sheets";
  }
}

async function handleDeleteMovement() {
  const id = el("mov-id").value.trim();
  if (!id) return;
  if (!confirm("¿Seguro que quieres eliminar este movimiento de Google Sheets?")) return;

  const delBtn = el("mov-delete-btn");
  delBtn.disabled = true;
  try {
    await api.deleteMovement(id);
    showToast("Movimiento eliminado", "success");
    closeMovementModal();
    await loadMovements({ silent: true });
  } catch (err) {
    showToast(err.message || "No se pudo eliminar", "error");
  } finally {
    delBtn.disabled = false;
  }
}

/* =========================================================================
 * EVENTOS & ARRANQUE
 * ========================================================================= */

function bindEvents() {
  // Login & selección de perfil
  el("pick-p1").addEventListener("click", () => {
    state.activeUser = state.config.persona1;
    localStorage.setItem(ACTIVE_USER_KEY, state.activeUser);
    syncActiveUserUi();
  });
  el("pick-p2").addEventListener("click", () => {
    state.activeUser = state.config.persona2;
    localStorage.setItem(ACTIVE_USER_KEY, state.activeUser);
    syncActiveUserUi();
  });
  el("login-form").addEventListener("submit", handleLoginSubmit);

  // Topbar
  el("switch-user-btn").addEventListener("click", toggleActiveUser);
  el("summary-switch-user-btn").addEventListener("click", toggleActiveUser);
  el("refresh-btn").addEventListener("click", () => loadMovements({ silent: false }));
  el("logout-btn").addEventListener("click", () => {
    setStoredToken("");
    showAuthScreen();
  });

  // Navegación inferior
  document.querySelectorAll(".nav-item").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });
  el("see-all-btn").addEventListener("click", () => switchTab("history"));

  // Acciones de inicio
  el("settle-btn").addEventListener("click", openSettleModal);
  el("manual-add-btn").addEventListener("click", () =>
    openMovementModal({ tipo: "Gasto", pagado_por: state.activeUser, fecha: todayIsoLocal() })
  );

  // Captura imagen
  el("upload-image-btn").addEventListener("click", () => el("image-file-input").click());
  el("image-file-input").addEventListener("change", async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = "";
    if (file) {
      await analyzeWithAI({ imageFile: file, text: el("quick-text-input").value.trim() });
    }
  });

  // Pegar imagen o texto directamente en la caja rápida
  el("quick-text-input").addEventListener("paste", async (ev) => {
    const items = ev.clipboardData?.items || [];
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        ev.preventDefault();
        const file = item.getAsFile();
        if (file) {
          await analyzeWithAI({ imageFile: file, text: el("quick-text-input").value.trim() });
        }
        return;
      }
    }
  });

  // Captura texto / SMS
  el("analyze-text-btn").addEventListener("click", async () => {
    const text = el("quick-text-input").value.trim();
    if (!text) {
      showToast("Escribe un gasto o pega un SMS primero.", "error");
      el("quick-text-input").focus();
      return;
    }
    await analyzeWithAI({ text });
  });

  // Captura voz
  el("record-voice-btn").addEventListener("click", () => {
    if (state.recorder) stopRecording(false);
    else startRecording();
  });
  el("stop-rec-btn").addEventListener("click", () => stopRecording(false));
  el("cancel-rec-btn").addEventListener("click", () => stopRecording(true));

  // Clic en movimiento (delegado en ambas listas)
  ["recent-list", "history-list"].forEach((listId) => {
    el(listId).addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-mov-id]");
      if (!btn) return;
      const found = state.movements.find((m) => m.id === btn.dataset.movId);
      if (found) openMovementModal(found, { isEdit: true, fromAI: false });
    });
  });

  // Filtros historial y resumen
  ["filter-search", "filter-month", "filter-person", "filter-type", "filter-category"].forEach((id) => {
    el(id).addEventListener(id === "filter-search" ? "input" : "change", renderHistory);
  });
  el("summary-month-select").addEventListener("change", renderSummary);

  // Modal controls
  el("modal-close-btn").addEventListener("click", closeMovementModal);
  el("modal-backdrop").addEventListener("click", (ev) => {
    if (ev.target === el("modal-backdrop")) closeMovementModal();
  });
  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.modalTipo = btn.dataset.tipo;
      updateModalTipoUi();
    });
  });
  el("mov-payer-p1").addEventListener("click", () => {
    state.modalPayer = state.config.persona1;
    updateModalPayerUi();
  });
  el("mov-payer-p2").addEventListener("click", () => {
    state.modalPayer = state.config.persona2;
    updateModalPayerUi();
  });
  document.querySelectorAll(".div-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.modalDivisionMode = btn.dataset.div;
      updateDivisionUi();
    });
  });
  el("mov-monto").addEventListener("input", () => {
    el("mov-monto").value = formatDigitsWithDots(el("mov-monto").value);
    updateSplitPreview();
  });
  el("mov-pct-p1").addEventListener("input", updateSplitPreview);
  el("movement-form").addEventListener("submit", handleSaveMovement);
  el("mov-delete-btn").addEventListener("click", handleDeleteMovement);
}

async function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("/sw.js");
    } catch {
      // silencioso
    }
  }
}

async function bootstrap() {
  bindEvents();
  applyConfigLabels();
  registerServiceWorker();

  // Revisar configuración pública
  let healthWarning = "";
  try {
    const health = await api.health();
    if (health.config) {
      state.config = { ...DEFAULT_CONFIG, ...health.config };
      applyConfigLabels();
    }
    if (health.missing && health.missing.length > 0) {
      healthWarning = `Falta configurar en Cloudflare: ${health.missing.join(", ")}. Revisa la guía en README.md.`;
    }
  } catch {
    // puede estar sin conexión o en primer arranque
  }

  const token = getStoredToken();
  if (!token) {
    showAuthScreen(healthWarning);
    return;
  }

  try {
    const sess = await api.session();
    if (sess.config) {
      state.config = { ...DEFAULT_CONFIG, ...sess.config };
      applyConfigLabels();
    }
    showMainApp();
    await loadMovements({ silent: true });
    await consumeSharedTargetIfAny();
  } catch {
    setStoredToken("");
    showAuthScreen(healthWarning);
  }
}

bootstrap();
