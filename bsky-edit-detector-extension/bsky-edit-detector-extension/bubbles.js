"use strict";

const bubblesPageTemplate = document.querySelector("#threadline-bubbles-page-template");
document.body.appendChild(bubblesPageTemplate.content.cloneNode(true));

const bubblesPage = document.querySelector(".threadline-bubbles");
const bubblesList = bubblesPage.querySelector("[data-list]");
const bubblesStatus = bubblesPage.querySelector("[data-status]");
let bubblesData = { accounts: {}, relationships: [], bubbles: [] };
const bubbleSearchTimers = new WeakMap();
const bubbleSearchGenerations = new WeakMap();
const bubbleAvatarCache = new Map();

/** Klont ein wiederverwendbares Bubble-Template anhand seiner Dokument-ID. @param {string} templateId ID des Templates. @returns {Element} Geklonter Template-Inhalt. */
function cloneBubbleTemplate(templateId) {
  const template = document.getElementById(templateId);
  if (!(template instanceof HTMLTemplateElement)) throw new Error(`Vorlage fehlt: ${templateId}`);
  return template.content.firstElementChild.cloneNode(true);
}

/** Ermittelt eine kompakte Beschriftung aus Profilname, Handle oder DID. @param {object} account Gespeicherter Account. @returns {string} Sichtbarer Anzeigename. */
function getBubbleAccountName(account) {
  if (account.displayName) return account.displayName;
  if (account.handle) return `@${account.handle}`;
  return account.did;
}

/** Bildet Initialen für Avatar-Platzhalter aus Name oder Handle. @param {object} account Account-Metadaten. @returns {string} Ein oder zwei Initialen. */
function getBubbleInitials(account) {
  let value = account.displayName;
  if (!value) value = account.handle;
  if (!value) value = account.did;
  const words = value.replace(/^@/, "").split(/[\s._-]+/).filter(Boolean);
  let initials = "";
  for (const word of words.slice(0, 2)) initials += word.charAt(0).toUpperCase();
  if (initials) return initials;
  return "?";
}

/** Sortiert Bubbles alphabetisch nach ihrem Namen. @param {object} first Erste Bubble. @param {object} second Zweite Bubble. @returns {number} Vergleichswert für Array.sort. */
function compareBubbles(first, second) {
  return first.name.localeCompare(second.name, "de", { sensitivity: "base" });
}

/** Sortiert Accounts alphabetisch nach ihrer sichtbaren Profilbezeichnung. @param {object} first Erster Account. @param {object} second Zweiter Account. @returns {number} Vergleichswert für Array.sort. */
function compareBubbleAccounts(first, second) {
  return getBubbleAccountName(first).localeCompare(getBubbleAccountName(second), "de", { sensitivity: "base" });
}

/** Zeigt eine sichere Profilavatar-URL oder einen Initialenplatzhalter an. @param {HTMLElement} row Personeneintrag. @param {object} account Profilmetadaten. @returns {void} */
function setBubblePerson(row, account) {
  row.dataset.did = account.did;
  row.querySelector("[data-name]").textContent = getBubbleAccountName(account);
  let handle = account.did;
  if (account.handle) handle = `@${account.handle}`;
  row.querySelector("[data-handle]").textContent = handle;
  row.querySelector("[data-fallback]").textContent = getBubbleInitials(account);
  const image = row.querySelector("[data-avatar]");
  if (account.avatar) {
    image.src = account.avatar;
    image.hidden = false;
    row.querySelector("[data-fallback]").hidden = true;
    image.addEventListener("error", () => {
      image.hidden = true;
      row.querySelector("[data-fallback]").hidden = false;
    }, { once: true });
  }
  row.draggable = true;
}

/** Lädt ein öffentliches Avatarbild nach und aktualisiert passende sichtbare Einträge. @param {object} account Gespeicherte Account-Metadaten. @returns {Promise<void>} Abschluss der Profilabfrage. */
async function loadBubbleAvatar(account) {
  const avatar = await getBubbleAvatar(account);
  if (!avatar) return;
  for (const row of bubblesPage.querySelectorAll(`[data-did="${CSS.escape(account.did)}"]`)) setBubblePerson(row, account);
}

/** Sucht gespeicherte Bubble anhand ihrer ID. @param {string} bubbleId Stabile Bubble-ID. @returns {object|null} Gefundene Bubble oder null. */
function findBubble(bubbleId) {
  for (const bubble of bubblesData.bubbles) {
    if (bubble.id === bubbleId) return bubble;
  }
  return null;
}

/** Rendert die Liste mit Bubble-Karten und erhält den geöffneten Editor. @param {string} openBubbleId ID der geöffnet bleibenden Bubble. @returns {void} */
function renderBubbles(openBubbleId) {
  bubblesList.replaceChildren();
  const sortedBubbles = bubblesData.bubbles.slice().sort(compareBubbles);
  bubblesPage.querySelector("[data-empty]").hidden = sortedBubbles.length > 0;
  for (const bubble of sortedBubbles) {
    const card = cloneBubbleTemplate("threadline-bubble-card-template");
    card.dataset.bubbleId = bubble.id;
    if (bubble.id === openBubbleId) card.open = true;
    card.querySelector("[data-summary-name]").textContent = bubble.name;
    card.querySelector("[data-name]").value = bubble.name;
    card.querySelector("[data-summary-count]").textContent = `${bubble.memberDids.length} Accounts`;
    bubblesList.appendChild(card);
    renderBubbleMembers(card, bubble);
    void loadSummaryAvatars(card, bubble);
  }
}

/** Rendert Mitglieder einer Bubble samt Avatar und Entfernen-Schaltfläche. @param {HTMLElement} card Bubble-Karte. @param {object} bubble Bubble-Datensatz. @returns {void} */
function renderBubbleMembers(card, bubble) {
  const memberList = card.querySelector("[data-members]");
  memberList.replaceChildren();
  const members = [];
  for (const did of bubble.memberDids) {
    const account = bubblesData.accounts[did];
    if (account) members.push(account);
    else members.push({ did, handle: did, displayName: "" });
  }
  members.sort(compareBubbleAccounts);
  for (const account of members) {
    const row = cloneBubbleTemplate("threadline-bubble-member-template");
    setBubblePerson(row, account);
    memberList.appendChild(row);
    void loadBubbleAvatar(account);
  }
}

/** Lädt die ersten Avatare für die kompakte Bubble-Zusammenfassung. @param {HTMLElement} card Bubble-Karte. @param {object} bubble Bubble-Datensatz. @returns {Promise<void>} Abschluss der Avatar-Abfragen. */
async function loadSummaryAvatars(card, bubble) {
  const target = card.querySelector("[data-summary-avatars]");
  for (const did of bubble.memberDids.slice(0, 5)) {
    const account = bubblesData.accounts[did];
    if (!account) continue;
    const avatar = account.avatar || await getBubbleAvatar(account);
    let avatarElement;
    if (avatar) {
      avatarElement = document.createElement("img");
      avatarElement.src = avatar;
      avatarElement.alt = "";
    } else {
      avatarElement = document.createElement("span");
      avatarElement.textContent = getBubbleInitials(account);
    }
    avatarElement.title = getBubbleAccountName(account);
    target.appendChild(avatarElement);
  }
}

/** Lädt und puffert eine öffentliche Avatar-URL. @param {object} account Account-Metadaten. @returns {Promise<string>} Avataradresse oder leerer String. */
async function getBubbleAvatar(account) {
  if (account.avatar) return account.avatar;
  if (bubbleAvatarCache.has(account.did)) return bubbleAvatarCache.get(account.did);
  const avatarPromise = ThreadlineAccountClient.getPublicProfile(account.did)
    .then((profile) => {
      if (profile.avatar) account.avatar = profile.avatar;
      return profile.avatar;
    })
    .catch(() => {
      bubbleAvatarCache.delete(account.did);
      return "";
    });
  bubbleAvatarCache.set(account.did, avatarPromise);
  return avatarPromise;
}

/** Erstellt eine Bubble mit stabiler ID und öffnet direkt deren Mitgliederpflege. @param {SubmitEvent} event Formularereignis. @returns {Promise<void>} Abschluss des Speicherns. */
async function createBubble(event) {
  event.preventDefault();
  const nameInput = bubblesPage.querySelector("[data-new-name]");
  const name = nameInput.value.trim();
  if (!name) return;
  const bubble = { id: crypto.randomUUID().replace(/-/g, ""), name, memberDids: [] };
  try {
    bubblesData = await ThreadlineAccountClient.saveBubble(bubble, []);
    nameInput.value = "";
    renderBubbles(bubble.id);
    bubblesStatus.textContent = `Bubble „${name}“ erstellt.`;
  } catch {
    bubblesStatus.textContent = "Die Bubble konnte nicht gespeichert werden.";
  }
}

/** Speichert Umbenennung oder geänderte Mitgliedschaft einer Bubble. @param {object} bubble Bubble-Datensatz. @param {Array<object>} profiles Öffentliche Profile neu hinzugefügter Accounts. @param {string} message Erfolgsrückmeldung. @returns {Promise<void>} Abschluss des Speicherns. */
async function persistBubble(bubble, profiles, message) {
  try {
    bubblesData = await ThreadlineAccountClient.saveBubble(bubble, profiles);
    renderBubbles(bubble.id);
    bubblesStatus.textContent = message;
  } catch {
    bubblesStatus.textContent = "Die Bubble konnte nicht gespeichert werden.";
  }
}

/** Fügt einen Account einer Bubble hinzu, ohne andere Mitgliedschaften zu verändern. @param {HTMLElement} card Karte der Ziel-Bubble. @param {object} profile Öffentliches Account-Profil. @returns {Promise<void>} Abschluss des Speicherns. */
async function addProfileToBubble(card, profile) {
  const bubble = findBubble(card.dataset.bubbleId);
  if (!bubble || bubble.memberDids.includes(profile.did)) return;
  const updatedBubble = { ...bubble, memberDids: bubble.memberDids.concat(profile.did) };
  await persistBubble(updatedBubble, [profile], `Account zu „${bubble.name}“ hinzugefügt.`);
}

/** Entfernt einen Account nur aus der ausgewählten Bubble. @param {HTMLElement} card Bubble-Karte. @param {string} did DID des Mitglieds. @returns {Promise<void>} Abschluss des Speicherns. */
async function removeBubbleMember(card, did) {
  const bubble = findBubble(card.dataset.bubbleId);
  if (!bubble) return;
  const updatedBubble = { ...bubble, memberDids: bubble.memberDids.filter((memberDid) => memberDid !== did) };
  await persistBubble(updatedBubble, [], `Account aus „${bubble.name}“ entfernt.`);
}

/** Speichert einen geänderten BubbNamen. @param {HTMLElement} card Bubble-Karte. @returns {Promise<void>} Abschluss des Speicherns. */
async function saveBubbleName(card) {
  const bubble = findBubble(card.dataset.bubbleId);
  const name = card.querySelector("[data-name]").value.trim();
  if (!bubble || !name) {
    bubblesStatus.textContent = "Bitte gib einen Bubble-Namen ein.";
    return;
  }
  await persistBubble({ ...bubble, name }, [], `Bubble in „${name}“ umbenannt.`);
}

/** Löscht eine Bubble nach ausdrücklicher Bestätigung, ohne ihre Accounts zu löschen. @param {HTMLElement} card Bubble-Karte. @returns {Promise<void>} Abschluss des Löschens. */
async function deleteBubble(card) {
  const bubble = findBubble(card.dataset.bubbleId);
  if (!bubble || !window.confirm(`Bubble „${bubble.name}“ löschen? Accounts und Beziehungen bleiben erhalten.`)) return;
  try {
    bubblesData = await ThreadlineAccountClient.removeBubble(bubble.id);
    renderBubbles("");
    bubblesStatus.textContent = `Bubble „${bubble.name}“ gelöscht.`;
  } catch {
    bubblesStatus.textContent = "Die Bubble konnte nicht gelöscht werden.";
  }
}

/** Rendert Account-Suchergebnisse innerhalb der bearbeiteten Bubble. @param {HTMLElement} card Bubble-Karte. @param {Array<object>} profiles Öffentliche Profiltreffer. @returns {void} */
function renderBubbleResults(card, profiles) {
  const results = card.querySelector("[data-results]");
  results.replaceChildren();
  const bubble = findBubble(card.dataset.bubbleId);
  if (!bubble) return;
  for (const profile of profiles) {
    if (bubble.memberDids.includes(profile.did)) continue;
    const row = cloneBubbleTemplate("threadline-bubble-result-template");
    setBubblePerson(row, profile);
    results.appendChild(row);
  }
}

/** Sucht verzögert öffentliche Profile für die offene Bubble-Karte. @param {HTMLElement} card Bubble-Karte. @param {HTMLInputElement} input Suchfeld. @returns {void} */
function searchBubbleAccounts(card, input) {
  const previousTimer = bubbleSearchTimers.get(input);
  if (previousTimer) clearTimeout(previousTimer);
  const query = input.value.trim();
  const status = card.querySelector("[data-search-status]");
  const results = card.querySelector("[data-results]");
  results.replaceChildren();
  if (query.length < 2) {
    status.textContent = "Mindestens zwei Zeichen eingeben.";
    return;
  }
  let generation = bubbleSearchGenerations.get(input) || 0;
  generation++;
  bubbleSearchGenerations.set(input, generation);
  status.textContent = "Accounts werden gesucht …";
  const timer = window.setTimeout(async () => {
    try {
      const profiles = await ThreadlineAccountClient.searchPublicProfiles(query, 8);
      if (bubbleSearchGenerations.get(input) !== generation) return;
      renderBubbleResults(card, profiles);
      if (profiles.length > 0) status.textContent = `${profiles.length} Accounts gefunden.`;
      else status.textContent = "Keine passenden Accounts gefunden.";
    } catch {
      if (bubbleSearchGenerations.get(input) === generation) status.textContent = "Die Account-Suche ist gerade nicht verfügbar.";
    }
  }, 250);
  bubbleSearchTimers.set(input, timer);
}

/** Extrahiert ein Account-Profil aus einer Ziehbewegung. @param {DataTransfer} transfer Browser-Ziehdatentransfer. @returns {object|null} Profil aus der Seite oder null. */
function getDraggedBubbleProfile(transfer) {
  try {
    const profile = JSON.parse(transfer.getData("application/x-threadline-account"));
    if (!profile || typeof profile.did !== "string") return null;
    return profile;
  } catch {
    return null;
  }
}

/** Verarbeitet Aktionen und Drag-and-Drop innerhalb der Bubble-Pflege. @param {Event} event DOM-Ereignis. @returns {void} */
function handleBubblePageEvent(event) {
  if (!(event.target instanceof Element)) return;
  const card = event.target.closest(".threadline-bubble-card");
  if (event.type === "click") {
    const button = event.target.closest("button[data-action]");
    if (!button || !card) return;
    if (button.dataset.action === "save-name") void saveBubbleName(card);
    if (button.dataset.action === "delete") void deleteBubble(card);
    if (button.dataset.action === "remove-member") void removeBubbleMember(card, button.closest("[data-did]").dataset.did);
    if (button.dataset.action === "add-member") {
      const result = button.closest("[data-did]");
      const savedProfile = bubblesData.accounts[result.dataset.did] || {};
      const profile = { ...savedProfile, did: result.dataset.did };
      if (!profile.handle) profile.handle = result.querySelector("[data-handle]").textContent.replace(/^@/, "");
      profile.displayName = result.querySelector("[data-name]").textContent;
      const avatar = result.querySelector("[data-avatar]");
      if (!avatar.hidden) profile.avatar = avatar.src;
      void addProfileToBubble(card, profile);
    }
  }
  if (event.type === "input") {
    const input = event.target.closest("input[data-search]");
    if (input && card) searchBubbleAccounts(card, input);
  }
  if (event.type === "dragstart") {
    const person = event.target.closest("[data-did][draggable='true']");
    if (!person) return;
    const did = person.dataset.did;
    let profile = bubblesData.accounts[did];
    if (!profile) {
      profile = { did };
      const row = event.target.closest("[data-did]");
      if (row) {
        profile.handle = row.querySelector("[data-handle]").textContent.replace(/^@/, "");
        profile.displayName = row.querySelector("[data-name]").textContent;
        const avatar = row.querySelector("[data-avatar]");
        if (!avatar.hidden) profile.avatar = avatar.src;
      }
    }
    event.dataTransfer.setData("application/x-threadline-account", JSON.stringify(profile));
    event.dataTransfer.effectAllowed = "copy";
  }
  if (event.type === "dragover" && card) {
    event.preventDefault();
    card.classList.add("is-drop-target");
  }
  if (event.type === "dragleave" && card && !card.contains(event.relatedTarget)) card.classList.remove("is-drop-target");
  if (event.type === "drop" && card) {
    event.preventDefault();
    card.classList.remove("is-drop-target");
    const profile = getDraggedBubbleProfile(event.dataTransfer);
    if (profile) void addProfileToBubble(card, profile);
  }
}

/** Lädt die Account-Datenbank und zeigt die gespeicherten Bubbles. @returns {Promise<void>} Abschluss des Seitenaufbaus. */
async function loadBubbles() {
  try {
    bubblesData = await ThreadlineAccountClient.getAll();
    if (!Array.isArray(bubblesData.bubbles)) bubblesData.bubbles = [];
    renderBubbles("");
  } catch {
    bubblesStatus.textContent = "Die Bubbles konnten nicht geladen werden.";
  }
}

/** Registriert Bubble-Verwaltung und startet den initialen Datenabruf. Keine Parameter. @returns {void} */
function initializeBubbles() {
  bubblesPage.querySelector("[data-create-form]").addEventListener("submit", createBubble);
  bubblesPage.addEventListener("click", handleBubblePageEvent);
  bubblesPage.addEventListener("input", handleBubblePageEvent);
  bubblesPage.addEventListener("dragstart", handleBubblePageEvent);
  bubblesPage.addEventListener("dragover", handleBubblePageEvent);
  bubblesPage.addEventListener("dragleave", handleBubblePageEvent);
  bubblesPage.addEventListener("drop", handleBubblePageEvent);
  void loadBubbles();
}

initializeBubbles();
