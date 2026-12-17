import { icon } from "./icons.js";
import { esc } from "./utils.js";

// ---------- Toasty ----------
export function toast(text, kind = "ok") {
  const container = document.getElementById("toast-container");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon(kind === "err" ? "alert" : "check")}<span>${esc(text)}</span>`;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add("leaving");
    el.addEventListener("animationend", () => el.remove(), { once: true });
  }, 3000);
}

export const saved = (text = "Zapisano") => toast(text, "ok");
export const failed = (text = "Błąd zapisu") => toast(text, "err");

// ---------- Okna dialogowe (zamiast natywnych confirm/prompt) ----------
function openDialog({ html, wide = false, onReady }) {
  return new Promise((resolve) => {
    const dlg = document.createElement("dialog");
    dlg.className = `modal${wide ? " wide" : ""}`;
    dlg.innerHTML = html;
    document.body.appendChild(dlg);
    let result = null;
    const close = (value) => { result = value; dlg.close(); };
    dlg.addEventListener("close", () => { dlg.remove(); resolve(result); });
    dlg.addEventListener("click", (ev) => {
      if (ev.target === dlg) close(null); // klik w tło
      const btn = ev.target.closest("[data-dialog]");
      if (btn?.dataset.dialog === "cancel") close(null);
    });
    dlg.showModal();
    onReady?.(dlg, close);
  });
}

export function confirmDialog({ title, message, confirmText = "Potwierdź", danger = false }) {
  return openDialog({
    html: `
      <div class="modal-body"><h2>${esc(title)}</h2><p>${esc(message)}</p></div>
      <div class="modal-foot">
        <button type="button" class="btn secondary" data-dialog="cancel">Anuluj</button>
        <button type="button" class="btn ${danger ? "danger" : ""}" data-dialog="ok">${esc(confirmText)}</button>
      </div>`,
    onReady: (dlg, close) => {
      const ok = dlg.querySelector('[data-dialog="ok"]');
      ok.addEventListener("click", () => close(true));
      ok.focus();
    },
  }).then(Boolean);
}

export function promptDialog({ title, label, placeholder = "", confirmText = "Dodaj" }) {
  return openDialog({
    html: `
      <form method="dialog">
        <div class="modal-body">
          <h2>${esc(title)}</h2>
          <div class="field" style="margin-top:14px"><label for="prompt-input">${esc(label)}</label>
            <input type="text" id="prompt-input" placeholder="${esc(placeholder)}" autocomplete="off" required />
          </div>
        </div>
        <div class="modal-foot">
          <button type="button" class="btn secondary" data-dialog="cancel">Anuluj</button>
          <button type="submit" class="btn">${esc(confirmText)}</button>
        </div>
      </form>`,
    onReady: (dlg, close) => {
      const input = dlg.querySelector("input");
      dlg.querySelector("form").addEventListener("submit", (ev) => {
        ev.preventDefault();
        close(input.value.trim() || null);
      });
      input.focus();
    },
  });
}

// Formularz w oknie: `body` to HTML pól, `onSubmit(form)` zwraca true gdy zapis się udał.
export function formDialog({ title, body, submitText = "Zapisz", wide = false, onMount, onSubmit }) {
  return openDialog({
    wide,
    html: `
      <form method="dialog" novalidate>
        <div class="modal-body"><h2>${esc(title)}</h2><div style="margin-top:16px">${body}</div></div>
        <div class="modal-foot">
          <button type="button" class="btn secondary" data-dialog="cancel">Anuluj</button>
          <button type="submit" class="btn">${esc(submitText)}</button>
        </div>
      </form>`,
    onReady: (dlg, close) => {
      const form = dlg.querySelector("form");
      onMount?.(form);
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        if (!form.checkValidity()) { form.reportValidity(); return; }
        if (await onSubmit(form)) close(true);
      });
      form.querySelector("input, select")?.focus();
    },
  });
}

// ---------- Wybór roku (strzałki + lista) ----------
export function yearNavHtml(years, current) {
  const idx = years.indexOf(current);
  return `
    <div class="year-nav" data-year-nav>
      <button type="button" data-year-step="-1" title="Poprzedni rok" ${idx <= 0 ? "disabled" : ""}>${icon("chevronLeft")}</button>
      <select aria-label="Rok">${years.map((y) => `<option value="${y}" ${y === current ? "selected" : ""}>${y}</option>`).join("")}</select>
      <button type="button" data-year-step="1" title="Kolejny rok" ${idx >= years.length - 1 ? "disabled" : ""}>${icon("chevronRight")}</button>
    </div>`;
}

export function bindYearNav(root, years, current, onSelect) {
  const nav = root.querySelector("[data-year-nav]");
  if (!nav) return;
  nav.querySelector("select").addEventListener("change", (e) => onSelect(parseInt(e.target.value, 10)));
  nav.querySelectorAll("[data-year-step]").forEach((btn) => btn.addEventListener("click", () => {
    const next = years[years.indexOf(current) + Number(btn.dataset.yearStep)];
    if (next !== undefined) onSelect(next);
  }));
}

// ---------- Elementy wspólne ----------
export function pageHead(title, sub, right = "") {
  return `
    <div class="page-head">
      <div><h1>${esc(title)}</h1>${sub ? `<p class="sub">${sub}</p>` : ""}</div>
      ${right}
    </div>`;
}

export function kpi({ label, value, sub = "", iconName = "coins", tone = "", hero = false, valueClass = "" }) {
  return `
    <div class="kpi ${hero ? "hero" : ""}">
      <div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon ${tone}">${icon(iconName)}</span></div>
      <div class="kpi-value ${valueClass}">${value}</div>
      ${sub ? `<div class="kpi-sub">${sub}</div>` : ""}
    </div>`;
}

export const expandButton = () =>
  `<button type="button" class="btn ghost icon-only" data-action="expand-card" title="Powiększ">${icon("maximize")}</button>`;

export const skeleton = (n = 3) => Array.from({ length: n }, () => '<div class="skeleton"></div>').join("");

// Powiększanie karty (wykres/tabela) na cały ekran - Esc albo klik w tło zamyka.
let expanded = null;
function collapseCard() {
  if (!expanded) return;
  expanded.card.classList.remove("expanded");
  expanded.btn.innerHTML = icon("maximize");
  expanded.btn.title = "Powiększ";
  expanded.backdrop.remove();
  expanded = null;
}
export function initExpandableCards() {
  document.addEventListener("click", (ev) => {
    const btn = ev.target.closest('[data-action="expand-card"]');
    if (!btn) return;
    const card = btn.closest(".card");
    if (expanded?.card === card) { collapseCard(); return; }
    collapseCard();
    const backdrop = document.createElement("div");
    backdrop.className = "backdrop";
    backdrop.addEventListener("click", collapseCard);
    document.body.appendChild(backdrop);
    card.classList.add("expanded");
    btn.innerHTML = icon("minimize");
    btn.title = "Zmniejsz";
    expanded = { card, btn, backdrop };
  });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") collapseCard(); });
  window.addEventListener("hashchange", collapseCard);
}

// ---------- Motyw ----------
const THEME_KEY = "income2-theme";

export function initTheme(onChange) {
  const buttons = document.querySelectorAll("[data-theme-choice]");
  const apply = (choice) => {
    if (choice === "light" || choice === "dark") document.documentElement.dataset.theme = choice;
    else delete document.documentElement.dataset.theme;
    buttons.forEach((b) => b.classList.toggle("active", b.dataset.themeChoice === choice));
  };
  let current = "auto";
  try { current = localStorage.getItem(THEME_KEY) || "auto"; } catch { /* brak storage */ }
  apply(current);
  buttons.forEach((b) => b.addEventListener("click", () => {
    const choice = b.dataset.themeChoice;
    try { localStorage.setItem(THEME_KEY, choice); } catch { /* brak storage */ }
    apply(choice);
    onChange?.();
  }));
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => onChange?.());
}

export const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// ---------- Telefon: tabela miesięczna jako jeden miesiąc ----------
// Na wąskim ekranie (CSS @media max-width: 640px) tabela z klasą `m-grid`
// pokazuje tylko wybrany miesiąc, a komórki układają się w listę
// „etykieta: pole”. Na komputerze klasa i atrybuty nic nie zmieniają.
const MONTH_NAMES = ["Styczeń", "Luty", "Marzec", "Kwiecień", "Maj", "Czerwiec", "Lipiec", "Sierpień", "Wrzesień", "Październik", "Listopad", "Grudzień"];
let mobileMonth = new Date().getMonth() + 1;

const cellText = (el) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
function expandRow(row) {
  const out = [];
  for (const c of row?.cells ?? []) for (let i = 0; i < c.colSpan; i++) out.push(c);
  return out;
}

function applyMobileMonth() {
  document.querySelectorAll("table.m-grid tbody tr").forEach((tr) => {
    tr.classList.toggle("m-sel", Number(tr.dataset.m) === mobileMonth);
  });
  document.querySelectorAll(".m-month-label").forEach((s) => { s.textContent = MONTH_NAMES[mobileMonth - 1]; });
  // Tylko na telefonie: widoki mogą zsynchronizować swoje wybory miesiąca.
  if (matchMedia("(max-width: 640px)").matches) {
    document.dispatchEvent(new CustomEvent("mobile-month", { detail: mobileMonth }));
  }
}

export function mobileGrid(table) {
  if (!table) return;
  table.classList.add("m-grid");
  const head = [...table.tHead.rows];
  const fields = expandRow(head[head.length - 1]);
  const groups = head.length > 1 ? expandRow(head[0]) : [];
  [...table.tBodies[0].rows].forEach((tr, i) => {
    tr.dataset.m = tr.dataset.month ?? i + 1;
    [...tr.cells].forEach((td, ci) => {
      const label = cellText(fields[ci]);
      if (label) td.dataset.label = label;
      const group = cellText(groups[ci]);
      if (group && td.classList.contains("group-start")) td.dataset.group = group;
    });
  });
  const scroll = table.closest(".table-scroll") ?? table;
  scroll.insertAdjacentHTML("beforebegin", `<div class="m-month">
    <button type="button" class="btn secondary" data-m-step="-1" aria-label="Poprzedni miesiąc">‹</button>
    <span class="m-month-label"></span>
    <button type="button" class="btn secondary" data-m-step="1" aria-label="Kolejny miesiąc">›</button>
  </div>`);
  applyMobileMonth();
}

document.addEventListener("click", (ev) => {
  const btn = ev.target.closest("[data-m-step]");
  if (!btn) return;
  mobileMonth = ((mobileMonth - 1 + Number(btn.dataset.mStep) + 12) % 12) + 1;
  applyMobileMonth();
});
