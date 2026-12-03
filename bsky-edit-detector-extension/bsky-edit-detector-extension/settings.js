"use strict";

const template = document.querySelector("#threadline-settings-template");
const content = template.content.cloneNode(true);
document.body.appendChild(content);

const toggle = document.querySelector("#mutual-stardust-toggle");
const theme = document.querySelector("#mutual-stardust-theme");
const count = document.querySelector("#mutual-stardust-count");
const countValue = document.querySelector("#mutual-stardust-count-value");
const status = document.querySelector("#mutual-stardust-status");
const threadDataToggle = document.querySelector("#thread-data-toggle");
const threadDataStatus = document.querySelector("#thread-data-status");
const MIN_MUTUAL_STARDUST_COUNT = 10;
const MAX_MUTUAL_STARDUST_COUNT = 50;
const DEFAULT_MUTUAL_STARDUST_COUNT = 20;

/** Öffnet eine Soziogramm-Seite in einem Tab und verwendet einen bereits geöffneten Soziogramm-Tab wieder. @param {string} pageName Dateiname der gewünschten Erweiterungsseite. @returns {Promise<void>} Abschluss der Tab-Navigation. */
async function openSociogramPage(pageName) {
  const response = await chrome.runtime.sendMessage({ type: "threadline-open-sociogram-page", pageName });
  if (!response || !response.ok) throw new Error("Soziogramm-Seite konnte nicht geöffnet werden.");
}

/** Leitet Klicks auf die Soziogramm-Navigation in einen Erweiterungs-Tab um. @param {MouseEvent} event Klickereignis des Navigationslinks. @returns {void} Verhindert die Popup-interne Navigation. */
function handleSociogramNavigation(event) {
  const link = event.target.closest("a[data-sociogram-page]");
  if (!link) return;
  event.preventDefault();
  openSociogramPage(link.dataset.sociogramPage).catch(() => {
    console.error("Threadline Soziogramm-Seite konnte nicht geöffnet werden.");
  });
}

document.addEventListener("click", handleSociogramNavigation);

/** Begrenzt einen gespeicherten Symbolwert auf den erlaubten Bereich. @param {unknown} value Gespeicherter oder eingegebener Wert. @returns {number} Ganze Symbolanzahl zwischen 10 und 50. */
function normalizeMutualStardustCount(value) {
  const numericValue = Number(value);
  if (!Number.isInteger(numericValue)) return DEFAULT_MUTUAL_STARDUST_COUNT;
  if (numericValue < MIN_MUTUAL_STARDUST_COUNT) return MIN_MUTUAL_STARDUST_COUNT;
  if (numericValue > MAX_MUTUAL_STARDUST_COUNT) return MAX_MUTUAL_STARDUST_COUNT;
  return numericValue;
}

/** Liest die gespeicherten Einstellungen für Mutual-Sternenstaub. Keine Parameter. @returns {Promise<{enabled: boolean, count: number}>} Schalterzustand und Symbolanzahl. */
async function readMutualStardustSettings() {
  const result = await chrome.storage.sync.get({
    mutualStardust: false,
    mutualStardustTheme: "stardust",
    mutualStardustCount: DEFAULT_MUTUAL_STARDUST_COUNT,
  });
  return {
    enabled: result.mutualStardust === true,
    theme: Array.from(theme.options).some((option) => option.value === result.mutualStardustTheme)
      ? result.mutualStardustTheme
      : "stardust",
    count: normalizeMutualStardustCount(result.mutualStardustCount),
  };
}

/** Aktualisiert die sichtbare Zahl am Mengen-Slider. @param {number} symbolCount Gültige Anzahl der Symbole pro Post. @returns {void} */
function renderMutualStardustCount(symbolCount) {
  count.value = String(symbolCount);
  countValue.value = String(symbolCount);
  countValue.textContent = String(symbolCount);
}

/** Aktualisiert den sichtbaren Status des Mutual-Sternenstaubs. @param {boolean} enabled Aktueller Schalterwert. @param {number} symbolCount Gültige Anzahl der Symbole pro Post. @returns {void} */
function renderMutualStardustStatus(enabled, symbolCount) {
  if (enabled) {
    status.textContent = `Mehr Spaß ist eingeschaltet: ${symbolCount} Symbole pro Post.`;
  } else {
    status.textContent = "Mehr Spaß ist ausgeschaltet.";
  }
}

/** Speichert den Schalter und aktualisiert den sichtbaren Status. @param {boolean} enabled Neuer Schalterwert. @returns {Promise<void>} Abschluss des Speichervorgangs. */
async function saveMutualStardustEnabled(enabled) {
  await chrome.storage.sync.set({ mutualStardust: enabled });
  renderMutualStardustStatus(enabled, normalizeMutualStardustCount(count.value));
}

/** Speichert die Symbolanzahl und aktualisiert den sichtbaren Status. @param {number} symbolCount Neue Anzahl der Symbole pro Post. @returns {Promise<void>} Abschluss des Speichervorgangs. */
async function saveMutualStardustCount(symbolCount) {
  const normalizedCount = normalizeMutualStardustCount(symbolCount);
  await chrome.storage.sync.set({ mutualStardustCount: normalizedCount });
  renderMutualStardustCount(normalizedCount);
  renderMutualStardustStatus(toggle.checked, normalizedCount);
}

/** Initialisiert Schalter und Mengen-Slider aus den Erweiterungseinstellungen. Keine Parameter. @returns {Promise<void>} Abschluss der Initialisierung. */
async function initializeSettings() {
  try {
    const settings = await readMutualStardustSettings();
    toggle.checked = settings.enabled;
    theme.value = settings.theme;
    renderMutualStardustCount(settings.count);
    renderMutualStardustStatus(settings.enabled, settings.count);
  } catch {
    toggle.disabled = true;
    theme.disabled = true;
    count.disabled = true;
    theme.disabled = true;
    count.disabled = true;
    status.textContent = "Die Einstellung ist derzeit nicht verfügbar.";
  }
}

toggle.addEventListener("change", () => {
  saveMutualStardustEnabled(toggle.checked).catch(() => {
    status.textContent = "Die Einstellung konnte nicht gespeichert werden.";
  });
});

theme.addEventListener("change", () => {
  chrome.storage.sync.set({ mutualStardustTheme: theme.value }).catch(() => {
    status.textContent = "Das Thema konnte nicht gespeichert werden.";
  });
});

count.addEventListener("input", () => {
  renderMutualStardustCount(normalizeMutualStardustCount(count.value));
});

count.addEventListener("change", () => {
  saveMutualStardustCount(normalizeMutualStardustCount(count.value)).catch(() => {
    status.textContent = "Die Einstellung konnte nicht gespeichert werden.";
  });
});

void initializeSettings();

/** Lädt die gespeicherte Sichtbarkeit des Thread-Daten-Buttons. Keine Parameter. @returns {Promise<void>} Abschluss der Initialisierung. */
async function initializeThreadDataSetting() {
  try {
    const settings = await chrome.storage.sync.get({ showThreadDataButton: true });
    threadDataToggle.checked = settings.showThreadDataButton !== false;
    threadDataToggle.disabled = false;
  } catch {
    threadDataStatus.textContent = "Die Einstellung ist derzeit nicht verfügbar.";
  }
}

threadDataToggle.addEventListener("change", async () => {
  const enabled = threadDataToggle.checked;
  threadDataToggle.disabled = true;
  threadDataStatus.textContent = "";
  try {
    await chrome.storage.sync.set({ showThreadDataButton: enabled });
  } catch {
    threadDataToggle.checked = !enabled;
    threadDataStatus.textContent = "Die Einstellung konnte nicht gespeichert werden.";
  } finally {
    threadDataToggle.disabled = false;
  }
});

void initializeThreadDataSetting();
