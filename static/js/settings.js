import { api } from "./api.js";
import { icon } from "./icons.js";
import { state } from "./state.js";
import { confirmDialog, failed, formDialog, pageHead, saved, skeleton, toast } from "./ui.js";
import { currentYear, esc, fmtDate, fmtMoney, parseCalcInput, roundCell, todayISO } from "./utils.js";

const view = { year: currentYear() };
const el = () => document.getElementById("view-settings");

export function resetYear() { view.year = currentYear(); }

export async function render() {
  const root = el();
  root.innerHTML = pageHead("Ustawienia", "") + skeleton(3);
  root.innerHTML = `
    ${pageHead("Ustawienia", "Prace, przelewy między kontami i stawki do wyliczeń ZUS / PIT / VAT")}
    <div id="settings-jobs"></div>
    <div id="settings-rates"></div>
    <div id="settings-transfers"></div>`;
  await Promise.all([renderJobs(), renderRates(), renderTransfers()]);
}

// ---------- Prace ----------
async function reloadJobs() {
  state.jobs = await api.get("/api/jobs?include_ended=true");
}

async function renderJobs() {
  await reloadJobs();
  const container = document.getElementById("settings-jobs");
  const b2b = (j, v) => (j.type === "B2B" ? v : '<span class="muted">—</span>');

  const endedCount = state.jobs.filter((j) => j.end_date).length;
  const rows = state.jobs.map((j) => `
    <tr class="${j.end_date ? "ended-job" : ""}">
      <td><b>${esc(j.name)}</b></td>
      <td><span class="badge ${j.type.toLowerCase()}">${j.type}</span></td>
      <td class="num">${b2b(j, currentRateCell(j))}</td>
      <td class="num">${b2b(j, j.fixed_monthly_net != null ? fmtMoney(j.fixed_monthly_net) : '<span class="muted">—</span>')}</td>
      <td>${b2b(j, j.vat_payer ? "tak" : "nie")}</td>
      <td>${j.start_date}</td>
      <td>${j.end_date ? `<span class="badge ended">${j.end_date}</span>` : '<span class="badge active">aktywna</span>'}</td>
      <td>
        <div class="row-actions">
          <button type="button" class="btn sm ghost" data-action="edit-job" data-id="${j.id}" title="Edytuj">${icon("pencil")}</button>
          ${j.end_date ? "" : `<button type="button" class="btn sm ghost" data-action="end-job" data-id="${j.id}" title="Zakończ dziś">${icon("stop")}</button>`}
          <button type="button" class="btn sm danger-ghost" data-action="remove-job" data-id="${j.id}" title="Usuń">${icon("trash")}</button>
        </div>
      </td>
    </tr>`).join("");

  container.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h2>Prace</h2><p class="hint">UoP i B2B — dowolna liczba, dodawane i kończone w dowolnym momencie</p></div>
        <button type="button" class="btn" data-action="add-job">${icon("plus")} Dodaj pracę</button>
      </div>
      ${state.jobs.length === 0
        ? `<div class="empty">${icon("briefcase")}<div>Nie masz jeszcze żadnej pracy.</div></div>`
        : `<div class="table-scroll"><table class="jobs-table">
            <thead><tr><th>Nazwa</th><th>Typ</th><th class="num">Stawka/h</th><th class="num">Stała kwota/mies.</th><th>VAT</th><th>Start</th><th>Koniec</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>
          ${endedCount ? `<button type="button" class="btn sm secondary m-only m-ended-toggle" data-action="toggle-ended">Pokaż zakończone (${endedCount})</button>` : ""}`}
    </div>`;
}

// Stawka/h w tabeli: tylko najnowsza; cała historia w oknie edycji pracy.
function currentRateCell(j) {
  if (j.default_hourly_rate == null) return '<span class="muted">—</span>';
  const n = j.rates?.length ?? 0;
  const hint = n > 1 ? `<span class="muted rate-count" title="Historia stawek — w edycji pracy">${plural(n, "zmiana", "zmiany", "zmian")}</span> ` : "";
  return `${hint}${roundCell(j.default_hourly_rate)} zł`;
}

// Polska odmiana: 1 wpis, 2-4 wpisy (poza 12-14), reszta wpisów.
function plural(n, one, few, many) {
  const word = n === 1 ? one : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? few : many);
  return `${n} ${word}`;
}

function describeResult(res) {
  const parts = [`zaktualizowano ${plural(res.updated, "wpis", "wpisy", "wpisów")}`];
  if (res.skipped_invoiced) parts.push(`pominięto ${res.skipped_invoiced} zafakturowanych (zostają ze swoją stawką)`);
  return parts.join(", ");
}

const isoDate = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

// Historia stawek w oknie edycji pracy B2B.
function ratesBoxHtml(job) {
  const rates = job.rates ?? [];
  const rows = rates.slice().reverse().map((r, i) => `
    <tr>
      <td>od <b>${fmtDate(r.year, r.month, r.day)}</b>${i === 0 ? ' <span class="badge active">aktualna</span>' : ""}
        ${r.day > 1 && i < rates.length - 1 ? '<span class="muted"> · zmiana w trakcie miesiąca</span>' : ""}</td>
      <td class="num"><b>${roundCell(r.hourly_rate)} zł/h</b></td>
      <td><div class="row-actions">
        <button type="button" class="btn sm ghost" data-rate-action="edit" data-rate="${r.id}" title="Zmień">${icon("pencil")}</button>
        <button type="button" class="btn sm danger-ghost" data-rate-action="delete" data-rate="${r.id}" title="Usuń zmianę">${icon("trash")}</button>
      </div></td>
    </tr>`).join("");
  return `
    <div class="card-head" style="margin:0 0 8px"><h3>Historia stawek/h</h3>
      <button type="button" class="btn sm secondary" data-rate-action="add">${icon("plus")} Nowa stawka od dnia</button></div>
    ${rates.length
      ? `<table class="rates-table"><tbody>${rows}</tbody></table>`
      : '<p class="muted">Brak stawek — dodaj pierwszą.</p>'}
    <p class="hint">Zmiany stawek zapisują się od razu (niezależnie od „Zapisz zmiany”).</p>`;
}

function mountRatesBox(form, jobId) {
  const box = form.querySelector("#job-rates-box");
  if (!box) return;
  const job = () => state.jobs.find((j) => j.id === jobId);
  const refresh = () => { box.innerHTML = ratesBoxHtml(job()); };
  refresh();
  box.addEventListener("click", async (ev) => {
    const btn = ev.target.closest("[data-rate-action]");
    if (!btn) return;
    const rate = job().rates.find((r) => r.id === Number(btn.dataset.rate));
    const changed = btn.dataset.rateAction === "delete" ? await deleteRate(job(), rate) : await openRateForm(job(), rate);
    if (changed) { await renderJobs(); refresh(); }
  });
}

function openRateForm(job, rate = null) {
  const value = rate ? isoDate(rate.year, rate.month, rate.day) : todayISO();
  return formDialog({
    title: rate ? `Stawka od ${fmtDate(rate.year, rate.month, rate.day)} — ${job.name}` : `Nowa stawka — ${job.name}`,
    body: `
      <div class="form-grid">
        <div class="field"><label for="rate-from">Obowiązuje od dnia</label>
          <input type="date" id="rate-from" required value="${value}" /></div>
        <div class="field"><label for="rate-value">Stawka/h (zł)</label>
          <input type="text" inputmode="decimal" id="rate-value" required value="${rate ? roundCell(rate.hourly_rate) : ""}" /></div>
      </div>
      <p class="hint">Stawka zmieni się we wpisach do następnej zmiany stawki (netto = godziny × stawka).
      Zmiana od 1. dnia działa od tego miesiąca. <b>Zmiana w trakcie miesiąca</b> — w tym miesiącu Dochody pokażą
      stawkę „stara/nowa” i dwa pola godzin (przed zmianą i od dnia zmiany); nowa stawka pełna od kolejnego miesiąca.
      <b>Miesiące z zaznaczoną fakturą zostają bez zmian.</b> Jedna zmiana na miesiąc.</p>`,
    submitText: "Zapisz stawkę",
    onMount: (form) => form.querySelector("#rate-value").focus(),
    onSubmit: async (form) => {
      const validFrom = form.querySelector("#rate-from").value;
      const hourlyRate = parseCalcInput(form.querySelector("#rate-value"));
      if (!validFrom || !(hourlyRate > 0)) { failed("Podaj datę i stawkę > 0"); return false; }
      try {
        // Zmiana daty istniejącej pozycji na inny miesiąc = usunięcie starej + nowa.
        const [y, m] = validFrom.split("-").map(Number);
        if (rate && (rate.year !== y || rate.month !== m)) await api.del(`/api/jobs/${job.id}/rates/${rate.id}`);
        const res = await api.post(`/api/jobs/${job.id}/rates`, { valid_from: validFrom, hourly_rate: hourlyRate });
        saved(`Stawka zapisana — ${describeResult(res)}`);
        return true;
      } catch {
        failed();
        return false;
      }
    },
  });
}

async function deleteRate(job, rate) {
  const ok = await confirmDialog({
    title: "Usunąć zmianę stawki?",
    message: `Stawka ${roundCell(rate.hourly_rate)} zł od ${fmtDate(rate.year, rate.month, rate.day)} zniknie z historii.
`
      + "Niezafakturowane wpisy z tego okresu wrócą do poprzedniej stawki (jeśli jest). Zafakturowane zostają bez zmian.",
    confirmText: "Usuń",
    danger: true,
  });
  if (!ok) return false;
  try {
    const res = await api.del(`/api/jobs/${job.id}/rates/${rate.id}`);
    toast(`Usunięto — ${describeResult(res)}`);
    return true;
  } catch {
    failed("Błąd usuwania");
    return false;
  }
}

function jobFormBody(j) {
  return `
    <div class="form-grid">
      <div class="field span-2"><label for="job-name">Nazwa</label><input type="text" id="job-name" required value="${esc(j?.name ?? "")}" /></div>
      <div class="field"><label for="job-type">Typ</label>
        <select id="job-type">
          <option value="UOP" ${j?.type === "UOP" ? "selected" : ""}>UoP</option>
          <option value="B2B" ${j?.type === "B2B" ? "selected" : ""}>B2B</option>
        </select>
      </div>
      <div class="field b2b-only check"><input type="checkbox" id="job-vat-payer" ${j?.vat_payer ? "checked" : ""} /><label for="job-vat-payer">Płatnik VAT</label></div>
      <div class="field b2b-only check"><input type="checkbox" id="job-has-refunds" ${j?.has_refunds ? "checked" : ""} /><label for="job-has-refunds">Zwroty kosztów (kolumna w Dochodach)</label></div>
      ${j ? "" : `<div class="field b2b-only"><label for="job-rate">Stawka/h od rozpoczęcia</label><input type="text" inputmode="decimal" id="job-rate" /></div>`}
      <div class="field b2b-only"><label for="job-fixed-net">Stała kwota netto/mies.</label><input type="text" inputmode="decimal" id="job-fixed-net" placeholder="opcjonalnie" value="${roundCell(j?.fixed_monthly_net)}" /></div>
      <div class="field"><label for="job-start">Data rozpoczęcia</label><input type="date" id="job-start" required value="${j?.start_date ?? todayISO()}" /></div>
      <div class="field"><label for="job-end">Data zakończenia</label><input type="date" id="job-end" value="${j?.end_date ?? ""}" /></div>
    </div>
    <p class="hint">Przy stałej kwocie miesięcznej godziny i stawka w Dochodach są nieaktywne, a przychód netto podpowiada się tą kwotą. „Zwroty kosztów” dodaje w Dochodach kolumnę na refakturowane koszty (np. wyjazdy): liczą się do przychodu, dochodu i VAT, ale nie do podpowiedzi ZUS/PIT.
    </p>
    ${j ? '<div class="b2b-only rates-box" id="job-rates-box"></div>' : ""}`;
}

function openJobForm(job = null) {
  return formDialog({
    title: job ? `Edytuj pracę: ${job.name}` : "Nowa praca",
    body: jobFormBody(job),
    submitText: job ? "Zapisz zmiany" : "Dodaj pracę",
    wide: true,
    onMount: (form) => {
      const type = form.querySelector("#job-type");
      const toggle = () => form.querySelectorAll(".b2b-only").forEach((f) => { f.style.display = type.value === "B2B" ? "" : "none"; });
      type.addEventListener("change", toggle);
      toggle();
      if (job) mountRatesBox(form, job.id);
    },
    onSubmit: async (form) => {
      const q = (id) => form.querySelector(`#${id}`);
      const isB2B = q("job-type").value === "B2B";
      const payload = {
        name: q("job-name").value.trim(),
        type: q("job-type").value,
        fixed_monthly_net: isB2B ? parseCalcInput(q("job-fixed-net")) || null : null,
        vat_payer: isB2B ? q("job-vat-payer").checked : false,
        has_refunds: isB2B ? q("job-has-refunds").checked : false,
        start_date: q("job-start").value,
        end_date: q("job-end").value || null,
      };
      if (!payload.name || !payload.start_date) return false;
      if (!job) payload.default_hourly_rate = isB2B ? parseCalcInput(q("job-rate")) || null : null;
      try {
        if (job) await api.put(`/api/jobs/${job.id}`, payload);
        else await api.post("/api/jobs", payload);
        saved(job ? "Zapisano" : "Praca dodana");
        await renderJobs();
        return true;
      } catch {
        failed();
        return false;
      }
    },
  });
}

async function endJob(id) {
  const job = state.jobs.find((j) => j.id === id);
  const ok = await confirmDialog({ title: "Zakończyć pracę?", message: `„${job.name}” dostanie datę zakończenia ${todayISO()}.`, confirmText: "Zakończ dziś" });
  if (!ok) return;
  try {
    await api.put(`/api/jobs/${id}`, { end_date: todayISO() });
    saved();
    await renderJobs();
  } catch {
    failed();
  }
}

async function removeJob(id) {
  const job = state.jobs.find((j) => j.id === id);
  const ok = await confirmDialog({
    title: "Usunąć pracę?",
    message: `„${job.name}” zostanie usunięta wraz ze wszystkimi jej wpisami miesięcznymi. Tego nie da się cofnąć.`,
    confirmText: "Usuń",
    danger: true,
  });
  if (!ok) return;
  try {
    await api.del(`/api/jobs/${id}`);
    toast("Usunięto");
    await renderJobs();
  } catch {
    failed("Błąd usuwania");
  }
}

// ---------- Przelewy między kontami ----------
async function renderTransfers() {
  const container = document.getElementById("settings-transfers");
  const [names, transfers] = await Promise.all([
    api.get("/api/expenses/names"),
    api.get("/api/expenses/transfer-categories"),
  ]);
  const available = names.filter((n) => !transfers.includes(n));

  container.innerHTML = `
    <div class="card">
      <div class="card-head"><div><h2>Przelewy między kontami</h2>
        <p class="hint">Pozycje z Wydatków, które są przelewami między Twoimi kontami (nie realnym wydatkiem) — widoczne w tabeli, ale wyłączone z sum we wszystkich latach.</p></div></div>
      <div class="inline-form" style="margin-bottom:14px">
        <select id="transfer-select" aria-label="Pozycja z Wydatków" ${available.length ? "" : "disabled"}>
          ${available.length ? available.map((n) => `<option value="${esc(n)}">${esc(n)}</option>`).join("") : "<option>(brak dostępnych pozycji)</option>"}
        </select>
        <button type="button" class="btn secondary" data-action="add-transfer" ${available.length ? "" : "disabled"}>${icon("plus")} Oznacz jako przelew</button>
      </div>
      <div class="chips">
        ${transfers.length === 0
          ? '<span class="muted">Brak oznaczonych pozycji.</span>'
          : transfers.map((n) => `<span class="chip">${esc(n)}<button type="button" data-action="remove-transfer" data-name="${esc(n)}" title="Usuń z listy">${icon("x")}</button></span>`).join("")}
      </div>
    </div>`;
}

async function addTransfer() {
  const name = document.getElementById("transfer-select").value;
  if (!name) return;
  try {
    await api.post("/api/expenses/transfer-categories", { name });
    toast("Dodano");
    await renderTransfers();
  } catch {
    failed();
  }
}

async function removeTransfer(name) {
  try {
    await api.del(`/api/expenses/transfer-categories/${encodeURIComponent(name)}`);
    toast("Usunięto");
    await renderTransfers();
  } catch {
    failed("Błąd usuwania");
  }
}

// ---------- Stawki roczne ----------
const pct = (v) => (v * 100).toFixed(2);

function yearsRows(all, year) {
  return all.slice().reverse().map((y) => `
            <tr class="${y.year === year ? "selected" : ""}" data-year="${y.year}" title="Pokaż rok ${y.year}">
              <td><b>${y.year}</b></td>
              <td class="num">${fmtMoney(y.zus_spoleczny_monthly)}</td>
              <td class="num">${fmtMoney(y.zus_spoleczny_with_uop_monthly)}</td>
              <td class="num">${pct(y.zus_zdrowotna_rate)}%</td>
              <td class="num">${fmtMoney(y.zus_zdrowotna_min)}</td>
              <td class="num">${y.pit_mode === "fixed" ? `${fmtMoney(y.pit_fixed_amount)} <span class="muted">stała</span>` : `${pct(y.pit_rate)}%`}</td>
              <td class="num">${pct(y.vat_rate)}%</td>
            </tr>`).join("");
}

async function renderRates() {
  const container = document.getElementById("settings-rates");
  const all = await api.get("/api/settings");
  const years = [...new Set([...all.map((s) => s.year), currentYear(), view.year, ...state.extraYears])].sort((a, b) => a - b);
  const s = await api.get(`/api/settings/${view.year}`);
  const year = view.year;

  container.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h2>Parametry ZUS / PIT / VAT — ${year}</h2><p class="hint">Wszystkie pola (także stała kwota PIT) są osobne dla każdego roku — nowy rok startuje jako kopia poprzedniego. Zapis automatyczny.</p></div>
        <div class="inline-form">
          <select id="settings-year" aria-label="Rok">${years.map((y) => `<option value="${y}" ${y === year ? "selected" : ""}>${y}</option>`).join("")}</select>
          <input type="number" id="settings-year-custom" placeholder="np. ${currentYear() + 1}" style="width:110px" aria-label="Nowy rok" />
          <button type="button" class="btn secondary" data-action="add-year">${icon("plus")} Rok</button>
        </div>
      </div>
      <div class="callout">${icon("alert")}<div>Wyliczenia to <b>uproszczone wartości orientacyjne</b>, bez kosztów uzyskania przychodu.
        Przy równoległej pracy UoP używana jest kwota ZUS społecznego „przy zbiegu z UoP” (domyślnie 0 zł).
        Zweryfikuj stawki z księgową — każdą wyliczoną kwotę możesz też nadpisać ręcznie.</div></div>
      <form id="settings-form" class="form-grid">
        <div class="field"><label for="s-zus-spoleczny">ZUS społeczny — bez UoP (zł/mies.)</label><input type="text" inputmode="decimal" id="s-zus-spoleczny" value="${roundCell(s.zus_spoleczny_monthly)}" /></div>
        <div class="field"><label for="s-zus-spoleczny-uop">ZUS społeczny — przy zbiegu z UoP (zł/mies.)</label><input type="text" inputmode="decimal" id="s-zus-spoleczny-uop" value="${roundCell(s.zus_spoleczny_with_uop_monthly)}" /></div>
        <div class="field"><label for="s-zus-zdrow-rate">Składka zdrowotna (%)</label><input type="text" inputmode="decimal" id="s-zus-zdrow-rate" value="${pct(s.zus_zdrowotna_rate)}" /></div>
        <div class="field"><label for="s-zus-zdrow-min">Minimalna składka zdrowotna (zł)</label><input type="text" inputmode="decimal" id="s-zus-zdrow-min" value="${roundCell(s.zus_zdrowotna_min)}" /></div>
        <div class="field"><span class="field-label">Sposób liczenia PIT</span>
          <div class="segmented" role="radiogroup">
            <button type="button" data-pit-mode="percent" class="${s.pit_mode === "percent" ? "active" : ""}">Procent dochodu</button>
            <button type="button" data-pit-mode="fixed" class="${s.pit_mode === "fixed" ? "active" : ""}">Stała kwota</button>
          </div>
        </div>
        <div class="field" data-pit="percent"><label for="s-pit-rate">Stawka PIT liniowy (%)</label><input type="text" inputmode="decimal" id="s-pit-rate" value="${pct(s.pit_rate)}" /></div>
        <div class="field" data-pit="fixed"><label for="s-pit-fixed">Stała kwota PIT (zł/mies., np. IP Box)</label><input type="text" inputmode="decimal" id="s-pit-fixed" value="${roundCell(s.pit_fixed_amount)}" /></div>
        <div class="field"><label for="s-vat-rate">Stawka VAT (%)</label><input type="text" inputmode="decimal" id="s-vat-rate" value="${pct(s.vat_rate)}" /></div>
      </form>
      <details class="help" ${all.length > 1 ? "open" : ""}><summary>Porównanie lat</summary>
        <div class="table-scroll" style="margin-top:8px"><table class="years-table">
          <thead><tr><th>Rok</th><th class="num">ZUS społ.</th><th class="num">ZUS przy UoP</th><th class="num">Zdrowotna</th><th class="num">Min. zdrowotna</th><th class="num">PIT</th><th class="num">VAT</th></tr></thead>
          <tbody>${yearsRows(all, year)}</tbody>
        </table></div>
      </details>
    </div>`;

  container.querySelector(".years-table")?.addEventListener("click", (ev) => {
    const tr = ev.target.closest("tr[data-year]");
    if (!tr) return;
    view.year = Number(tr.dataset.year);
    renderRates();
  });

  let pitMode = s.pit_mode;
  const form = document.getElementById("settings-form");
  const syncPit = () => {
    form.querySelectorAll("[data-pit-mode]").forEach((b) => b.classList.toggle("active", b.dataset.pitMode === pitMode));
    form.querySelectorAll("[data-pit]").forEach((f) => { f.style.display = f.dataset.pit === pitMode ? "" : "none"; });
  };
  syncPit();

  const save = async () => {
    const num = (id) => parseCalcInput(document.getElementById(id)) || 0;
    const payload = {
      zus_spoleczny_monthly: num("s-zus-spoleczny"),
      zus_spoleczny_with_uop_monthly: num("s-zus-spoleczny-uop"),
      zus_zdrowotna_rate: num("s-zus-zdrow-rate") / 100,
      zus_zdrowotna_min: num("s-zus-zdrow-min"),
      pit_mode: pitMode,
      pit_rate: num("s-pit-rate") / 100,
      pit_fixed_amount: num("s-pit-fixed"),
      vat_rate: num("s-vat-rate") / 100,
    };
    try {
      await api.put(`/api/settings/${year}`, payload);
      saved(`Zapisano ustawienia ${year}`);
      const tbody = container.querySelector(".years-table tbody");
      if (tbody) tbody.innerHTML = yearsRows(await api.get("/api/settings"), year);
    } catch {
      failed("Błąd zapisu ustawień");
    }
  };

  form.addEventListener("submit", (ev) => ev.preventDefault());
  form.addEventListener("change", save);
  form.querySelectorAll("[data-pit-mode]").forEach((b) => b.addEventListener("click", () => {
    if (pitMode === b.dataset.pitMode) return;
    pitMode = b.dataset.pitMode;
    syncPit();
    save();
  }));
  document.getElementById("settings-year").addEventListener("change", (e) => {
    view.year = Number(e.target.value);
    renderRates();
  });
}

function addYear() {
  const v = parseInt(document.getElementById("settings-year-custom").value, 10);
  if (!v) return;
  state.extraYears.add(v);
  view.year = v;
  renderRates();
}

export function init() {
  el().addEventListener("click", (ev) => {
    const btn = ev.target.closest("[data-action]");
    if (!btn) return;
    const id = Number(btn.dataset.id);
    switch (btn.dataset.action) {
      case "add-job": openJobForm(); break;
      case "edit-job": openJobForm(state.jobs.find((j) => j.id === id)); break;
      case "end-job": endJob(id); break;
      case "remove-job": removeJob(id); break;
      case "add-transfer": addTransfer(); break;
      case "remove-transfer": removeTransfer(btn.dataset.name); break;
      case "add-year": addYear(); break;
      case "toggle-ended": {
        // Telefon: zakończone prace są domyślnie schowane.
        const card = btn.closest(".card");
        const on = card.classList.toggle("show-ended");
        const n = card.querySelectorAll("tr.ended-job").length;
        btn.textContent = on ? "Ukryj zakończone" : `Pokaż zakończone (${n})`;
        break;
      }
      default: break;
    }
  });
}
