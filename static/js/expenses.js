import { api } from "./api.js";
import { icon } from "./icons.js";
import { state } from "./state.js";
import {
  bindYearNav, confirmDialog, expandButton, failed, kpi, mobileGrid, pageHead, promptDialog, saved, skeleton, toast, yearNavHtml,
} from "./ui.js";
import { MONTHS, MONTH_NUMBERS, currentYear, esc, fmtMoney, parseCalcInput, roundCell, sum, tintClass } from "./utils.js";

const view = {
  year: currentYear(),
  byMonth: {},          // month -> [expense]
  transferNames: [],    // pozycje będące przelewami między własnymi kontami
};

const el = () => document.getElementById("view-expenses");
const isTransfer = (name) => view.transferNames.includes(name);
const monthSum = (items) => sum(items.map((it) => (isTransfer(it.name) ? 0 : it.amount || 0)));

export function resetYear() { view.year = currentYear(); }

export async function render() {
  const root = el();
  root.innerHTML = pageHead("Wydatki", "") + skeleton(2);

  const [existingYears, transferNames] = await Promise.all([
    api.get("/api/expenses/years"),
    api.get("/api/expenses/transfer-categories"),
  ]);
  view.transferNames = transferNames;
  const yearList = [...new Set([...existingYears, currentYear(), view.year, ...state.extraYears])].sort((a, b) => a - b);

  root.innerHTML = `
    ${pageHead("Wydatki", "Rachunki i rozliczenia miesiąc po miesiącu — zapis automatyczny", yearNavHtml(yearList, view.year))}
    <div class="kpis" id="expenses-kpis"></div>
    <div id="expenses-months"></div>
    <div class="card" id="expenses-summary"></div>`;

  bindYearNav(root, yearList, view.year, (y) => { view.year = y; render(); });
  await loadYear();
}

async function loadYear() {
  const items = await api.get(`/api/expenses?year=${view.year}`);
  view.byMonth = Object.fromEntries(MONTH_NUMBERS.map((m) => [m, []]));
  items.forEach((it) => view.byMonth[it.month].push(it));
  renderGrid();
  updateSummary();
}

// Kolejność kolumn wg pierwszego wystąpienia nazwy w roku, żeby kolumny nie
// "skakały" przy przeładowaniu.
function namesForYear() {
  const names = [];
  MONTH_NUMBERS.forEach((m) => view.byMonth[m].forEach((it) => { if (!names.includes(it.name)) names.push(it.name); }));
  return names;
}

// Przyszłe miesiące (w bieżącym roku) są tylko przygaszone - dalej edytowalne.
function isFutureMonth(month) {
  const now = new Date();
  return view.year * 12 + (month - 1) > now.getFullYear() * 12 + now.getMonth();
}

function renderGrid() {
  const container = document.getElementById("expenses-months");
  const names = namesForYear();

  if (names.length === 0) {
    container.innerHTML = `
      <div class="card"><div class="empty">${icon("receipt")}
        <div>Brak jeszcze żadnych wydatków w ${view.year} r.</div>
        <button type="button" class="btn" data-action="add-column">${icon("plus")} Dodaj pierwszą pozycję</button>
      </div></div>`;
    return;
  }

  const header = names.map((name, idx) => {
    const transfer = isTransfer(name);
    return `<th class="${tintClass(idx)} group-start cat-col group-title ${transfer ? "is-transfer-col" : ""}"
      title="${transfer ? "Przelew między własnymi kontami — wyłączony z sum (zarządzaj w Ustawieniach)" : ""}">${esc(name)}</th>`;
  }).join("");

  const rows = MONTH_NUMBERS.map((month) => {
    const items = view.byMonth[month];
    const cells = names.map((name, idx) => {
      const item = items.find((it) => it.name === name);
      const amount = item?.amount ?? null;
      const paid = item?.paid ?? false;
      const cls = [paid && "is-paid", isTransfer(name) && "is-excluded", item && amount && !paid && "is-unpaid"].filter(Boolean).join(" ");
      const data = `data-name="${esc(name)}" data-month="${month}" data-id="${item?.id ?? ""}"`;
      return `
        <td class="${tintClass(idx)} group-start cat-col">
          <div class="expense-cell ${cls}">
            <input type="text" inputmode="decimal" class="exp-amount" ${data} value="${roundCell(amount) || ""}" />
            <input type="checkbox" class="exp-paid" ${data} title="Zapłacone" ${paid ? "checked" : ""} />
            ${item ? `<button type="button" class="expense-cell-del" data-action="end-from-month" ${data}
              title="Zakończ „${esc(name)}” od tego miesiąca">${icon("x")}</button>` : ""}
          </div>
        </td>`;
    }).join("");
    return `<tr class="${isFutureMonth(month) ? "inactive-month" : ""}"><td class="month-col">${MONTHS[month - 1]}</td>${cells}<td></td></tr>`;
  }).join("");

  const nowMonth = view.year === currentYear() ? new Date().getMonth() + 1 : 1;

  container.innerHTML = `
    <div class="card expandable">
      <div class="card-head">
        <div><h2>Wydatki miesięczne</h2><p class="hint">Kwota + „zapłacone” w każdej komórce; czerwone = do zapłaty</p></div>
        <div class="card-actions">
          <div class="inline-form">
            <span class="muted">Uzupełnij</span>
            <select id="expense-copy-month" aria-label="Miesiąc do uzupełnienia">
              ${MONTH_NUMBERS.map((m) => `<option value="${m}" ${m === nowMonth ? "selected" : ""}>${MONTHS[m - 1]}</option>`).join("")}
            </select>
            <button type="button" class="btn sm secondary" data-action="copy-month">${icon("copy")} z poprzedniego miesiąca</button>
          </div>
          <button type="button" class="btn sm" data-action="add-column">${icon("plus")} Pozycja</button>
          ${expandButton()}
        </div>
      </div>
      <div class="table-scroll">
        <table class="grid-table expense-table">
          <thead><tr><th class="month-col">Miesiąc</th>${header}
            <th><button type="button" class="add-col-btn" data-action="add-column" title="Dodaj nową pozycję">${icon("plus")}</button></th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <details class="help"><summary>Wskazówki</summary>
        <p>Wpisanie kwoty w pustej komórce dodaje pozycję na ten miesiąc; wyczyszczenie kwoty (przy odznaczonym „zapłacone”) ją usuwa.
        „✕” (po najechaniu na komórkę) kończy pozycję od tego miesiąca — usuwa ten i kolejne miesiące roku, wcześniejsze zostają.
        Nazwy z przerywanym podkreśleniem to przelewy między własnymi kontami (wyłączone z sum) — lista w Ustawieniach.</p>
      </details>
    </div>`;
  mobileGrid(container.querySelector("table"));
}

function updateSummary() {
  const card = document.getElementById("expenses-summary");
  if (!card) return;
  const sums = MONTH_NUMBERS.map((m) => monthSum(view.byMonth[m]));
  const total = sum(sums);
  const max = Math.max(...sums, 1);
  const filled = sums.filter((v) => v > 0).length;
  const unpaid = MONTH_NUMBERS.flatMap((m) => view.byMonth[m]).filter((it) => it.amount && !it.paid && !isTransfer(it.name));

  document.getElementById("expenses-kpis").innerHTML = `
    ${kpi({ label: `Wydatki ${view.year}`, value: fmtMoney(total), iconName: "receipt", hero: true, sub: "bez przelewów między kontami" })}
    ${kpi({ label: "Średnio miesięcznie", value: fmtMoney(filled ? total / filled : 0), sub: `${filled} mies. z wydatkami`, iconName: "calendar" })}
    ${kpi({ label: "Do zapłaty", value: fmtMoney(sum(unpaid.map((it) => it.amount))), sub: `${unpaid.length} poz. niezapłaconych`, iconName: unpaid.length ? "alert" : "check", tone: unpaid.length ? "danger" : "success" })}`;

  card.innerHTML = `
    <div class="card-head"><h2>Podsumowanie miesięczne</h2></div>
    <table class="summary-table">
      <tbody>
        ${sums.map((v, i) => `<tr>
          <td class="month-col">${MONTHS[i]}</td>
          <td class="bar-cell"><div class="bar expense"><span style="width:${(v / max) * 100}%"></span></div></td>
          <td class="num ${v === 0 ? "muted" : ""}">${fmtMoney(v)}</td>
        </tr>`).join("")}
        <tr class="total-row"><td>Suma</td><td></td><td class="num">${fmtMoney(total)}</td></tr>
      </tbody>
    </table>`;
}

// ---------- Akcje ----------
async function saveCell(cell, month, name, id) {
  const amount = parseCalcInput(cell.querySelector(".exp-amount")) || 0;
  const paid = cell.querySelector(".exp-paid").checked;
  const year = view.year;
  try {
    if (!id) {
      if (amount === 0 && !paid) return; // pusta komórka - nic do zrobienia
      await api.post("/api/expenses", { year, month, name, amount, paid });
      saved();
    } else if (amount === 0 && !paid) {
      await api.del(`/api/expenses/${id}`);
      toast("Usunięto");
    } else {
      await api.put(`/api/expenses/${id}`, { amount, paid });
      saved();
    }
    await loadYear();
  } catch {
    failed();
  }
}

async function addColumn() {
  const name = await promptDialog({ title: "Nowa pozycja", label: "Nazwa", placeholder: "np. Ubezpieczenie auta" });
  if (!name) return;
  const year = view.year;
  // Nowa pozycja startuje od bieżącego miesiąca (w bieżącym roku) albo od stycznia.
  const month = year === currentYear() ? new Date().getMonth() + 1 : 1;
  try {
    await api.post("/api/expenses", { year, month, name, amount: 0, paid: false });
    toast("Dodano");
    await loadYear();
  } catch {
    failed();
  }
}

async function endFromMonth(month, name) {
  const count = MONTH_NUMBERS.filter((m) => m >= month)
    .flatMap((m) => view.byMonth[m]).filter((it) => it.name === name).length;
  if (count === 0) return;
  const ok = await confirmDialog({
    title: `Zakończyć „${name}”?`,
    message: `Od miesiąca ${MONTHS[month - 1]} ${view.year} zostanie usuniętych ${count} poz. (ten i kolejne miesiące).\nWcześniejsze miesiące zostaną bez zmian.`,
    confirmText: "Zakończ pozycję",
    danger: true,
  });
  if (!ok) return;
  try {
    const res = await api.post("/api/expenses/end-from-month", { year: view.year, month, name });
    toast(`Zakończono „${name}” od ${MONTHS[month - 1]} (usunięto ${res.deleted} poz.)`);
    await loadYear();
  } catch {
    failed("Błąd usuwania");
  }
}

async function copyMonth(month) {
  try {
    const created = await api.post("/api/expenses/copy-month", { year: view.year, month });
    if (created.length === 0) {
      toast("Brak nowych pozycji do skopiowania", "err");
      return;
    }
    toast(`Skopiowano ${created.length} poz.`);
    await loadYear();
  } catch {
    failed("Błąd kopiowania");
  }
}

export function init() {
  const root = el();

  // Telefon: „z poprzedniego miesiąca” uzupełnia miesiąc z przełącznika ‹ › (lista jest tam ukryta).
  document.addEventListener("mobile-month", (ev) => {
    const select = document.getElementById("expense-copy-month");
    if (select) select.value = String(ev.detail);
  });

  root.addEventListener("change", (ev) => {
    const t = ev.target;
    if (!t.matches(".exp-amount, .exp-paid")) return;
    const cell = t.closest(".expense-cell");
    const id = t.dataset.id ? Number(t.dataset.id) : null;
    saveCell(cell, Number(t.dataset.month), t.dataset.name, id);
  });

  root.addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-action]");
    if (!btn) return;
    const action = btn.dataset.action;
    if (action === "add-column") addColumn();
    else if (action === "end-from-month") endFromMonth(Number(btn.dataset.month), btn.dataset.name);
    else if (action === "copy-month") copyMonth(Number(document.getElementById("expense-copy-month").value));
  });
}
