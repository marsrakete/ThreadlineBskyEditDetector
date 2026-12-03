"use strict";

const pageTemplate = document.querySelector("#threadline-accounts-page-template");
document.body.appendChild(pageTemplate.content.cloneNode(true));

const page = document.querySelector(".threadline-accounts");
const accountList = page.querySelector("[data-account-list]");
const searchInput = page.querySelector("[data-search]");
const status = page.querySelector("[data-status]");
let directoryData = { accounts: {}, relationships: [] };
const profileRequests = new Map();
const noteFeedbackTimers = new WeakMap();
const relationSearchTimers = new Map();
const relationSearchGenerations = new Map();
const relationSearchProfiles = new WeakMap();
const selectedRelationTargets = new WeakMap();
let pendingImportData = null;
let pendingImportFileName = "";

/** Zeigt eine Speicherbestätigung zehn Sekunden lang und startet den Timer neu. @param {HTMLElement} feedback Meldungsfeld der Account-Notiz. @returns {void} */
function showNoteSavedFeedback(feedback) {
  const previousTimer = noteFeedbackTimers.get(feedback);
  if (previousTimer) clearTimeout(previousTimer);
  feedback.textContent = "Notiz gespeichert.";
  feedback.hidden = false;
  const timer = window.setTimeout(clearNoteSavedFeedback, 10000, feedback);
  noteFeedbackTimers.set(feedback, timer);
}

/** Entfernt eine abgelaufene Speicherbestätigung, sofern sie noch aktuell ist. @param {HTMLElement} feedback Meldungsfeld der Account-Notiz. @returns {void} */
function clearNoteSavedFeedback(feedback) {
  if (feedback.textContent === "Notiz gespeichert.") {
    feedback.textContent = "";
    feedback.hidden = true;
  }
  noteFeedbackTimers.delete(feedback);
}

/** Erstellt eine lesbare Kennzeichnung für einen Account. @param {object|null} account Account-Metadaten. @param {string} did Fallback-DID. @returns {string} Anzeigename oder Handle. */
function accountLabel(account, did) {
  if (account && account.displayName) return account.displayName;
  if (account && account.handle) return `@${account.handle}`;
  return did;
}

/** Klont ein Verzeichnis-Template für wiederverwendbare Account-Elemente. @param {string} templateId ID des Templates. @returns {Element} Geklonter Template-Inhalt. */
function cloneDirectoryTemplate(templateId) {
  const template = document.getElementById(templateId);
  if (!(template instanceof HTMLTemplateElement)) throw new Error(`Vorlage fehlt: ${templateId}`);
  return template.content.firstElementChild.cloneNode(true);
}

/** Ermittelt Beziehungen, in denen ein Account als Quelle oder Ziel vorkommt. @param {string} did Account-DID. @returns {Array<object>} Zugehörige Beziehungen. */
function getAccountRelationships(did) {
  const relationships = [];
  for (const relationship of directoryData.relationships) {
    if (relationship.fromDid === did || relationship.toDid === did) relationships.push(relationship);
  }
  return relationships;
}

/** Baut den durchsuchbaren Text aus Accountdaten und verknüpften Beziehungen. @param {object} account Gespeicherter Account. @returns {string} Normalisierter Suchtext. */
function getAccountSearchText(account) {
  const searchParts = [account.displayName, account.handle, account.did, account.note];
  for (const relationship of getAccountRelationships(account.did)) {
    searchParts.push(relationship.label);
    let relatedDid = relationship.fromDid;
    if (relationship.fromDid === account.did) relatedDid = relationship.toDid;
    const relatedAccount = directoryData.accounts[relatedDid];
    searchParts.push(accountLabel(relatedAccount, relatedDid));
    if (relatedAccount && relatedAccount.handle) searchParts.push(relatedAccount.handle);
  }
  return searchParts.join(" ").toLowerCase();
}

/** Rendert die Account-Liste und öffnet optional den zuletzt bearbeiteten Account erneut. @param {string} query Freitextfilter. @param {string} openDid DID des geöffnet bleibenden Accounts. @returns {void} */
function renderDirectory(query, openDid) {
  clearPendingRelationSearches();
  accountList.replaceChildren();
  const normalizedQuery = query.trim().toLowerCase();
  const accounts = Object.values(directoryData.accounts);
  accounts.sort(compareAccountsByLabel);
  let visibleAccountCount = 0;
  for (const account of accounts) {
    if (normalizedQuery && !getAccountSearchText(account).includes(normalizedQuery)) continue;
    accountList.appendChild(renderAccountCard(account, openDid));
    visibleAccountCount++;
  }
  page.querySelector("[data-empty-accounts]").hidden = accounts.length > 0;
  if (normalizedQuery && visibleAccountCount === 0) {
    status.textContent = "Keine passenden gespeicherten Accounts gefunden.";
    return;
  }
  status.textContent = `${visibleAccountCount} Accounts angezeigt.`;
}

/** Sortiert zwei Accounts alphabetisch nach ihrem sichtbaren Namen. @param {object} first Erster Account. @param {object} second Zweiter Account. @returns {number} Vergleichswert für Array.sort. */
function compareAccountsByLabel(first, second) {
  return accountLabel(first, first.did).localeCompare(accountLabel(second, second.did), "de", { sensitivity: "base" });
}

/** Rendert einen kompakten, aufklappbaren Account-Eintrag. @param {object} account Gespeicherter Account. @param {string} openDid DID des geöffneten Accounts. @returns {Element} Account-Details mit Notizen und Beziehungen. */
function renderAccountCard(account, openDid) {
  const card = cloneDirectoryTemplate("threadline-account-card-template");
  card.dataset.did = account.did;
  card.open = account.did === openDid;
  card.querySelector("[data-title]").textContent = accountLabel(account, account.did);
  let handleText = "";
  if (account.handle) handleText = `@${account.handle}`;
  card.querySelector("[data-handle]").textContent = handleText;
  card.querySelector("[data-did]").textContent = account.did;
  card.querySelector("[data-note]").value = account.note;
  card.querySelector("[data-avatar-fallback]").textContent = getDirectoryInitials(account);
  updateAccountIndicators(card, account);
  renderAccountRelationships(card, account);
  void loadDirectoryAvatar(account.did, card.querySelector("[data-avatar]"), card.querySelector("[data-avatar-fallback]"));
  return card;
}

/** Aktualisiert die Notiz- und Beziehungskennzeichen im kompakten Account-Eintrag. @param {Element} card Account-Details-Element. @param {object} account Gespeicherter Account. @returns {void} */
function updateAccountIndicators(card, account) {
  card.querySelector("[data-note-indicator]").hidden = !account.note;
  const relationshipIndicator = card.querySelector("[data-relationship-indicator]");
  const relationshipCount = getAccountRelationships(account.did).length;
  relationshipIndicator.hidden = relationshipCount === 0;
  let relationshipText = `${relationshipCount} Beziehungen`;
  if (relationshipCount === 1) relationshipText = "1 Beziehung";
  relationshipIndicator.textContent = relationshipText;
}

/** Rendert alle ein- und ausgehenden Beziehungen im geöffneten Account. @param {Element} card Account-Details-Element. @param {object} account Account, dessen Details geöffnet sind. @returns {void} */
function renderAccountRelationships(card, account) {
  const list = card.querySelector("[data-account-relationships]");
  const relationships = getAccountRelationships(account.did);
  card.querySelector("[data-no-relationships]").hidden = relationships.length > 0;
  for (const relationship of relationships) {
    list.appendChild(renderRelationshipEntry(account, relationship));
  }
}

/** Rendert eine editierbare Beziehung und kennzeichnet ihre ursprüngliche Richtung. @param {object} account Geöffneter Account. @param {object} relationship Gespeicherte Beziehung. @returns {Element} Beziehungseintrag. */
function renderRelationshipEntry(account, relationship) {
  const entry = cloneDirectoryTemplate("threadline-account-relationship-template");
  entry.dataset.relationshipId = relationship.id;
  entry.dataset.fromDid = relationship.fromDid;
  entry.dataset.toDid = relationship.toDid;
  let relatedDid = relationship.fromDid;
  let direction = "Verknüpft von";
  if (relationship.fromDid === account.did) {
    relatedDid = relationship.toDid;
    direction = "Beziehung zu";
  }
  const relatedAccount = directoryData.accounts[relatedDid];
  entry.querySelector("[data-direction]").textContent = direction;
  entry.querySelector("[data-related-name]").textContent = accountLabel(relatedAccount, relatedDid);
  let relatedHandle = "";
  if (relatedAccount && relatedAccount.handle) relatedHandle = `@${relatedAccount.handle}`;
  entry.querySelector("[data-related-handle]").textContent = relatedHandle;
  entry.querySelector("[data-label]").value = relationship.label;
  entry.querySelector("[data-related-fallback]").textContent = getDirectoryInitials(relatedAccount);
  void loadDirectoryAvatar(relatedDid, entry.querySelector("[data-related-avatar]"), entry.querySelector("[data-related-fallback]"));
  return entry;
}

/** Bildet einen kurzen Avatar-Platzhalter aus Anzeigename oder Handle. @param {object|null} account Gespeicherte Account-Metadaten. @returns {string} Ein oder zwei Anfangsbuchstaben. */
function getDirectoryInitials(account) {
  let source = "";
  if (account && account.displayName) source = account.displayName;
  else if (account && account.handle) source = account.handle;
  if (!source) return "?";
  const words = source.replace(/^@/, "").split(/[\s._-]+/).filter(Boolean);
  let initials = "";
  for (const word of words.slice(0, 2)) initials += word.charAt(0).toUpperCase();
  if (initials) return initials;
  return "?";
}

/** Lädt ein öffentliches Profilbild und stellt bei Netzwerkfehlern den Platzhalter dar. @param {string} did DID des Accounts. @param {HTMLImageElement} image Bildelement in einer Verzeichnis-Karte. @param {HTMLElement} fallback Platzhalter mit Initialen. @returns {Promise<void>} Abschluss der Avatar-Abfrage. */
async function loadDirectoryAvatar(did, image, fallback) {
  const savedAccount = directoryData.accounts[did];
  if (savedAccount && savedAccount.avatar) {
    image.src = savedAccount.avatar;
    image.hidden = false;
    fallback.hidden = true;
    image.addEventListener("error", handleDirectoryAvatarError, { once: true });
    return;
  }
  try {
    let profileRequest = profileRequests.get(did);
    if (!profileRequest) {
      profileRequest = ThreadlineAccountClient.getPublicProfile(did);
      profileRequests.set(did, profileRequest);
    }
    const profile = await profileRequest;
    if (!image.isConnected || !profile.avatar) return;
    image.src = profile.avatar;
    image.hidden = false;
    fallback.hidden = true;
    image.addEventListener("error", handleDirectoryAvatarError, { once: true });
  } catch {
    return;
  }
}

/** Zeigt bei einem nicht ladbaren Avatarbild wieder den Platzhalter. @param {Event} event Fehlerereignis des Bildelements. @returns {void} */
function handleDirectoryAvatarError(event) {
  const image = event.currentTarget;
  image.hidden = true;
  const fallback = image.parentElement.querySelector("[data-avatar-fallback], [data-related-fallback], [data-result-fallback], [data-selected-fallback]");
  if (fallback) fallback.hidden = false;
}

/** Lädt aktuelle Daten und aktualisiert das Verzeichnis. @param {string} openDid DID des geöffnet bleibenden Accounts. @param {string} feedbackMessage Optionale Rückmeldung nach einer Änderung. @returns {Promise<void>} Abschluss des Ladens. */
async function loadDirectory(openDid, feedbackMessage) {
  try {
    directoryData = await ThreadlineAccountClient.getAll();
    renderDirectory(searchInput.value, openDid);
    if (feedbackMessage) {
      showAccountFeedback(openDid, feedbackMessage);
      status.textContent = feedbackMessage;
    }
  } catch {
    status.textContent = "Das Account-Verzeichnis konnte nicht geladen werden.";
  }
}

/** Zeigt eine Meldung innerhalb eines geöffneten Accounts. @param {string} did DID des Accounts. @param {string} message Rückmeldung für die letzte Aktion. @returns {void} */
function showAccountFeedback(did, message) {
  for (const card of accountList.querySelectorAll(".threadline-account-card")) {
    if (card.dataset.did !== did) continue;
    card.querySelector("[data-card-feedback]").textContent = message;
    return;
  }
}

/** Speichert die Notiz des geöffneten Accounts und aktualisiert dessen Übersichtskennzeichen. @param {Element} card Account-Details-Element. @returns {Promise<void>} Abschluss des Speicherns. */
async function saveAccountNote(card) {
  const did = card.dataset.did;
  const account = directoryData.accounts[did];
  const note = card.querySelector("[data-note]").value;
  const feedback = card.querySelector("[data-note-feedback]");
  try {
    directoryData = await ThreadlineAccountClient.saveNote(account, note);
    updateAccountIndicators(card, directoryData.accounts[did]);
    showNoteSavedFeedback(feedback);
  } catch {
    feedback.textContent = "Notiz konnte nicht gespeichert werden.";
    feedback.hidden = false;
  }
}

/** Verarbeitet Änderungen im gespeicherten Accountfilter und in Account-Suchfeldern. @param {InputEvent} event Eingabeereignis eines Suchfelds. @returns {void} */
function handleDirectoryInput(event) {
  if (event.target === searchInput) {
    handleDirectorySearch();
    return;
  }
  if (!(event.target instanceof HTMLInputElement)) return;
  if (!event.target.matches("[data-relationship-search]")) return;
  scheduleRelationshipSearch(event.target);
}

/** Gibt die DID des aktuell geöffneten Account-Eintrags zurück. @returns {string} Geöffnete DID oder leerer String. */
function getOpenAccountDid() {
  for (const card of accountList.querySelectorAll(".threadline-account-card")) {
    if (card.open) return card.dataset.did;
  }
  return "";
}

/** Plant eine öffentliche Account-Suche und verwirft vorherige Ergebnisse. @param {HTMLInputElement} input Suchfeld im Beziehungsformular. @returns {void} */
function scheduleRelationshipSearch(input) {
  const card = input.closest(".threadline-account-card");
  if (!card) return;
  const previousTimer = relationSearchTimers.get(card);
  if (previousTimer) clearTimeout(previousTimer);
  relationSearchTimers.delete(card);
  const generation = (relationSearchGenerations.get(card) || 0) + 1;
  relationSearchGenerations.set(card, generation);
  selectedRelationTargets.delete(card);
  card.querySelector("[data-selected-target]").hidden = true;
  const results = card.querySelector("[data-search-results]");
  results.replaceChildren();
  const query = input.value.trim();
  const searchStatus = card.querySelector("[data-search-status]");
  if (query.length < 2) {
    searchStatus.textContent = "Mindestens zwei Zeichen eingeben.";
    return;
  }
  searchStatus.textContent = "Suche läuft …";
  const timer = window.setTimeout(searchRelationshipTargets, 300, card, query, generation);
  relationSearchTimers.set(card, timer);
}

/** Sucht öffentliche Profile und rendert Treffer nur für die neueste Eingabe. @param {Element} card Account-Details-Element mit Suchfeld. @param {string} query Öffentlicher Suchtext. @param {number} generation Kennung dieser Suche. @returns {Promise<void>} Abschluss der Suche. */
async function searchRelationshipTargets(card, query, generation) {
  try {
    const profiles = await ThreadlineAccountClient.searchPublicProfiles(query, 8);
    if (relationSearchGenerations.get(card) !== generation) return;
    relationSearchProfiles.set(card, profiles);
    const results = card.querySelector("[data-search-results]");
    results.replaceChildren();
    if (profiles.length === 0) {
      card.querySelector("[data-search-status]").textContent = "Keine passenden Accounts gefunden.";
      return;
    }
    card.querySelector("[data-search-status]").textContent = "Account auswählen, um die Beziehung anzulegen.";
    for (let index = 0; index < profiles.length; index++) {
      results.appendChild(renderRelationshipSearchResult(profiles[index], index));
    }
  } catch {
    if (relationSearchGenerations.get(card) !== generation) return;
    card.querySelector("[data-search-status]").textContent = "Account-Suche derzeit nicht verfügbar.";
  }
}

/** Rendert einen Treffer aus der öffentlichen Account-Suche. @param {object} profile Öffentliches Account-Profil. @param {number} index Position im aktuellen Suchergebnis. @returns {Element} Auswählbarer Suchtreffer. */
function renderRelationshipSearchResult(profile, index) {
  const item = cloneDirectoryTemplate("threadline-relationship-search-result-template");
  const button = item.querySelector("button");
  button.dataset.profileIndex = String(index);
  item.querySelector("[data-result-name]").textContent = accountLabel(profile, profile.did);
  item.querySelector("[data-result-handle]").textContent = `@${profile.handle}`;
  const avatar = item.querySelector("[data-result-avatar]");
  const fallback = item.querySelector("[data-result-fallback]");
  fallback.textContent = getDirectoryInitials(profile);
  if (profile.avatar) {
    avatar.src = profile.avatar;
    avatar.hidden = false;
    fallback.hidden = true;
    avatar.addEventListener("error", handleDirectoryAvatarError, { once: true });
  }
  return item;
}

/** Wählt einen Suchtreffer als Ziel und blendet das Formular für die Beziehungsbeschriftung ein. @param {HTMLButtonElement} button Ausgewählter Suchtreffer. @returns {void} */
function selectRelationshipTarget(button) {
  const card = button.closest(".threadline-account-card");
  if (!card) return;
  const profiles = relationSearchProfiles.get(card) || [];
  const profileIndex = Number(button.dataset.profileIndex);
  if (!Number.isInteger(profileIndex) || profileIndex < 0 || profileIndex >= profiles.length) return;
  const profile = profiles[profileIndex];
  const source = directoryData.accounts[card.dataset.did];
  let duplicate = false;
  for (const relationship of directoryData.relationships) {
    if (relationship.fromDid === source.did && relationship.toDid === profile.did) {
      duplicate = true;
      break;
    }
  }
  if (profile.did === source.did) {
    card.querySelector("[data-search-status]").textContent = "Ein Account kann nicht mit sich selbst verknüpft werden.";
    return;
  }
  if (duplicate) {
    card.querySelector("[data-search-status]").textContent = "Diese Beziehung ist bereits gespeichert. Du kannst sie oben bearbeiten.";
    return;
  }
  selectedRelationTargets.set(card, profile);
  card.querySelector("[data-selected-name]").textContent = accountLabel(profile, profile.did);
  card.querySelector("[data-selected-handle]").textContent = `@${profile.handle}`;
  card.querySelector("[data-selected-fallback]").textContent = getDirectoryInitials(profile);
  const avatar = card.querySelector("[data-selected-avatar]");
  const fallback = card.querySelector("[data-selected-fallback]");
  avatar.hidden = true;
  fallback.hidden = false;
  if (profile.avatar) {
    avatar.src = profile.avatar;
    avatar.hidden = false;
    fallback.hidden = true;
    avatar.addEventListener("error", handleDirectoryAvatarError, { once: true });
  }
  card.querySelector("[data-selected-target]").hidden = false;
  card.querySelector("[data-new-relationship-label]").focus();
}

/** Speichert eine neue Beziehung vom geöffneten Account zum gewählten Suchtreffer. @param {Element} card Account-Details-Element. @returns {Promise<void>} Abschluss des Speicherns. */
async function saveNewRelationship(card) {
  const source = directoryData.accounts[card.dataset.did];
  const target = selectedRelationTargets.get(card);
  const label = card.querySelector("[data-new-relationship-label]").value.trim();
  if (!target) {
    card.querySelector("[data-search-status]").textContent = "Bitte wähle zuerst einen Account aus der Suche.";
    return;
  }
  try {
    directoryData = await ThreadlineAccountClient.saveRelationship(source, target, label);
    await loadDirectory(source.did, "Beziehung gespeichert.");
  } catch {
    card.querySelector("[data-card-feedback]").textContent = "Beziehung konnte nicht gespeichert werden.";
  }
}

/** Speichert eine bearbeitete Beziehung und erhält den aktuell geöffneten Account. @param {Element} entry Beziehungseintrag. @returns {Promise<void>} Abschluss des Speicherns. */
async function saveRelationshipLabel(entry) {
  const relationship = findRelationship(entry.dataset.relationshipId);
  if (!relationship) return;
  const source = directoryData.accounts[relationship.fromDid];
  const target = directoryData.accounts[relationship.toDid];
  const label = entry.querySelector("[data-label]").value.trim();
  const accountCard = entry.closest(".threadline-account-card");
  try {
    directoryData = await ThreadlineAccountClient.saveRelationship(source, target, label);
    await loadDirectory(accountCard.dataset.did, "Beziehungstext gespeichert.");
  } catch {
    accountCard.querySelector("[data-card-feedback]").textContent = "Beziehungstext konnte nicht gespeichert werden.";
  }
}

/** Sucht eine gespeicherte Beziehung anhand ihrer stabilen ID. @param {string} id Beziehungs-ID. @returns {object|null} Beziehung oder null. */
function findRelationship(id) {
  for (const relationship of directoryData.relationships) {
    if (relationship.id === id) return relationship;
  }
  return null;
}

/** Löscht eine Beziehung nach Bestätigung und lässt den bearbeiteten Account geöffnet. @param {Element} entry Beziehungseintrag. @returns {Promise<void>} Abschluss des Löschens. */
async function deleteRelationship(entry) {
  if (!window.confirm("Diese Beziehung löschen?")) return;
  const accountCard = entry.closest(".threadline-account-card");
  const openDid = accountCard.dataset.did;
  try {
    directoryData = await ThreadlineAccountClient.removeRelationship(entry.dataset.relationshipId);
    await loadDirectory(openDid, "Beziehung gelöscht.");
  } catch {
    accountCard.querySelector("[data-card-feedback]").textContent = "Beziehung konnte nicht gelöscht werden.";
  }
}

/** Löscht einen Account und seine Beziehungen nach ausdrücklicher Bestätigung. @param {Element} card Account-Details-Element. @returns {Promise<void>} Abschluss der Löschung. */
async function deleteAccount(card) {
  const did = card.dataset.did;
  const account = directoryData.accounts[did];
  const name = accountLabel(account, did);
  if (!window.confirm(`Account ${name} und alle zugehörigen Beziehungen löschen?`)) return;
  try {
    directoryData = await ThreadlineAccountClient.removeAccount(did);
    renderDirectory(searchInput.value);
    status.textContent = `${name} und die zugehörigen Beziehungen wurden gelöscht.`;
  } catch {
    card.querySelector("[data-card-feedback]").textContent = "Account konnte nicht gelöscht werden.";
  }
}

/** Exportiert die lokale Sammlung als JSON-Datei. Keine Parameter. @returns {Promise<void>} Abschluss des Downloads. */
async function exportDirectory() {
  const data = await ThreadlineAccountClient.getAll();
  const networkLayout = await ThreadlineAccountClient.getNetworkLayout();
  const exportData = {
    format: "threadline-account-directory",
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    accounts: data.accounts,
    relationships: data.relationships,
    bubbles: data.bubbles,
    networkLayout,
  };
  const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: "application/json" });
  const objectUrl = URL.createObjectURL(blob);
  const download = document.createElement("a");
  download.href = objectUrl;
  download.download = `threadline-account-directory-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(download);
  download.click();
  download.remove();
  URL.revokeObjectURL(objectUrl);
  status.textContent = "JSON-Export erstellt.";
}

/** Liest und validiert eine JSON-Datei und öffnet die Auswahl für den Importmodus. @param {Event} event Änderungsereignis des Datei-Eingabefeldes. @returns {Promise<void>} Abschluss des Einlesens. */
async function importDirectory(event) {
  if (!(event.target instanceof HTMLInputElement)) return;
  if (event.target !== page.querySelector("[data-import]")) return;
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    if (!parsed || typeof parsed !== "object" || !parsed.accounts || !Array.isArray(parsed.relationships)) {
      throw new Error("Ungültiges Dateiformat");
    }
    pendingImportData = parsed;
    pendingImportFileName = file.name;
    page.querySelector("[data-import-file]").textContent = `Datei: ${file.name}`;
    page.querySelector("[data-import-feedback]").textContent = "";
    page.querySelector('[name="threadline-import-mode"][value="merge"]').checked = true;
    page.querySelector("[data-import-dialog]").showModal();
  } catch {
    status.textContent = "JSON-Datei konnte nicht importiert werden. Bitte eine Threadline-Exportdatei auswählen.";
  }
}

/** Führt den ausgewählten Importmodus aus und aktualisiert das Verzeichnis. Keine Parameter. @returns {Promise<void>} Abschluss des Imports. */
async function confirmDirectoryImport() {
  if (!pendingImportData) return;
  const dialog = page.querySelector("[data-import-dialog]");
  const modeInput = dialog.querySelector('[name="threadline-import-mode"]:checked');
  let mode = "merge";
  if (modeInput && modeInput.value === "replace") mode = "replace";
  if (mode === "replace") {
    const confirmed = window.confirm("Alle bisherigen Accounts, Notizen, Beziehungen, Bubbles und die gespeicherte Netzwerkansicht werden gelöscht und durch die Importdatei ersetzt. Fortfahren?");
    if (!confirmed) return;
  }
  try {
    directoryData = await ThreadlineAccountClient.importData(pendingImportData, mode);
    dialog.close();
    renderDirectory(searchInput.value);
    if (mode === "replace") {
      status.textContent = `Die gespeicherten Daten wurden durch „${pendingImportFileName}“ ersetzt.`;
    } else {
      status.textContent = `Die Daten aus „${pendingImportFileName}“ wurden zusammengeführt.`;
    }
    pendingImportData = null;
    pendingImportFileName = "";
  } catch {
    page.querySelector("[data-import-feedback]").textContent = "JSON-Datei konnte nicht importiert werden. Bitte eine Threadline-Exportdatei auswählen.";
  }
}

/** Verwirft die eingelesene Importdatei und schließt die Modusauswahl. Keine Parameter. @returns {void} */
function cancelDirectoryImport() {
  pendingImportData = null;
  pendingImportFileName = "";
  page.querySelector("[data-import-dialog]").close();
}

/** Verarbeitet Aktionen auf Account-Karten, Suchtreffern und ihren Beziehungen. @param {MouseEvent} event Klickereignis innerhalb des Verzeichnisses. @returns {void} */
function handleDirectoryClick(event) {
  if (!(event.target instanceof Element)) return;
  const resultButton = event.target.closest("button.threadline-account-result");
  if (resultButton) {
    selectRelationshipTarget(resultButton);
    return;
  }
  const button = event.target.closest("button[data-action]");
  if (!button) return;
  if (button.dataset.action === "cancel-import") {
    cancelDirectoryImport();
    return;
  }
  if (button.dataset.action === "confirm-import") {
    void confirmDirectoryImport();
    return;
  }
  const accountCard = button.closest(".threadline-account-card");
  const relationshipEntry = button.closest(".threadline-relationship-entry");
  if (button.dataset.action === "export") void exportDirectory();
  if (accountCard && button.dataset.action === "save-note") void saveAccountNote(accountCard);
  if (accountCard && button.dataset.action === "save-new-relationship") void saveNewRelationship(accountCard);
  if (accountCard && button.dataset.action === "remove-account") void deleteAccount(accountCard);
  if (relationshipEntry && button.dataset.action === "save-relationship") void saveRelationshipLabel(relationshipEntry);
  if (relationshipEntry && button.dataset.action === "remove-relationship") void deleteRelationship(relationshipEntry);
}

/** Verarbeitet die Auswahl einer JSON-Importdatei. @param {Event} event Dateiänderungsereignis. @returns {void} */
function handleDirectoryChange(event) {
  if (event.target instanceof HTMLInputElement && event.target.matches("[data-import]")) void importDirectory(event);
}

/** Aktualisiert das Verzeichnis nach jeder Änderung des Filters für gespeicherte Accounts. @returns {void} */
function handleDirectorySearch() {
  renderDirectory(searchInput.value, getOpenAccountDid());
}

/** Löscht ausstehende Account-Suchen, bevor die Liste neu gerendert wird. Keine Parameter. @returns {void} */
function clearPendingRelationSearches() {
  for (const timer of relationSearchTimers.values()) clearTimeout(timer);
  relationSearchTimers.clear();
  relationSearchGenerations.clear();
}

/** Verbindet Suche, Aktionen und JSON-Import und lädt die gespeicherten Accounts. Keine Parameter. @returns {void} */
function initializeDirectory() {
  page.addEventListener("click", handleDirectoryClick);
  page.addEventListener("change", handleDirectoryChange);
  page.addEventListener("input", handleDirectoryInput);
  page.querySelector("[data-import-dialog]").addEventListener("cancel", cancelDirectoryImport);
  void loadDirectory("", "");
}

initializeDirectory();
