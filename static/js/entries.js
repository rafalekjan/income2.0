import { api } from "./api.js";
import { icon } from "./icons.js";
import { state } from "./state.js";
import { bindYearNav, expandButton, failed, kpi, mobileGrid, pageHead, saved, skeleton, toast, yearNavHtml } from "./ui.js";
import {
  MONTHS, MONTH_NUMBERS, currentYear, effectiveRate, esc, fmtDate, rateTransition, evalCalcExpr, fmtMoney, jobOverlapsYear,
  monthActive, parseCalcInput, roundCell, sum, tintClass, workingHours,
} from "./utils.js";

// Stan zakładki - dane tylko dla aktualnie oglądanego roku.
const view = {
  year: currentYear(),
  byJob: {},      // job_id -> month -> entry
  fees: {},       // month -> fee
  vatRate: 0.23,
};

const el = () => document.getElementById("view-entries");
const jobById = (id) => state.jobs.find((j) => j.id === Number(id));
const isB2B = (job) => job?.type === "B2B";

export function resetYear() { view.year = currentYear(); }

// ---------- Render ----------
export async function render() {
  const root = el();
  root.innerHTML = pageHead("Dochody", "") + skeleton(2);

  const [jobs, existingYears] = await Promise.all([
    api.get("/api/jobs?include_ended=true"),
    api.get("/api/entries/years"),
  ]);
  state.jobs = jobs;

  const now = currentYear();
  const years = new Set([...existingYears, now, view.year, ...state.extraYears]);
  jobs.forEach((j) => {
    const startY = Number(j.start_date.slice(0, 4));
    // Praca bez daty zakończenia jest wciąż aktywna - z góry pokaż też kolejny rok.
    const endY = j.end_date ? Number(j.end_date.slice(0, 4)) : now + 1;
    for (let y = startY; y <= Math.max(endY, now); y++) years.add(y);
  });
  const yearList = [...years].sort((a, b) => a - b);

  root.innerHTML = `
    ${pageHead("Dochody", "Miesięczne wpisy z każdej pracy i wspólne opłaty B2B — zapis automatyczny", yearNavHtml(yearList, view.year))}
    <div class="kpis" id="entries-kpis"></div>
    <div id="entries-jobs"></div>
    <div id="entries-b2b-fees"></div>
    <div class="card" id="entries-summary"></div>`;

  bindYearNav(root, yearList, view.year, (y) => { view.year = y; render(); });
  await loadYear();
}

async function loadYear() {
  const year = view.year;
  const [entries, fees, settings] = await Promise.all([
    api.get(`/api/entries?year=${year}`),
    api.get(`/api/b2b-fees?year=${year}`),
    api.get(`/api/settings/${year}`),
  ]);
  view.byJob = {};
  entries.forEach((e) => { (view.byJob[e.job_id] ??= {})[e.month] = e; });
  view.fees = {};
  fees.forEach((f) => { view.fees[f.month] = f; });
  view.vatRate = settings.vat_rate;

  renderJobsTable();
  renderFeesTable();
  updateSummary();
}

const emptyEntry = (jobId, month) => ({
  id: null, job_id: jobId, year: view.year, month, hours: null, hourly_rate: null, net_revenue: 0, expenses_refund: null, invoiced: false, notes: null,
});
const emptyFee = (month) => ({
  year: view.year, month, zus_amount: 0, zus_paid: false, pit_amount: 0, pit_paid: false, vat_amount: 0, vat_paid: false, notes: null,
});

function renderJobsTable() {
  const container = document.getElementById("entries-jobs");
  const year = view.year;
  const jobs = state.jobs.filter((j) => jobOverlapsYear(j, year));

  if (jobs.length === 0) {
    container.innerHTML = `<div class="card"><div class="empty">${icon("briefcase")}
      <div>Brak prac obejmujących rok ${year}.<br>Dodaj pracę w <a href="#settings">Ustawieniach</a>.</div></div></div>`;
    return;
  }

  const groupHeader = jobs.map((job, idx) =>
    `<th colspan="${isB2B(job) ? (job.has_refunds ? 5 : 4) : 1}" class="${tintClass(idx)} group-start group-title">${esc(job.name)} <span class="badge ${job.type.toLowerCase()}">${job.type}</span></th>`
  ).join("");

  const fieldHeader = jobs.map((job, idx) => {
    const t = tintClass(idx);
    return isB2B(job)
      ? `<th class="${t} group-start num">Godziny</th><th class="${t} num">Stawka/h</th><th class="${t} num">Netto</th>${job.has_refunds ? `<th class="${t} num" title="Zwrot kosztów (refaktura) — liczy się do przychodu, dochodu i VAT; nie do podpowiedzi ZUS/PIT">Zwrot</th>` : ""}<th class="${t} group-invoiced">Faktura</th>`
      : `<th class="${t} group-start num">Kwota netto</th>`;
  }).join("");

  const toClear = [];
  const rows = MONTH_NUMBERS.map((month) => {
    const cells = jobs.map((job, jobIdx) => {
      const active = monthActive(job, year, month);
      const stored = view.byJob[job.id]?.[month];
      let e = stored || emptyEntry(job.id, month);
      // Wyszarzenie jest tylko wizualne - pole zostaje edytowalne. Ale jeśli
      // miesiąc jest nieaktywny, a leży tam jakaś wartość (np. z importu albo
      // sprzed zmiany dat pracy) - czyścimy ją, żeby nie było "widmowych" wpisów.
      if (!active && stored && (stored.net_revenue || stored.hours || stored.hourly_rate || stored.expenses_refund || stored.invoiced)) {
        e = emptyEntry(job.id, month);
        toClear.push({ jobId: job.id, month });
      }
      const dim = active ? "" : "dim";
      const t = tintClass(jobIdx);
      const data = `data-job="${job.id}" data-month="${month}"`;

      if (!isB2B(job)) {
        return `<td class="${t} group-start group-uop"><input type="text" inputmode="decimal" class="f-net ${dim}" ${data}
          id="net-${job.id}-${month}" value="${roundCell(e.net_revenue) || ""}" /></td>`;
      }

      // Umowa ze stałą kwotą miesięczną: godziny/stawka nie mają zastosowania,
      // a przychód netto podpowiada się tą kwotą.
      const isFixed = job.fixed_monthly_net != null;
      const hoursRateDim = !active || isFixed ? "dim" : "";
      const netValue = roundCell(e.net_revenue || (active && isFixed ? job.fixed_monthly_net : "") || "");
      // Stawka pochodzi z historii stawek pracy (Ustawienia). Zapisany wpis
      // trzyma swoją faktyczną stawkę - np. zafakturowany ze starą stawką.
      const rateValue = roundCell(e.hourly_rate ?? (active && !isFixed ? effectiveRate(job, year, month) : null));
      // Zmiana stawki w trakcie miesiąca: pokazujemy "stara/nowa" (np. 135/140),
      // a liczba do zapisu i wyliczeń siedzi w data-rate.
      const tr = active && !isFixed ? rateTransition(job, year, month) : null;
      const rateDisplay = tr ? `${roundCell(rateValue || tr.oldRate)}/${roundCell(tr.newRate)}` : rateValue;
      const rateTitle = tr
        ? `Zmiana stawki od ${fmtDate(year, month, tr.day)}: ${roundCell(tr.oldRate)} → ${roundCell(tr.newRate)} zł/h`
        : "Stawka z historii stawek — zmienisz ją w Ustawieniach (edycja pracy)";
      const review = reviewInfo(job, month, stored);
      const reviewCls = review ? "needs-review" : "";
      const reviewTitle = review ? ` title="${esc(review)}"` : "";

      // W miesiącu zmiany stawki godziny wpisuje się w dwóch polach: przed
      // zmianą (stara stawka) i od dnia zmiany (nowa). Zapis: hours = suma,
      // hours_after = część po zmianie.
      // Podpowiedź = wymiar godzin miesiąca (tylko aktywna praca godzinowa);
      // Tab w pustym polu ją wpisuje.
      const hint = (h) => (active && !isFixed ? ` placeholder="${h}"` : "");
      let hoursCell = `<input type="text" inputmode="decimal" class="f-hours ${hoursRateDim}" ${data} id="hours-${job.id}-${month}" value="${roundCell(e.hours)}"${hint(workingHours(year, month).hours)} />`;
      if (tr) {
        const after = e.hours_after;
        const before = e.hours != null ? e.hours - (after ?? 0) : null;
        const lastBefore = fmtDate(year, month, tr.day - 1).slice(0, 5);
        const fromDay = fmtDate(year, month, tr.day).slice(0, 5);
        hoursCell = `<div class="hours-split">
          <input type="text" inputmode="decimal" class="f-hours ${hoursRateDim}" ${data} id="hours-${job.id}-${month}" value="${roundCell(before)}" title="Godziny do ${lastBefore} (stawka ${roundCell(tr.oldRate)} zł/h)"${hint(workingHours(year, month, 1, tr.day - 1).hours)} />
          <input type="text" inputmode="decimal" class="f-hours ${hoursRateDim}" ${data} id="hours2-${job.id}-${month}" value="${roundCell(after)}" title="Godziny od ${fromDay} (stawka ${roundCell(tr.newRate)} zł/h)"${hint(workingHours(year, month, tr.day).hours)} />
        </div>`;
      }

      return `
        <td class="${t} group-start group-hours">${hoursCell}</td>
        <td class="${t} group-rate ${reviewCls}"${reviewTitle}><input type="text" class="f-rate readonly ${tr ? "rate-split" : ""} ${hoursRateDim}" ${data} id="rate-${job.id}-${month}" value="${rateDisplay}" data-rate="${rateValue}" data-rate-new="${tr ? tr.newRate : ""}" readonly tabindex="-1" ${review ? "" : `title="${esc(rateTitle)}"`} /></td>
        <td class="${t} group-net ${reviewCls}"${reviewTitle}><input type="text" inputmode="decimal" class="f-net ${dim}" ${data} id="net-${job.id}-${month}" value="${netValue}" /></td>
        ${job.has_refunds ? `<td class="${t} group-refund"><input type="text" inputmode="decimal" class="f-refund ${dim}" ${data} id="refund-${job.id}-${month}" value="${roundCell(e.expenses_refund)}" title="Zwrot kosztów (refaktura)" /></td>` : ""}
        <td class="${t} group-invoiced"><input type="checkbox" class="f-invoiced ${dim}" ${data} id="invoiced-${job.id}-${month}" ${e.invoiced ? "checked" : ""} title="Faktura wystawiona" /></td>`;
    }).join("");

    const anyActive = jobs.some((j) => monthActive(j, year, month));
    return `<tr class="${anyActive ? "" : "inactive-month"}"><td class="month-col">${MONTHS[month - 1]}</td>${normCell(year, month)}${cells}</tr>`;
  }).join("");

  container.innerHTML = `
    <div class="card expandable">
      <div class="card-head"><div><h2>Wpisy miesięczne</h2><p class="hint">Tylko miesiące z zaznaczoną fakturą liczą się do sum B2B</p></div>${expandButton()}</div>
      <div class="table-scroll">
        <table class="grid-table entries-table">
          <thead>
            <tr><th class="month-col"></th><th class="norm-col"></th>${groupHeader}</tr>
            <tr><th class="month-col">Miesiąc</th><th class="norm-col num" title="Wymiar czasu pracy wg Kodeksu pracy">Wymiar</th>${fieldHeader}</tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <details class="help"><summary>Wskazówki</summary>
        <p>W polach liczbowych możesz wpisać sumę, np. <code>1500+1600,5</code>.
        Stawka/h pochodzi z historii stawek pracy — nową stawkę od wybranego dnia dodasz w <a href="#settings">Ustawieniach</a>, pod pracą. Szara liczba w pustym polu godzin to wymiar czasu pracy — Tab ją wpisuje. W miesiącu, w którym stawka zmienia się w trakcie, są dwa pola godzin: przed zmianą i od dnia zmiany — kwota netto sumuje obie części.
        Wyszarzone pola to miesiące, w których praca nie była aktywna — wciąż można je edytować.</p>
      </details>
    </div>`;
  mobileGrid(container.querySelector("table"));

  if (toClear.length > 0) {
    toast(`Wyczyszczono ${toClear.length} nieaktywnych wpisów`);
    toClear.forEach(({ jobId, month }) => saveEntry(jobId, month));
  }
}

// Wymiar czasu pracy w miesiącu; święto w sobotę obniża go o 8 h (gwiazdka).
function normCell(year, month) {
  const { hours, saturdayHolidays } = workingHours(year, month);
  const sat = saturdayHolidays.length
    ? ` title="${saturdayHolidays.map((d) => `${fmtDate(year, month, d).slice(0, 5)} — święto w sobotę`).join(", ")}: −${8 * saturdayHolidays.length} h"`
    : "";
  return `<td class="norm-col num"${sat}><span>${hours} h${saturdayHolidays.length ? '<span class="norm-star">*</span>' : ""}</span></td>`;
}

// Miesiąc, w którym stawka zmienia się w trakcie: podświetlony, dopóki nie
// wpiszesz godzin po zmianie (drugie pole) albo nie poprawisz ręcznie kwoty
// netto (tzn. różni się od godzin × stara i godzin × nowa stawka).
function reviewInfo(job, month, entry) {
  if (!isB2B(job) || job.fixed_monthly_net != null) return null;
  const tr = rateTransition(job, view.year, month);
  if (!tr) return null;
  if (entry?.hours_after != null) return null;
  if (entry?.hours) {
    const net = entry.net_revenue;
    const asIs = [tr.oldRate, tr.newRate].some((r) => Math.abs(entry.hours * r - net) < 0.01);
    if (!asIs) return null;
  }
  return `Zmiana stawki od ${fmtDate(view.year, month, tr.day)}: ${roundCell(tr.oldRate)} → ${roundCell(tr.newRate)} zł/h. `
    + "Wpisz godziny przed zmianą w pierwszym polu, a od dnia zmiany w drugim — kwota netto zsumuje obie części.";
}

function refreshReview(jobId, month) {
  const job = jobById(jobId);
  const info = reviewInfo(job, month, view.byJob[jobId]?.[month]);
  ["rate", "net"].forEach((f) => {
    const td = document.getElementById(`${f}-${jobId}-${month}`)?.closest("td");
    if (!td) return;
    td.classList.toggle("needs-review", !!info);
    if (info) td.title = info; else td.removeAttribute("title");
  });
}

const FEE_KINDS = [
  { key: "zus", label: "ZUS", tint: "tint-0" },
  { key: "pit", label: "PIT", tint: "tint-1" },
  { key: "vat", label: "VAT", tint: "tint-2" },
];

function renderFeesTable() {
  const container = document.getElementById("entries-b2b-fees");
  const year = view.year;
  const b2bActiveIn = (month) => state.jobs.some((j) => isB2B(j) && monthActive(j, year, month));
  if (!MONTH_NUMBERS.some(b2bActiveIn)) {
    container.innerHTML = "";
    return;
  }

  const toClear = [];
  const rows = MONTH_NUMBERS.map((month) => {
    const f = view.fees[month] || emptyFee(month);
    // Opłata za miesiąc dotyczy pracy/faktury z TEGO SAMEGO miesiąca. W
    // nieaktywnym miesiącu ewentualne "widmowe" wartości są czyszczone.
    const active = b2bActiveIn(month);
    const dim = active ? "" : "dim";
    const values = {
      zus: [f.zus_amount, f.zus_paid], pit: [f.pit_amount, f.pit_paid], vat: [f.vat_amount, f.vat_paid],
    };
    if (!active && Object.values(values).some(([a, p]) => a || p)) {
      Object.keys(values).forEach((k) => { values[k] = [0, false]; });
      toClear.push(month);
    }
    const hasAmounts = Object.values(values).some(([a]) => a);

    const cells = FEE_KINDS.map(({ key, tint }) => {
      const [amount, paid] = values[key];
      const unpaid = !paid && amount ? "unpaid-fee" : "";
      return `
        <td class="${tint} group-start fee-amount ${unpaid}"><input type="text" inputmode="decimal" class="ff-${key} ${dim}" value="${roundCell(amount) || ""}" /></td>
        <td class="${tint} fee-paid ${unpaid}"><input type="checkbox" class="ff-${key}-paid ${dim}" ${paid ? "checked" : ""} title="Zapłacone" /></td>`;
    }).join("");

    return `<tr id="fee-row-${month}" data-month="${month}" class="${active ? "" : "inactive-month"}">
      <td class="month-col">${MONTHS[month - 1]}</td>${cells}
      <td><button type="button" class="btn sm secondary ${dim || hasAmounts ? "faded" : ""}" data-action="recalc-fee" data-month="${month}" title="Policz na bazie zafakturowanej sprzedaży i ustawień roku">${icon("calc")} Przelicz</button></td>
    </tr>`;
  }).join("");

  container.innerHTML = `
    <div class="card">
      <div class="card-head"><div><h2>Opłaty B2B</h2><p class="hint">ZUS / PIT / VAT — jedna wspólna kwota miesięcznie dla wszystkich prac B2B, tak jak rozlicza księgowa</p></div></div>
      <div class="table-scroll">
        <table class="grid-table fees-table">
          <thead>
            <tr><th class="month-col"></th>${FEE_KINDS.map((k) => `<th colspan="2" class="${k.tint} group-start group-title">${k.label}</th>`).join("")}<th></th></tr>
            <tr><th class="month-col">Miesiąc</th>${FEE_KINDS.map((k) => `<th class="${k.tint} group-start num">Kwota</th><th class="${k.tint} fee-paid">Zapłacone</th>`).join("")}<th></th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <details class="help"><summary>Jak to działa?</summary>
        <p>Wiersz dotyczy tego samego miesiąca co praca/faktura (np. „Wrzesień” = opłaty za wrzesień) — bez przesunięcia.
        „Przelicz” podpowiada kwoty na bazie zafakturowanej sprzedaży z danego miesiąca i ustawień roku; zawsze można je nadpisać.
        Niezapłacone kwoty są podświetlone na czerwono.</p>
      </details>
    </div>`;
  mobileGrid(container.querySelector("table"));

  if (toClear.length > 0) {
    toast(`Wyczyszczono ${toClear.length} nieaktywnych opłat B2B`);
    toClear.forEach(saveFeeRow);
  }
}

// ---------- Wyliczenia ----------
function hasInvoicedB2B(month) {
  return Object.entries(view.byJob).some(([jobId, months]) => isB2B(jobById(jobId)) && months[month]?.invoiced);
}

// Dochód liczy się do miesiąca pracy/wystawienia faktury. VAT należny liczy
// się w tym samym miesiącu co przychód (obowiązek podatkowy z fakturą).
function monthlyIncome() {
  const totals = Object.fromEntries(MONTH_NUMBERS.map((m) => [m, { uop: 0, b2b: 0, vat: 0 }]));
  for (const [jobId, months] of Object.entries(view.byJob)) {
    const job = jobById(jobId);
    if (!job) continue;
    for (const entry of Object.values(months)) {
      const t = totals[entry.month];
      if (!isB2B(job)) { t.uop += entry.net_revenue; continue; }
      if (!entry.invoiced) continue;
      // Zwrot kosztów (refaktura) liczy się do przychodu, dochodu i VAT należnego.
      const invoiceNet = entry.net_revenue + (entry.expenses_refund || 0);
      t.b2b += invoiceNet;
      if (job.vat_payer) t.vat += invoiceNet * view.vatRate;
    }
  }
  return totals;
}

function updateSummary() {
  const card = document.getElementById("entries-summary");
  if (!card) return;
  const income = monthlyIncome();
  let unpaidFees = 0;

  const totals = MONTH_NUMBERS.map((month) => {
    const t = income[month];
    let total = t.uop + t.b2b + t.vat;
    const fee = view.fees[month];
    if (fee && hasInvoicedB2B(month)) {
      total -= fee.zus_amount + fee.pit_amount + fee.vat_amount;
      unpaidFees += (fee.zus_paid ? 0 : fee.zus_amount) + (fee.pit_paid ? 0 : fee.pit_amount) + (fee.vat_paid ? 0 : fee.vat_amount);
    }
    return total;
  });

  const yearTotal = sum(totals);
  const monthsWithIncome = totals.filter((v) => v !== 0).length;
  const max = Math.max(...totals.map(Math.abs), 1);

  // Zafakturować: wpisy B2B z kwotą, bez zaznaczonej faktury (do bieżącego miesiąca).
  const now = new Date();
  const nowKey = now.getFullYear() * 12 + now.getMonth();
  let notInvoiced = 0;
  for (const [jobId, months] of Object.entries(view.byJob)) {
    if (!isB2B(jobById(jobId))) continue;
    for (const e of Object.values(months)) {
      if (e.net_revenue > 0 && !e.invoiced && view.year * 12 + e.month - 1 <= nowKey) notInvoiced++;
    }
  }

  document.getElementById("entries-kpis").innerHTML = `
    ${kpi({ label: `Dochód ${view.year}`, value: fmtMoney(yearTotal), iconName: "trending", hero: true, sub: "po ZUS, PIT i VAT" })}
    ${kpi({ label: "Średnio miesięcznie", value: fmtMoney(monthsWithIncome ? yearTotal / monthsWithIncome : 0), sub: `${monthsWithIncome} mies. z dochodem`, iconName: "calendar" })}
    ${kpi({ label: "Niezapłacone opłaty", value: fmtMoney(unpaidFees), iconName: unpaidFees > 0 ? "alert" : "check", tone: unpaidFees > 0 ? "danger" : "success", valueClass: unpaidFees > 0 ? "arrears" : "" })}
    ${kpi({ label: "Bez faktury", value: String(notInvoiced), sub: "wpisy B2B z kwotą, niezafakturowane", iconName: "fileText", tone: notInvoiced > 0 ? "warning" : "success" })}`;

  card.innerHTML = `
    <div class="card-head"><div><h2>Podsumowanie miesięczne</h2>
      <p class="hint">UoP + przychód B2B + VAT należny − ZUS − PIT − VAT zapłacony, wg miesiąca pracy/faktury</p></div></div>
    <table class="summary-table">
      <tbody>
        ${totals.map((v, i) => `<tr>
          <td class="month-col">${MONTHS[i]}</td>
          <td class="bar-cell"><div class="bar ${v < 0 ? "negative" : ""}"><span style="width:${(Math.abs(v) / max) * 100}%"></span></div></td>
          <td class="num ${v === 0 ? "muted" : ""}">${fmtMoney(v)}</td>
        </tr>`).join("")}
        <tr class="total-row"><td>Suma</td><td></td><td class="num">${fmtMoney(yearTotal)}</td></tr>
      </tbody>
    </table>`;
}

// ---------- Zapis ----------
async function saveEntry(jobId, month) {
  const year = view.year;
  const field = (name) => document.getElementById(`${name}-${jobId}-${month}`);
  const payload = { job_id: jobId, year, month, net_revenue: parseCalcInput(field("net")) || 0 };
  if (isB2B(jobById(jobId))) {
    payload.hours = parseCalcInput(field("hours")) || null;
    const afterField = field("hours2");
    if (afterField) {
      // Miesiąc zmiany stawki: hours = suma obu pól, hours_after = część po zmianie.
      const after = afterField.value.trim() === "" ? null : parseCalcInput(afterField) || 0;
      payload.hours = (payload.hours || 0) + (after || 0) || null;
      payload.hours_after = after;
    }
    payload.hourly_rate = Number(field("rate").dataset.rate) || null;
    if (field("refund")) payload.expenses_refund = parseCalcInput(field("refund")) || null;
    else payload.expenses_refund = view.byJob[jobId]?.[month]?.expenses_refund ?? null;
    payload.invoiced = field("invoiced").checked;
  }
  try {
    const result = await api.post("/api/entries", payload);
    (view.byJob[jobId] ??= {})[month] = result;
    refreshReview(jobId, month);
    updateSummary();
    saved();
  } catch {
    failed();
  }
}

async function saveFeeRow(month) {
  const tr = document.getElementById(`fee-row-${month}`);
  const q = (sel) => tr.querySelector(sel);
  const payload = { year: view.year, month };
  FEE_KINDS.forEach(({ key }) => {
    payload[`${key}_amount`] = parseCalcInput(q(`.ff-${key}`)) || 0;
    payload[`${key}_paid`] = q(`.ff-${key}-paid`).checked;
  });
  try {
    const result = await api.post("/api/b2b-fees", payload);
    view.fees[month] = result;
    updateSummary();
    FEE_KINDS.forEach(({ key }) => {
      const unpaid = !!(!result[`${key}_paid`] && result[`${key}_amount`]);
      q(`.ff-${key}`).closest("td").classList.toggle("unpaid-fee", unpaid);
      q(`.ff-${key}-paid`).closest("td").classList.toggle("unpaid-fee", unpaid);
    });
    saved();
  } catch {
    failed();
  }
}

async function recalcFeeRow(month) {
  const tr = document.getElementById(`fee-row-${month}`);
  try {
    const s = await api.get(`/api/b2b-fees/suggest?year=${view.year}&month=${month}`);
    tr.querySelector(".ff-zus").value = s.zus_amount;
    tr.querySelector(".ff-pit").value = s.pit_amount;
    tr.querySelector(".ff-vat").value = s.vat_amount;
    await saveFeeRow(month);
  } catch {
    failed("Błąd przeliczania");
  }
}

// ---------- Zdarzenia (delegacja na sekcji - przetrwa przerysowanie) ----------
export function init() {
  const root = el();

  // Podgląd przychodu netto na bieżąco: godziny × stawka, a w miesiącu zmiany
  // stawki suma obu części (przed × stara + od dnia zmiany × nowa).
  root.addEventListener("input", (ev) => {
    const t = ev.target;
    if (!t.matches(".f-hours")) return;
    const { job, month } = t.dataset;
    const hours = document.getElementById(`hours-${job}-${month}`);
    const hours2 = document.getElementById(`hours2-${job}-${month}`);
    const rate = document.getElementById(`rate-${job}-${month}`);
    const net = document.getElementById(`net-${job}-${month}`);
    if (!hours || !rate || !net) return;
    let value = (evalCalcExpr(hours.value) || 0) * (Number(rate.dataset.rate) || 0);
    if (hours2) value += (evalCalcExpr(hours2.value) || 0) * (Number(rate.dataset.rateNew) || 0);
    net.value = Math.round(value * 100) / 100 || "";
  });

  // Tab w pustym polu godzin wpisuje podpowiedź (wymiar) i zapisuje.
  root.addEventListener("keydown", (ev) => {
    const t = ev.target;
    if (ev.key !== "Tab" || ev.shiftKey || !t.matches(".f-hours") || t.value.trim() !== "" || !t.placeholder) return;
    t.value = t.placeholder;
    t.dispatchEvent(new Event("input", { bubbles: true }));
    t.dispatchEvent(new Event("change", { bubbles: true }));
  });

  root.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.matches(".f-hours, .f-net, .f-refund, .f-invoiced")) {
      saveEntry(Number(t.dataset.job), Number(t.dataset.month));
      return;
    }
    const feeRow = t.closest("#entries-b2b-fees tr[data-month]");
    if (feeRow && t.matches("input")) saveFeeRow(Number(feeRow.dataset.month));
  });

  root.addEventListener("click", (ev) => {
    const btn = ev.target.closest('[data-action="recalc-fee"]');
    if (btn) recalcFeeRow(Number(btn.dataset.month));
  });
}
