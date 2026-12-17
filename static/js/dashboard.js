import { api } from "./api.js";
import { icon } from "./icons.js";
import { cssVar, expandButton, kpi, pageHead, skeleton } from "./ui.js";
import { MONTHS_SHORT, fmtMoney, sum } from "./utils.js";

const charts = {};
let lastData = null;
const el = () => document.getElementById("view-dashboard");

export async function render() {
  const root = el();
  root.innerHTML = pageHead("Dashboard", "Podsumowanie dochodów i wydatków ze wszystkich lat") + skeleton(3);

  const [summary, series] = await Promise.all([
    api.get("/api/dashboard/summary"),
    api.get("/api/dashboard/monthly-series"),
  ]);
  lastData = { summary, series };

  if (summary.length === 0) {
    root.innerHTML = pageHead("Dashboard", "") + `
      <div class="card"><div class="empty">${icon("inbox")}
        <div>Brak jeszcze żadnych wpisów.<br>Dodaj pracę w <a href="#settings">Ustawieniach</a>, a potem uzupełnij <a href="#entries">Dochody</a>.</div>
      </div></div>`;
    return;
  }

  const latest = summary[summary.length - 1];
  const totalIncome = sum(summary.map((y) => y.total_real_income));
  const totalExpenses = sum(summary.map((y) => y.total_expenses));
  const arrears = (y) => y.unpaid_zus + y.unpaid_pit + y.unpaid_vat;
  const totalArrears = sum(summary.map(arrears));

  root.innerHTML = `
    ${pageHead("Dashboard", "Podsumowanie dochodów i wydatków ze wszystkich lat")}
    <div class="kpis">
      ${kpi({ label: `Dochód ${latest.year}`, value: fmtMoney(latest.total_real_income), sub: `średnio ${fmtMoney(latest.avg_monthly_income)} / mies. (${latest.months_with_data} mies.)`, iconName: "trending", hero: true })}
      ${kpi({ label: `Wydatki ${latest.year}`, value: fmtMoney(latest.total_expenses), iconName: "receipt", tone: "danger" })}
      ${kpi({ label: "Niezapłacone opłaty B2B", value: fmtMoney(totalArrears), sub: "ZUS + PIT + VAT, wszystkie lata", iconName: totalArrears > 0 ? "alert" : "check", tone: totalArrears > 0 ? "danger" : "success", valueClass: totalArrears > 0 ? "arrears" : "" })}
      ${kpi({ label: "Dochód — wszystkie lata", value: fmtMoney(totalIncome), sub: `wydatki: ${fmtMoney(totalExpenses)}`, iconName: "coins", tone: "success" })}
    </div>

    <div class="grid-2" style="margin-bottom:18px">
      <div class="card expandable">
        <div class="card-head"><div><h2>Dochód i wydatki roczne</h2><p class="hint">+ średnia miesięczna (prawa oś)</p></div>${expandButton()}</div>
        <div class="chart-wrap"><canvas id="chart-yearly"></canvas></div>
      </div>
      <div class="card expandable">
        <div class="card-head"><div><h2>Trend miesięczny</h2><p class="hint">wszystkie lata</p></div>${expandButton()}</div>
        <div class="chart-wrap"><canvas id="chart-monthly"></canvas></div>
      </div>
    </div>

    <div class="card expandable">
      <div class="card-head"><h2>Podsumowanie roczne</h2>${expandButton()}</div>
      <div class="table-scroll">
        <table class="dash-years">
          <thead><tr>
            <th>Rok</th><th class="num">Dochód razem</th><th class="num">Śr. miesięczna</th><th class="num">UoP</th><th class="num">B2B przychód</th>
            <th class="num">ZUS</th><th class="num">PIT</th><th class="num">VAT</th><th class="num">Zaległości</th><th class="num">Wydatki</th>
          </tr></thead>
          <tbody>
            ${summary.slice().reverse().map((y) => `<tr>
              <td><b>${y.year}</b></td>
              <td class="num"><b>${fmtMoney(y.total_real_income)}</b></td>
              <td class="num">${fmtMoney(y.avg_monthly_income)}</td>
              <td class="num">${fmtMoney(y.total_uop)}</td>
              <td class="num">${fmtMoney(y.total_b2b_revenue)}</td>
              <td class="num">${fmtMoney(y.total_zus)}</td>
              <td class="num">${fmtMoney(y.total_pit)}</td>
              <td class="num">${fmtMoney(y.total_vat)}</td>
              <td class="num ${arrears(y) > 0 ? "arrears" : "muted"}">${fmtMoney(arrears(y))}</td>
              <td class="num">${fmtMoney(y.total_expenses)}</td>
            </tr>`).join("")}
          </tbody>
        </table>
      </div>
      <details class="help"><summary>Jak liczony jest dochód?</summary>
        <p>Dochód razem = UoP + przychód B2B + VAT należny (pobrany od klienta razem z fakturą) − ZUS − PIT − VAT faktycznie zapłacony do US.
        Jeśli zapłacisz mniej VAT-u niż pobrałeś (np. dzięki odliczeniom z kosztów), różnica zwiększa dochód.
        Wydatki pochodzą z zakładki Wydatki i nie są odejmowane od dochodu.</p>
      </details>
    </div>`;

  // Czekamy na font, inaczej Chart.js mierzy etykiety osi węższym fontem
  // zastępczym i obcina je po doładowaniu Inter.
  await document.fonts.ready;
  if (document.getElementById("chart-yearly")) drawCharts();
}

// Przerysowanie wykresów po zmianie motywu (kolory z CSS).
export function redrawCharts() {
  if (lastData && document.getElementById("chart-yearly")) drawCharts();
}

function gradient(ctx, color) {
  const { chartArea, ctx: c } = ctx.chart;
  if (!chartArea) return "transparent";
  const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
  g.addColorStop(0, color + "55");
  g.addColorStop(1, color + "00");
  return g;
}

function baseOptions() {
  const grid = cssVar("--chart-grid");
  const muted = cssVar("--muted");
  return {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { position: "bottom", labels: { usePointStyle: true, pointStyle: "circle", boxWidth: 8, boxHeight: 8, padding: 16, color: muted } },
      tooltip: {
        padding: 12, cornerRadius: 10, boxPadding: 4, usePointStyle: true,
        callbacks: { label: (c) => ` ${c.dataset.label}: ${fmtMoney(c.parsed.y)}` },
      },
    },
    scales: {
      x: { grid: { display: false }, ticks: { color: muted }, border: { display: false } },
      y: { grid: { color: grid }, ticks: { color: muted, callback: compactMoney }, border: { display: false } },
    },
  };
}

const compactFmt = new Intl.NumberFormat("pl-PL", { notation: "compact", maximumFractionDigits: 1 });
const compactMoney = (v) => `${compactFmt.format(v)} zł`;

function hexVar(name) {
  // Kolory wykresów muszą być w hex, żeby dało się dokleić kanał alfa.
  const v = cssVar(name);
  return v.startsWith("#") ? v : "#4f46e5";
}

function drawCharts() {
  const { summary, series } = lastData;
  const income = hexVar("--chart-income");
  const expense = hexVar("--chart-expense");
  const avg = hexVar("--chart-avg");
  Chart.defaults.font.family = cssVar("--font");

  charts.yearly?.destroy();
  const yearlyOpts = baseOptions();
  yearlyOpts.scales.y1 = {
    position: "right",
    grid: { drawOnChartArea: false },
    ticks: { color: cssVar("--muted"), callback: compactMoney },
    border: { display: false },
  };
  charts.yearly = new Chart(document.getElementById("chart-yearly"), {
    type: "bar",
    data: {
      labels: summary.map((y) => y.year),
      datasets: [
        { label: "Dochód roczny", data: summary.map((y) => y.total_real_income), backgroundColor: income, borderRadius: 6, maxBarThickness: 42, yAxisID: "y", order: 2 },
        { label: "Wydatki roczne", data: summary.map((y) => y.total_expenses), backgroundColor: expense, borderRadius: 6, maxBarThickness: 42, yAxisID: "y", order: 2 },
        { type: "line", label: "Średnia miesięczna", data: summary.map((y) => y.avg_monthly_income), borderColor: avg, backgroundColor: avg, borderDash: [6, 4], borderWidth: 2, pointRadius: 3, tension: 0.3, yAxisID: "y1", order: 1 },
      ],
    },
    options: yearlyOpts,
  });

  charts.monthly?.destroy();
  charts.monthly = new Chart(document.getElementById("chart-monthly"), {
    type: "line",
    data: {
      labels: series.map((p) => `${MONTHS_SHORT[p.month - 1]} ${String(p.year).slice(2)}`),
      datasets: [
        { label: "Dochód razem", data: series.map((p) => p.total_real_income), borderColor: income, backgroundColor: (c) => gradient(c, income), fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.3 },
        { label: "Wydatki", data: series.map((p) => p.expenses_amount), borderColor: expense, backgroundColor: (c) => gradient(c, expense), fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.3 },
      ],
    },
    options: baseOptions(),
  });
}
