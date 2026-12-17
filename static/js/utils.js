export const MONTHS = ["Styczeń", "Luty", "Marzec", "Kwiecień", "Maj", "Czerwiec",
  "Lipiec", "Sierpień", "Wrzesień", "Październik", "Listopad", "Grudzień"];
export const MONTHS_SHORT = ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"];
export const MONTH_NUMBERS = MONTHS.map((_, i) => i + 1);

export const currentYear = () => new Date().getFullYear();

// Data lokalna w formacie YYYY-MM-DD (toISOString() daje UTC - tuż po
// północy zwracałby wczorajszą datę).
export function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

const moneyFmt = new Intl.NumberFormat("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtMoney = (v) => `${moneyFmt.format(v ?? 0)} zł`;

export function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
    .replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// Surowa wartość do pola edytowalnego - max 2 miejsca po przecinku, bez
// dopisywania końcowych zer (1500 zostaje "1500", nie "1500.00").
export function roundCell(v) {
  if (v === null || v === undefined || v === "") return "";
  const num = typeof v === "number" ? v : parseFloat(v);
  if (isNaN(num)) return "";
  return Math.round(num * 100) / 100;
}

// Pola liczbowe działają jak uproszczony Excel - obok zwykłej liczby można
// wpisać sumę kilku wartości, np. "1500+1600.5" albo "1500+1600,5".
export function evalCalcExpr(raw) {
  const str = String(raw ?? "").trim();
  if (str === "") return 0;
  let sum = 0;
  for (const part of str.split("+")) {
    const num = parseFloat(part.trim().replace(",", "."));
    if (isNaN(num)) return NaN;
    sum += num;
  }
  return sum;
}

// Jak evalCalcExpr, ale nadpisuje treść pola wynikiem ("1500+1600" -> "3100").
// Do użycia przy zapisie/blur, NIE przy podglądzie w trakcie pisania.
export function parseCalcInput(el) {
  const raw = String(el.value ?? "");
  const result = evalCalcExpr(raw);
  if (!isNaN(result) && raw.includes("+")) el.value = result;
  return result;
}

const ymIndex = (dateStr) => {
  const [y, m] = dateStr.split("-").map(Number);
  return y * 12 + (m - 1);
};

export function monthActive(job, year, month) {
  const ym = year * 12 + (month - 1);
  if (ym < ymIndex(job.start_date)) return false;
  if (job.end_date && ym > ymIndex(job.end_date)) return false;
  return true;
}

export function jobOverlapsYear(job, year) {
  const startY = Number(job.start_date.slice(0, 4));
  const endY = job.end_date ? Number(job.end_date.slice(0, 4)) : Infinity;
  return startY <= year && year <= endY;
}

// Historia stawek: zmiana obowiązuje od konkretnego dnia. Zmiana od 1. dnia
// działa od tego miesiąca; zmiana w trakcie miesiąca - od kolejnego, a sam
// miesiąc przejściowy liczy się jeszcze starą stawką (do ręcznej poprawki).
const rateFullStart = (r) => r.year * 12 + (r.month - 1) + (r.day > 1 ? 1 : 0);

export function effectiveRate(job, year, month) {
  const rates = job.rates ?? [];
  if (rates.length === 0) return job.default_hourly_rate ?? null;
  const ym = year * 12 + (month - 1);
  let found = rates[0].hourly_rate;
  for (const r of rates) {
    if (rateFullStart(r) <= ym) found = r.hourly_rate;
  }
  return found;
}

// Zmiana stawki w trakcie danego miesiąca (miesiąc przejściowy) albo null.
export function rateTransition(job, year, month) {
  const rates = job.rates ?? [];
  const idx = rates.findIndex((r, i) => i > 0 && r.year === year && r.month === month && r.day > 1);
  if (idx < 0) return null;
  return { day: rates[idx].day, oldRate: effectiveRate(job, year, month), newRate: rates[idx].hourly_rate };
}

export const fmtDate = (year, month, day = 1) =>
  `${String(day).padStart(2, "0")}.${String(month).padStart(2, "0")}.${year}`;

export const fmtYM = (year, month) => `${String(month).padStart(2, "0")}.${year}`;

export const tintClass = (idx) => `tint-${idx % 5}`;

export const sum = (arr) => arr.reduce((a, b) => a + b, 0);

// ---------- Wymiar czasu pracy (Polska) ----------
// Liczony jak w Kodeksie pracy: 8 h za każdy dzień pn–pt, który nie jest
// świętem, minus 8 h za każde święto wypadające w sobotę.

function easterSunday(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

const holidayCache = new Map();
// Zbiór świąt ustawowo wolnych jako "M-D" (Wigilia wolna od 2025).
export function polishHolidays(year) {
  if (holidayCache.has(year)) return holidayCache.get(year);
  const key = (dt) => `${dt.getUTCMonth() + 1}-${dt.getUTCDate()}`;
  const easter = easterSunday(year);
  const plus = (days) => new Date(easter.getTime() + days * 86400000);
  const set = new Set(["1-1", "1-6", "5-1", "5-3", "8-15", "11-1", "11-11", "12-25", "12-26"]);
  [0, 1, 49, 60].forEach((d) => set.add(key(plus(d)))); // Wielkanoc, pon. wielkanocny, Zielone Świątki, Boże Ciało
  if (year >= 2025) set.add("12-24");
  holidayCache.set(year, set);
  return set;
}

// Wymiar godzin w dniach [fromDay, toDay] miesiąca (domyślnie cały miesiąc).
// Zwraca { hours, saturdayHolidays: [dzień, ...] }.
export function workingHours(year, month, fromDay = 1, toDay = 31) {
  const holidays = polishHolidays(year);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let hours = 0;
  const saturdayHolidays = [];
  for (let day = fromDay; day <= Math.min(toDay, last); day++) {
    const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    const holiday = holidays.has(`${month}-${day}`);
    if (dow >= 1 && dow <= 5 && !holiday) hours += 8;
    if (dow === 6 && holiday) { hours -= 8; saturdayHolidays.push(day); }
  }
  return { hours, saturdayHolidays };
}
