import { api } from "./api.js";
import { icon } from "./icons.js";
import { state } from "./state.js";
import { confirmDialog, failed, formDialog, pageHead, saved, skeleton, toast } from "./ui.js";
import { MONTHS, currentYear, esc, fmtMoney, fmtYM, parseCalcInput, roundCell, todayISO } from "./utils.js";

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

  const rows = state.jobs.map((j) => `
    <tr class="${j.type === "B2B" ? "has-rates" : ""}">
      <td><b>${esc(j.name)}</b></td>
      <td><span class="badge ${j.type.toLowerCase()}">${j.type}</span></td>
      <td class="num">${b2b(j, j.default_hourly_rate != null ? `${roundCell(j.default_hourly_rate)} zł` : '<span class="muted">—</span>')}</td>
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
    </tr>${j.type === "B2B" ? ratesRow(j) : ""}`).join("");

  container.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h2>Prace</h2><p class="hint">UoP i B2B — dowolna liczba, dodawane i kończone w dowolnym momencie</p></div>
        <button type="button" class="btn" data-action="add-job">${icon("plus")} Dodaj pracę</button>
      </div>
      ${state.jobs.length === 0
        ? `<div class="empty">${icon("briefcase")}<div>Nie masz jeszcze żadnej pracy.</div></div>`
        : `<div class="table-scroll"><table>
            <thead><tr><th>Nazwa</th><th>Typ</th><th class="num">Stawka/h</th><th class="num">Stała kwota/mies.</th><th>VAT</th><th>Start</th><th>Koniec</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table></div>`}
    </div>`;
}

// Historia stawek pod pracą B2B: oś "od miesiąca → stawka" + nowa stawka.
function ratesRow(j) {
  const rates = j.rates ?? [];
  const chips = rates.map((r, i) => {
    const current = i === rates.length - 1;
    return `<span class="chip rate-chip ${current ? "current" : ""}">
      <button type="button" class="rate-edit" data-action="edit-rate" data-job="${j.id}" data-rate="${r.id}" title="Zmień kwotę">
        <span class="muted">od ${fmtYM(r.year, r.month)}</span> <b>${roundCell(r.hourly_rate)} zł</b></button>
      <button type="button" data-action="delete-rate" data-job="${j.id}" data-rate="${r.id}" title="Usuń tę zmianę stawki">${icon("x")}</button>
    </span>`;
  }).join(`<span class="rate-arrow">${icon("chevronRight")}</span>`);
  return `
    <tr class="rates-row"><td colspan="8">
      <div class="rates-line">
        <span class="field-label">Stawki/h</span>
        ${chips || '<span class="muted">brak — dodaj pierwszą stawkę</span>'}
        <button type="button" class="btn sm ghost" data-action="add-rate" data-job="${j.id}">${icon("plus")} Nowa stawka od miesiąca</button>
      </div>
    </td></tr>`;
}

const monthValue = (y, m) => `${y}-${String(m).padStart(2, "0")}`;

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

function openRateForm(job, rate = null) {
  const now = new Date();
  const ym = rate ? monthValue(rate.year, rate.month) : monthValue(now.getFullYear(), now.getMonth() + 1);
  return formDialog({
    title: rate ? `Stawka od ${fmtYM(rate.year, rate.month)} — ${job.name}` : `Nowa stawka — ${job.name}`,
    body: `
      <div class="form-grid">
        <div class="field"><label for="rate-month">Obowiązuje od miesiąca</label>
          <input type="month" id="rate-month" required value="${ym}" ${rate ? "disabled" : ""} /></div>
        <div class="field"><label for="rate-value">Stawka/h (zł)</label>
          <input type="text" inputmode="decimal" id="rate-value" required value="${rate ? roundCell(rate.hourly_rate) : ""}" /></div>
      </div>
      <p class="hint">Stawka zmieni się we wpisach od tego miesiąca do następnej zmiany stawki (przychód netto = godziny × stawka).
      <b>Miesiące z zaznaczoną fakturą zostają bez zmian</b> — trzymają faktyczną stawkę.</p>`,
    submitText: "Zapisz stawkę",
    onMount: (form) => form.querySelector("#rate-value").focus(),
    onSubmit: async (form) => {
      const [year, month] = form.querySelector("#rate-month").value.split("-").map(Number);
      const hourly_rate = parseCalcInput(form.querySelector("#rate-value"));
      if (!year || !month || !(hourly_rate > 0)) { failed("Podaj miesiąc i stawkę > 0"); return false; }
      try {
        const res = await api.post(`/api/jobs/${job.id}/rates`, { year, month, hourly_rate });
        saved(`Stawka zapisana — ${describeResult(res)}`);
        await renderJobs();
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
    message: `Stawka ${roundCell(rate.hourly_rate)} zł od ${MONTHS[rate.month - 1]} ${rate.year} zniknie z historii.\n`
      + "Niezafakturowane wpisy z tego okresu wrócą do poprzedniej stawki (jeśli jest). Zafakturowane zostają bez zmian.",
    confirmText: "Usuń",
    danger: true,
  });
  if (!ok) return;
  try {
    const res = await api.del(`/api/jobs/${job.id}/rates/${rate.id}`);
    toast(`Usunięto — ${describeResult(res)}`);
    await renderJobs();
  } catch {
    failed("Błąd usuwania");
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
      ${j ? "" : `<div class="field b2b-only"><label for="job-rate">Stawka/h od rozpoczęcia</label><input type="text" inputmode="decimal" id="job-rate" /></div>`}
      <div class="field b2b-only"><label for="job-fixed-net">Stała kwota netto/mies.</label><input type="text" inputmode="decimal" id="job-fixed-net" placeholder="opcjonalnie" value="${roundCell(j?.fixed_monthly_net)}" /></div>
      <div class="field"><label for="job-start">Data rozpoczęcia</label><input type="date" id="job-start" required value="${j?.start_date ?? todayISO()}" /></div>
      <div class="field"><label for="job-end">Data zakończenia</label><input type="date" id="job-end" value="${j?.end_date ?? ""}" /></div>
    </div>
    <p class="hint">Przy stałej kwocie miesięcznej godziny i stawka w Dochodach są nieaktywne, a przychód netto podpowiada się tą kwotą.
    ${j ? "Stawkę/h zmieniasz w historii stawek pod pracą (Nowa stawka od miesiąca)." : ""}</p>`;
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
    },
    onSubmit: async (form) => {
      const q = (id) => form.querySelector(`#${id}`);
      const isB2B = q("job-type").value === "B2B";
      const payload = {
        name: q("job-name").value.trim(),
        type: q("job-type").value,
        fixed_monthly_net: isB2B ? parseCalcInput(q("job-fixed-net")) || null : null,
        vat_payer: isB2B ? q("job-vat-payer").checked : false,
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

async function renderRates() {
  const container = document.getElementById("settings-rates");
  const all = await api.get("/api/settings");
  const years = [...new Set([...all.map((s) => s.year), currentYear(), view.year, ...state.extraYears])].sort((a, b) => a - b);
  const s = await api.get(`/api/settings/${view.year}`);
  const year = view.year;

  container.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div><h2>Parametry ZUS / PIT / VAT</h2><p class="hint">Osobno na każdy rok — nowy rok startuje jako kopia poprzedniego. Zapis automatyczny.</p></div>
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
    </div>`;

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
      case "add-rate":
      case "edit-rate":
      case "delete-rate": {
        const job = state.jobs.find((j) => j.id === Number(btn.dataset.job));
        const rate = job?.rates.find((r) => r.id === Number(btn.dataset.rate));
        if (btn.dataset.action === "add-rate") openRateForm(job);
        else if (btn.dataset.action === "edit-rate") openRateForm(job, rate);
        else deleteRate(job, rate);
        break;
      }
      case "add-transfer": addTransfer(); break;
      case "remove-transfer": removeTransfer(btn.dataset.name); break;
      case "add-year": addYear(); break;
      default: break;
    }
  });
}
