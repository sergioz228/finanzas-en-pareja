/**
 * Renderizado seguro (XSS-safe con escapeHtml) de listas, balance y resumen.
 */

import {
  escapeHtml,
  getCategoryIcon,
  formatCOP,
  formatMonthLabel,
  formatShortDate
} from "./format.js";

function personClass(name, p1) {
  return name === p1 ? "is-p1" : "is-p2";
}

export function renderBalanceCard(summary, config) {
  const p1 = config.persona1;
  const p2 = config.persona2;
  const headlineEl = document.getElementById("balance-headline");
  const amountEl = document.getElementById("balance-amount");
  const badgeEl = document.getElementById("balance-month-badge");
  const monthTotalEl = document.getElementById("home-month-total");
  const p1LabelEl = document.getElementById("home-p1-label");
  const p2LabelEl = document.getElementById("home-p2-label");
  const p1PaidEl = document.getElementById("home-p1-paid");
  const p2PaidEl = document.getElementById("home-p2-paid");

  p1LabelEl.textContent = `Pagó ${p1}`;
  p2LabelEl.textContent = `Pagó ${p2}`;

  if (!summary) {
    headlineEl.textContent = "Sin datos todavía";
    amountEl.textContent = formatCOP(0);
    return;
  }

  badgeEl.textContent = formatMonthLabel(summary.mes_actual_key);

  if (summary.monto_deuda === 0 || !summary.deudor) {
    headlineEl.textContent = "Están a paz y salvo 🎉";
    amountEl.textContent = formatCOP(0);
  } else {
    headlineEl.textContent = `${summary.deudor} le debe a ${summary.acreedor}`;
    amountEl.textContent = formatCOP(summary.monto_deuda);
  }

  const m = summary.mes_actual || {};
  monthTotalEl.textContent = formatCOP(m.total_gastos || 0);
  p1PaidEl.textContent = formatCOP(m.pagado_p1 || 0);
  p2PaidEl.textContent = formatCOP(m.pagado_p2 || 0);
}

export function renderMovementItemHtml(m, config) {
  const p1 = config.persona1;
  const isAbono = m.tipo === "Abono";
  const icon = getCategoryIcon(m.categoria, m.tipo);
  const pClass = personClass(m.pagado_por, p1);
  const other = m.pagado_por === p1 ? config.persona2 : p1;

  let subImpact = "";
  if (isAbono) {
    subImpact = `→ ${other}`;
  } else if (m.division === "50/50") {
    subImpact = `50/50`;
  } else {
    subImpact = m.division;
  }

  const title = escapeHtml(m.descripcion || (isAbono ? "Cruce de cuentas" : "Gasto"));
  const dateText = escapeHtml(formatShortDate(m.fecha));
  const payerText = escapeHtml(m.pagado_por);
  const catText = escapeHtml(isAbono ? "Abono / Cruce" : m.categoria);
  const divText = escapeHtml(subImpact);
  const amountText = escapeHtml(formatCOP(m.monto));
  const impactNote = isAbono
    ? "Cruce"
    : m.impacto_saldo === 0
      ? "Sin deuda"
      : `${m.pagado_por === p1 ? "+" : "-"}${formatCOP(Math.abs(m.impacto_saldo))}`;

  return `
    <button type="button" class="movement-item" data-mov-id="${escapeHtml(m.id)}">
      <div class="mov-icon ${isAbono ? "is-abono" : ""}" aria-hidden="true">${icon}</div>
      <div class="mov-body">
        <div class="mov-title">${title}</div>
        <div class="mov-meta">
          <span>${dateText}</span>
          <span>·</span>
          <span class="tag ${pClass}">Pagó ${payerText}</span>
          <span class="tag ${isAbono ? "is-abono" : "is-div"}">${divText}</span>
          ${isAbono ? "" : `<span>${catText}</span>`}
        </div>
      </div>
      <div class="mov-right">
        <div class="mov-amount ${isAbono ? "is-abono" : ""}">${amountText}</div>
        <div class="mov-impact">${escapeHtml(impactNote)}</div>
      </div>
    </button>
  `;
}

export function renderMovementsList(container, movements, config, emptyMessage) {
  if (!movements || movements.length === 0) {
    container.innerHTML = `<div class="empty-state">${escapeHtml(emptyMessage)}</div>`;
    return;
  }
  container.innerHTML = movements.map((m) => renderMovementItemHtml(m, config)).join("");
}

export function renderSummaryTab(summary, selectedMonth, config) {
  const p1 = config.persona1;
  const p2 = config.persona2;

  document.getElementById("sum-p1-title").textContent = p1;
  document.getElementById("sum-p2-title").textContent = p2;

  const bucket = (summary?.por_mes && summary.por_mes[selectedMonth]) || {
    total_gastos: 0,
    total_abonos: 0,
    pagado_p1: 0,
    pagado_p2: 0,
    corresponde_p1: 0,
    corresponde_p2: 0,
    categorias: {}
  };

  document.getElementById("sum-total-gastos").textContent = formatCOP(bucket.total_gastos || 0);
  document.getElementById("sum-abonos-info").textContent =
    `Abonos / cruces del mes: ${formatCOP(bucket.total_abonos || 0)}`;

  document.getElementById("sum-p1-paid").textContent = formatCOP(bucket.pagado_p1 || 0);
  document.getElementById("sum-p1-share").textContent =
    `Le corresponde: ${formatCOP(bucket.corresponde_p1 || 0)}`;

  document.getElementById("sum-p2-paid").textContent = formatCOP(bucket.pagado_p2 || 0);
  document.getElementById("sum-p2-share").textContent =
    `Le corresponde: ${formatCOP(bucket.corresponde_p2 || 0)}`;

  const barsContainer = document.getElementById("category-bars");
  const entries = Object.entries(bucket.categorias || {}).sort((a, b) => b[1] - a[1]);

  if (entries.length === 0 || (bucket.total_gastos || 0) <= 0) {
    barsContainer.innerHTML = `<div class="empty-state">No hay gastos registrados en este mes.</div>`;
    return;
  }

  const total = bucket.total_gastos || 1;
  barsContainer.innerHTML = entries
    .map(([cat, amount]) => {
      const pct = Math.min(100, Math.round((amount / total) * 1000) / 10);
      const icon = getCategoryIcon(cat, "Gasto");
      return `
        <div class="cat-bar-item">
          <div class="cat-bar-top">
            <span>${icon} <strong>${escapeHtml(cat)}</strong></span>
            <span>${escapeHtml(formatCOP(amount))} <span style="color:var(--text-muted)">(${pct}%)</span></span>
          </div>
          <div class="cat-bar-track">
            <div class="cat-bar-fill" style="width:${pct}%"></div>
          </div>
        </div>
      `;
    })
    .join("");
}

export function populateSelectOptions(selectEl, items, includeAllLabel = null) {
  const prev = selectEl.value;
  let html = "";
  if (includeAllLabel) {
    html += `<option value="all">${escapeHtml(includeAllLabel)}</option>`;
  }
  html += items.map((item) => {
    const val = typeof item === "object" ? item.value : item;
    const label = typeof item === "object" ? item.label : item;
    return `<option value="${escapeHtml(val)}">${escapeHtml(label)}</option>`;
  }).join("");
  selectEl.innerHTML = html;
  if (prev && Array.from(selectEl.options).some((o) => o.value === prev)) {
    selectEl.value = prev;
  }
}
