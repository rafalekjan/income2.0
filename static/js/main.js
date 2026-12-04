import * as dashboard from "./dashboard.js";
import * as entries from "./entries.js";
import * as expenses from "./expenses.js";
import * as settings from "./settings.js";
import { hydrateIcons } from "./icons.js";
import { failed, initExpandableCards, initTheme } from "./ui.js";

const VIEWS = { dashboard, entries, expenses, settings };
const DEFAULT_TAB = "dashboard";

function currentTab() {
  const tab = location.hash.slice(1);
  return tab in VIEWS ? tab : DEFAULT_TAB;
}

async function showTab(tab) {
  document.querySelectorAll(".nav-link").forEach((a) => a.classList.toggle("active", a.dataset.tab === tab));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${tab}`));
  // Przy wejściu na zakładkę zawsze wracamy do bieżącego roku.
  VIEWS[tab].resetYear?.();
  try {
    await VIEWS[tab].render();
  } catch (err) {
    console.error(err);
    failed("Nie udało się wczytać danych");
  }
}

// Blokada zmiany wartości scrollem myszy nad aktywnym polem liczbowym.
document.addEventListener("wheel", (ev) => {
  if (document.activeElement === ev.target && ev.target.matches('input[type="number"]')) ev.target.blur();
}, { passive: true });

hydrateIcons();
initTheme(() => dashboard.redrawCharts());
initExpandableCards();
Object.values(VIEWS).forEach((v) => v.init?.());

window.addEventListener("hashchange", () => showTab(currentTab()));
showTab(currentTab());
