"use strict";

/** Fügt Avatar-Aktionen für persönliche Account-Notizen und Beziehungen hinzu. */
const ThreadlineAccountUI = (() => {
  const API_BASE = "https://public.api.bsky.app/xrpc";
  const PROFILE_LINK_SELECTOR = 'a[href*="/profile/"]:not([href*="/post/"])';
  const templatesTask = loadTemplates();
  let activeProfile = null;
  let selectedProfile = null;
  let relationSearchProfiles = [];
  let searchTimer = null;
  let searchGeneration = 0;
  let pendingSearchQuery = "";
  let pendingSearchGeneration = 0;
  let dialog = null;
  let preview = null;
  let previewCloseTimer = null;
  let previewGeneration = 0;
  const noteFeedbackTimers = new WeakMap();

  /** Zeigt eine Speicherbestätigung zehn Sekunden lang und startet den Timer neu. @param {HTMLElement} feedback Meldungsfeld des Notizdialogs. @returns {void} */
  function showNoteSavedFeedback(feedback) {
    const previousTimer = noteFeedbackTimers.get(feedback);
    if (previousTimer) clearTimeout(previousTimer);
    feedback.textContent = "Notiz gespeichert.";
    feedback.hidden = false;
    const timer = window.setTimeout(clearNoteSavedFeedback, 10000, feedback);
    noteFeedbackTimers.set(feedback, timer);
  }

  /** Entfernt eine abgelaufene Speicherbestätigung, sofern sie noch aktuell ist. @param {HTMLElement} feedback Meldungsfeld des Notizdialogs. @returns {void} */
  function clearNoteSavedFeedback(feedback) {
    if (feedback.textContent === "Notiz gespeichert.") {
      feedback.textContent = "";
      feedback.hidden = true;
    }
    noteFeedbackTimers.delete(feedback);
  }

  /** Lädt die statischen Popup-Templates aus der Erweiterung. Keine Parameter. @returns {Promise<Document>} Geparstes Dokument mit Account-Templates. */
  async function loadTemplates() {
    const templateUrl = chrome.runtime.getURL("account-templates.html");
    const response = await fetch(templateUrl);
    if (!response.ok) throw new Error("Account-Vorlagen konnten nicht geladen werden.");
    const markup = await response.text();
    const parser = new DOMParser();
    return parser.parseFromString(markup, "text/html");
  }

  /** Klont ein Account-Template anhand seiner Kennung. @param {string} templateId ID des Templates. @returns {Element} Geklonter Template-Inhalt. */
  async function cloneTemplate(templateId) {
    const templates = await templatesTask;
    const template = templates.querySelector(`#${templateId}`);
    if (!(template instanceof HTMLTemplateElement)) throw new Error(`Account-Vorlage fehlt: ${templateId}`);
    return template.content.firstElementChild.cloneNode(true);
  }

  /** Extrahiert den Actor-Bezeichner aus einem Profil-Link. @param {HTMLAnchorElement} link Profil-Link aus der Seite. @returns {string|null} Handle oder DID aus dem URL-Pfad. */
  function getActorFromLink(link) {
    let url;
    try {
      url = new URL(link.href, location.origin);
    } catch {
      return null;
    }
    const match = url.pathname.match(/^\/profile\/([^/?#]+)/);
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }

  /** Akzeptiert ausschließlich HTTPS-Adressen als Bildquelle für Suchtreffer. @param {unknown} value Öffentliche Avatar-Adresse aus dem Profil. @returns {string} Sichere Bildadresse oder leerer String. */
  function getSafeAvatarUrl(value) {
    if (typeof value !== "string") return "";
    try {
      const url = new URL(value);
      if (url.protocol !== "https:") return "";
      return url.href;
    } catch {
      return "";
    }
  }

  /** Lädt öffentlich sichtbare Profildaten über den gemeinsamen Profil-Client. @param {string} actor Handle oder DID. @returns {Promise<object>} Öffentliches Profil mit Avataradresse. */
  function getProfile(actor) {
    return ThreadlineAccountClient.getPublicProfile(actor);
  }

  /** Fügt eine profilbezogene Aktion-Schaltfläche aus dem Template ein. @param {Element} group Schaltflächengruppe des Avatars. @param {string} action Interne Aktion. @param {string} label Zugängliche Beschriftung. @param {string} symbol Kurzes sichtbares Zeichen. @returns {Promise<void>} Abschluss des Klonens. */
  async function appendAvatarButton(group, action, label, symbol) {
    const button = await cloneTemplate("threadline-account-button-template");
    button.dataset.accountAction = action;
    button.setAttribute("aria-label", label);
    if (action === "bubble") {
      const icon = await cloneTemplate("threadline-account-bubble-icon-template");
      button.appendChild(icon);
    } else {
      button.textContent = symbol;
    }
    button.addEventListener("pointerenter", handleAvatarPreviewEnter);
    button.addEventListener("pointerleave", handleAvatarPreviewLeave);
    button.addEventListener("focus", handleAvatarPreviewEnter);
    button.addEventListener("blur", handleAvatarPreviewLeave);
    group.appendChild(button);
  }

  /** Öffnet beim Betreten oder Fokussieren die Vorschau der Notiz, Beziehungen oder Bubble-Mitgliedschaften. @param {Event} event Pointer- oder Fokusereignis des Aktionsbuttons. @returns {void} */
  function handleAvatarPreviewEnter(event) {
    const button = event.currentTarget;
    const action = button.dataset.accountAction;
    if (action !== "note" && action !== "relationship" && action !== "bubble") return;
    clearTimeout(previewCloseTimer);
    previewGeneration++;
    const generation = previewGeneration;
    void openAvatarPreview(button, action, generation).catch(reportAccountUiError);
  }

  /** Verzögert das Schließen der Vorschau, damit der Pointer in die Vorschau wechseln kann. @param {Event} event Pointer- oder Fokusereignis des Aktionsbuttons. @returns {void} */
  function handleAvatarPreviewLeave(event) {
    if (preview && preview.contains(event.relatedTarget)) return;
    schedulePreviewClose();
  }

  /** Öffnet die passende Vorschau und blendet veraltete asynchrone Antworten aus. @param {HTMLButtonElement} button Aktionsbutton am Avatar. @param {string} action Notiz-, Beziehungs- oder Bubble-Aktion. @param {number} generation Aktuelle Vorschauanforderung. @returns {Promise<void>} Abschluss des Renderns. */
  async function openAvatarPreview(button, action, generation) {
    const profile = await getProfile(button.closest(".threadline-account-actions").dataset.actor);
    const nextPreview = await cloneTemplate("threadline-account-preview-template");
    if (generation !== previewGeneration) return;
    nextPreview.classList.add("threadline-account-ui");
    nextPreview.addEventListener("pointerenter", handlePreviewPointerEnter);
    nextPreview.addEventListener("pointerleave", handlePreviewPointerLeave);
    if (action === "note") await renderNotePreview(nextPreview, profile);
    if (action === "relationship") await renderRelationshipPreview(nextPreview, profile);
    if (action === "bubble") await renderBubblePreview(nextPreview, profile);
    if (generation !== previewGeneration) return;
    if (preview) preview.remove();
    preview = nextPreview;
    document.body.appendChild(preview);
    positionPreview(button, preview);
  }

  /** Zeigt ausschließlich die gespeicherte Notiz für den gewählten Account. @param {HTMLElement} target Vorschaucontainer. @param {object} profile Account-Profil. @returns {Promise<void>} Abschluss des Lesens und Renderns. */
  async function renderNotePreview(target, profile) {
    const data = await ThreadlineAccountClient.getAll();
    const account = data.accounts[profile.did];
    const note = target.querySelector("[data-preview-note]");
    target.querySelector("[data-preview-relationships]").hidden = true;
    target.querySelector("[data-preview-bubbles]").hidden = true;
    target.querySelector("[data-preview-empty]").hidden = true;
    target.querySelector("[data-preview-bubble-empty]").hidden = true;
    if (account && account.note) note.textContent = account.note;
    else note.textContent = "Keine Notiz gespeichert.";
  }

  /** Zeigt ausschließlich die Bubble-Mitgliedschaften des gewählten Accounts. @param {HTMLElement} target Vorschaucontainer. @param {object} profile Geöffneter Account. @returns {Promise<void>} Abschluss des Lesens und Renderns. */
  async function renderBubblePreview(target, profile) {
    const data = await ThreadlineAccountClient.getAll();
    const bubbles = (data.bubbles || []).filter((bubble) => bubble.memberDids.includes(profile.did));
    const list = target.querySelector("[data-preview-bubbles]");
    const empty = target.querySelector("[data-preview-bubble-empty]");
    target.querySelector("[data-preview-note]").hidden = true;
    target.querySelector("[data-preview-relationships]").hidden = true;
    target.querySelector("[data-preview-empty]").hidden = true;
    list.replaceChildren();
    for (const bubble of bubbles) {
      const item = await cloneTemplate("threadline-account-preview-bubble-template");
      item.textContent = bubble.name;
      list.appendChild(item);
    }
    list.hidden = bubbles.length === 0;
    empty.hidden = bubbles.length > 0;
  }

  /** Rendert Beziehungen mit Avatar, Name und Handle; persönliche Notizen erscheinen nur in der Vorschau des jeweiligen Accounts. @param {HTMLElement} target Vorschaucontainer. @param {object} profile Geöffneter Account. @returns {Promise<void>} Abschluss des Renderns. */
  async function renderRelationshipPreview(target, profile) {
    const data = await ThreadlineAccountClient.getAll();
    const relationships = [];
    for (const relationship of data.relationships) {
      if (relationship.fromDid === profile.did || relationship.toDid === profile.did) relationships.push(relationship);
    }
    const list = target.querySelector("[data-preview-relationships]");
    const empty = target.querySelector("[data-preview-empty]");
    for (const relationship of relationships) {
      const relatedProfile = await loadRelationshipProfile(relationship, profile, data.accounts);
      const relatedDid = relatedProfile.did;
      const item = await cloneTemplate("threadline-account-preview-relationship-template");
      setRelationshipAvatar(item.querySelector("[data-avatar]"), item.querySelector("[data-avatar-fallback]"), relatedProfile);
      item.querySelector("[data-display-name]").textContent = relatedProfile.displayName || `@${relatedProfile.handle}`;
      item.querySelector("[data-handle]").textContent = `@${relatedProfile.handle}`;
      item.querySelector("[data-description]").textContent = relationship.label;
      list.appendChild(item);
    }
    if (relationships.length > 0) empty.hidden = true;
  }

  /** Platziert die Vorschau unter dem Aktionsbutton und hält sie im sichtbaren Fensterbereich. @param {HTMLButtonElement} button Aktionsbutton. @param {HTMLElement} target Vorschaucontainer. @returns {void} */
  function positionPreview(button, target) {
    const bounds = button.getBoundingClientRect();
    const margin = 12;
    target.style.left = `${Math.max(margin, Math.min(bounds.left, window.innerWidth - target.offsetWidth - margin))}px`;
    target.style.top = `${Math.max(margin, Math.min(bounds.bottom + 8, window.innerHeight - target.offsetHeight - margin))}px`;
  }

  /** Hält die Vorschau offen, während der Pointer über ihr steht. Keine Parameter. @returns {void} */
  function handlePreviewPointerEnter() {
    clearTimeout(previewCloseTimer);
  }

  /** Plant das Schließen, wenn der Pointer die Vorschau verlässt. Keine Parameter. @returns {void} */
  function handlePreviewPointerLeave() {
    schedulePreviewClose();
  }

  /** Schließt die Vorschau nach kurzer Übergangszeit und entwertet ausstehende Render-Aufträge. Keine Parameter. @returns {void} */
  function schedulePreviewClose() {
    clearTimeout(previewCloseTimer);
    previewCloseTimer = setTimeout(() => {
      closeAvatarPreview();
    }, 180);
  }

  /** Schließt die aktuell sichtbare Vorschau und verwirft noch laufende Ladevorgänge. Keine Parameter. @returns {void} */
  function closeAvatarPreview() {
    previewGeneration++;
    if (preview) preview.remove();
    preview = null;
  }

  /** Fügt einmalig die drei Account-Aktionen neben einem Avatar-Link ein. @param {HTMLAnchorElement} link Profil-Link mit Avatarbild. @returns {Promise<void>} Abschluss der Schaltflächen-Erstellung. */
  async function addAvatarActions(link) {
    if (link.dataset.threadlineAccountActions === "1") return;
    if (link.closest(".threadline-account-ui")) return;
    const actor = getActorFromLink(link);
    if (!actor) return;

    await insertAvatarActions(link, actor);
  }

  /** Prüft, ob ein Avatar-Link zu einer sichtbaren, schwebenden Profilkarte gehört. @param {HTMLAnchorElement} link Profil-Link mit Avatarbild. @returns {boolean} Ob der Link innerhalb der nativen Profil-Hoverkarte liegt. */
  function isProfileHoverCardAvatar(link) {
    const markedCard = link.closest('[data-testid="profileHoverCard"], [data-testid="profile-hover-card"]');
    if (markedCard) return true;

    let ancestor = link.parentElement;
    let depth = 0;
    while (ancestor && depth < 10) {
      const bounds = ancestor.getBoundingClientRect();
      const style = getComputedStyle(ancestor);
      const isFloating = style.position === "absolute" || style.position === "fixed";
      const hasCardWidth = bounds.width >= 250 && bounds.width <= 420;
      const hasCardHeight = bounds.height >= 100 && bounds.height <= 700;
      const profileLinks = ancestor.querySelectorAll(PROFILE_LINK_SELECTOR);
      const hasProfileIdentityLinks = profileLinks.length >= 2;
      if (isFloating && hasCardWidth && hasCardHeight && hasProfileIdentityLinks) return true;
      ancestor = ancestor.parentElement;
      depth++;
    }
    return false;
  }

  /** Fügt die drei Account-Aktionen nach einem Avatar-Ziel ein und verhindert doppelte Gruppen. @param {Element} target Avatar-Link oder Avatar-Element. @param {string} actor Handle oder DID des angezeigten Accounts. @param {boolean} isProfileHeader Ob die Gruppe auf der Profilseite neben dem Avatar platziert wird. @returns {Promise<void>} Abschluss der Schaltflächen-Erstellung. */
  async function insertAvatarActions(target, actor, isProfileHeader = false) {
    if (target.dataset.threadlineAccountActions) return;
    target.dataset.threadlineAccountActions = "pending";

    const group = document.createElement("span");
    group.className = "threadline-account-actions threadline-account-ui";
    if (isProfileHeader) group.classList.add("threadline-account-actions--profile");
    group.dataset.actor = actor;
    try {
      await appendAvatarButton(group, "view", "Notiz und Beziehungen anzeigen", "i");
      await appendAvatarButton(group, "note", "Account-Notiz bearbeiten", "✎");
      await appendAvatarButton(group, "relationship", "Beziehung hinzufügen", "↔");
      await appendAvatarButton(group, "bubble", "Bubble-Mitgliedschaften anzeigen oder Account zu einer Bubble hinzufügen", "");
      target.insertAdjacentElement("afterend", group);
      target.dataset.threadlineAccountActions = "1";
    } catch (error) {
      delete target.dataset.threadlineAccountActions;
      throw error;
    }
  }

  /** Ergänzt Avatar-Aktionen nur in Profil-Hoverkarten; die Profilseite wird separat behandelt. Keine Parameter. @returns {void} */
  function scanAvatars() {
    const links = document.querySelectorAll(PROFILE_LINK_SELECTOR);
    for (const link of links) {
      if (!link.querySelector("img")) continue;
      if (isProfileHoverCardAvatar(link)) {
        void addAvatarActions(link).catch(reportAccountUiError);
      } else if (isPostAuthorAvatar(link)) {
        void addBubbleAvatarAction(link).catch(reportAccountUiError);
      }
    }
    scanCurrentProfileAvatar();
  }

  /** Prüft, ob ein Profilbildlink in einer Beitragskarte steht. @param {HTMLAnchorElement} link Profilbildlink. @returns {boolean} Ob der Link zu einem Feed- oder Thread-Beitrag gehört. */
  function isPostAuthorAvatar(link) {
    const notification = link.closest('[data-testid="notification"], [data-testid="notificationItem"]');
    if (notification) return false;
    const post = link.closest('[data-testid="feedItem"], [data-testid="postThreadItem"]');
    if (!post) return false;
    return true;
  }

  /** Fügt an einem Beitragsavatar ausschließlich die Aktion zum Zuordnen einer Bubble ein. @param {HTMLAnchorElement} link Profilbildlink im Beitrag. @returns {Promise<void>} Abschluss der Schaltflächenerstellung. */
  async function addBubbleAvatarAction(link) {
    if (link.dataset.threadlineBubbleAction === "1" || link.dataset.threadlineBubbleAction === "pending") return;
    if (link.closest(".threadline-account-ui")) return;
    const actor = getActorFromLink(link);
    if (!actor) return;
    link.dataset.threadlineBubbleAction = "pending";
    const group = document.createElement("span");
    group.className = "threadline-account-actions threadline-account-actions--bubble threadline-account-ui";
    group.dataset.actor = actor;
    try {
      await appendAvatarButton(group, "bubble", "Bubble-Mitgliedschaften anzeigen oder Account zu einer Bubble hinzufügen", "");
      link.insertAdjacentElement("afterend", group);
      link.dataset.threadlineBubbleAction = "1";
    } catch (error) {
      delete link.dataset.threadlineBubbleAction;
      throw error;
    }
  }

  /** Liest den Actor aus einer geöffneten Profiladresse, nicht aus Post- oder Feed-URLs. Keine Parameter. @returns {string|null} Handle oder DID des Profilseiten-Actors. */
  function getCurrentProfileActor() {
    const match = location.pathname.match(/^\/profile\/([^/?#]+)\/?$/);
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return match[1];
    }
  }

  /** Findet das Profil-Avatar-Element anhand seiner Seitenmarkierung oder Bildgeometrie. @returns {Element|null} Avatar-Element oder null, wenn kein sicherer Treffer vorliegt. */
  function findCurrentProfileAvatar() {
    const profileAvatarButton = document.querySelector('[data-testid="profileHeaderAviButton"]');
    if (profileAvatarButton instanceof HTMLElement) return profileAvatarButton;

    const selectors = [
      'img[data-testid="profileHeaderAvatar"]',
      '[data-testid="profileHeaderAvatar"] img',
      '[data-testid*="profileHeader"] img',
    ];
    for (const selector of selectors) {
      const markedImage = document.querySelector(selector);
      if (markedImage instanceof HTMLElement) return markedImage;
    }

    const main = document.querySelector("main");
    if (!main) return null;
    let bestImage = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const image of main.querySelectorAll("img")) {
      const bounds = image.getBoundingClientRect();
      if (bounds.width < 48 || bounds.width > 180) continue;
      if (bounds.height < 48 || bounds.height > 180) continue;
      if (bounds.top < 0 || bounds.top > 650) continue;
      const ratio = bounds.width / bounds.height;
      if (ratio < 0.82 || ratio > 1.18) continue;
      const score = Math.abs(bounds.width - 90) + Math.max(0, bounds.top - 360) * 0.15;
      if (score < bestScore) {
        bestScore = score;
        bestImage = image;
      }
    }
    return bestImage;
  }

  /** Ergänzt Avatar-Aktionen auf der geöffneten Profilseite direkt am markierten Profilbild-Element. Keine Parameter. @returns {void} */
  function scanCurrentProfileAvatar() {
    const actor = getCurrentProfileActor();
    if (!actor) return;
    const avatar = findCurrentProfileAvatar();
    if (!avatar || avatar.closest(".threadline-account-ui")) return;
    const profileLink = avatar.closest(PROFILE_LINK_SELECTOR);
    if (profileLink) {
      void addAvatarActions(profileLink).catch(reportAccountUiError);
      return;
    }
    void insertAvatarActions(avatar, actor, true).catch(reportAccountUiError);
  }

  /** Meldet einen Fehler beim Einfügen von Avatar-Aktionen zur Diagnose. @param {Error} error Fehler beim Erstellen des Elements. @returns {void} */
  function reportAccountUiError(error) {
    console.debug("Threadline Account-UI:", error);
  }

  /** Öffnet ein geklontes Account-Dialog-Template und speichert den aktuellen Profilkontext. @param {string} templateId Template-ID für den Dialog. @param {object} profile Öffentliches Account-Profil. @returns {Promise<HTMLDialogElement>} Geöffneter Dialog. */
  async function openDialog(templateId, profile) {
    closeDialog();
    const nextDialog = await cloneTemplate(templateId);
    nextDialog.classList.add("threadline-account-ui");
    for (const field of nextDialog.querySelectorAll("[data-account-title]")) {
      field.textContent = profile.displayName || `@${profile.handle}`;
    }
    for (const field of nextDialog.querySelectorAll("[data-account-handle]")) {
      field.textContent = `@${profile.handle}`;
    }
    const avatar = nextDialog.querySelector("[data-account-avatar]");
    const fallback = nextDialog.querySelector("[data-avatar-fallback]");
    if (avatar && fallback) {
      if (profile.avatar) {
        avatar.src = profile.avatar;
        avatar.hidden = false;
        fallback.hidden = true;
        avatar.addEventListener("error", handleProfileAvatarError, { once: true });
      } else {
        fallback.textContent = getAvatarFallbackText(profile);
      }
    }
    nextDialog.addEventListener("click", handleDialogClick);
    nextDialog.addEventListener("close", handleDialogClose);
    dialog = nextDialog;
    activeProfile = profile;
    document.body.appendChild(nextDialog);
    nextDialog.showModal();
    return nextDialog;
  }

  /** Wechselt bei einem nicht ladbaren Profilbild auf den sichtbaren Avatar-Platzhalter. @param {Event} event Fehlerereignis des Bildes. @returns {void} */
  function handleProfileAvatarError(event) {
    const image = event.currentTarget;
    image.hidden = true;
    const fallback = image.parentElement.querySelector("[data-avatar-fallback]");
    if (fallback) fallback.hidden = false;
  }

  /** Ermittelt einen lesbaren Anfangsbuchstaben als Ersatz, falls ein Profil kein Bild hat. @param {object} profile Öffentliches Account-Profil. @returns {string} Erster Buchstabe des Namens oder ein neutraler Punkt. */
  function getAvatarFallbackText(profile) {
    let source = profile.displayName;
    if (!source) source = profile.handle;
    const initial = source.trim().charAt(0).toUpperCase();
    if (initial) return initial;
    return "•";
  }

  /** Schließt und entfernt den aktiven Account-Dialog. Keine Parameter. @returns {void} */
  function closeDialog() {
    if (!dialog) return;
    clearTimeout(searchTimer);
    searchGeneration++;
    const oldDialog = dialog;
    dialog = null;
    if (oldDialog.open) oldDialog.close();
    oldDialog.remove();
    activeProfile = null;
    selectedProfile = null;
  }

  /** Setzt nach dem nativen Schließen den aktuellen Dialogzustand zurück. Keine Parameter. @returns {void} */
  function handleDialogClose() {
    if (!dialog) return;
    if (dialog.open) return;
    clearTimeout(searchTimer);
    searchGeneration++;
    dialog.remove();
    dialog = null;
    activeProfile = null;
    selectedProfile = null;
  }

  /** Verarbeitet Klicks auf Schließen- und Speichern-Aktionen im Dialog. @param {MouseEvent} event Klickereignis innerhalb des Dialogs. @returns {void} */
  function handleDialogClick(event) {
    const button = event.target.closest("button");
    if (!button || !dialog) return;
    if (button.hasAttribute("data-close")) {
      closeDialog();
      return;
    }
    if (button.dataset.action === "edit-note") void openNoteDialog(activeProfile);
    if (button.dataset.action === "add-relationship") void openRelationshipDialog(activeProfile);
    if (button.dataset.action === "add-to-bubble") void addAccountToBubble(button);
    if (button.dataset.action === "save-note") void saveNoteFromDialog();
    if (button.dataset.action === "save-relationship") void saveRelationshipFromDialog();
    if (button.classList.contains("threadline-account-result")) selectRelationTarget(button);
  }

  /** Öffnet die Account-Anzeige mit Notiz und ein- oder ausgehenden Beziehungen. @param {object} profile Account-Profil. @returns {Promise<void>} Abschluss der Darstellung. */
  async function openViewDialog(profile) {
    const view = await openDialog("threadline-account-view-template", profile);
    const data = await ThreadlineAccountClient.getAll();
    const account = data.accounts[profile.did];
    const note = view.querySelector("[data-account-note]");
    const noteEmpty = view.querySelector("[data-note-empty]");
    if (account && account.note) {
      note.textContent = account.note;
      noteEmpty.hidden = true;
    } else {
      note.hidden = true;
    }

    const list = view.querySelector("[data-relationships]");
    const empty = view.querySelector("[data-relationships-empty]");
    const related = [];
    for (const entry of data.relationships) {
      if (entry.fromDid === profile.did || entry.toDid === profile.did) related.push(entry);
    }
    const profileRequests = [];
    for (const relationship of related) {
      profileRequests.push(loadRelationshipProfile(relationship, profile, data.accounts));
    }
    const relationshipProfiles = await Promise.all(profileRequests);
    for (let index = 0; index < related.length; index++) {
      const relationship = related[index];
      const relatedProfile = relationshipProfiles[index];
      const item = await cloneTemplate("threadline-account-relationship-template");
      const avatar = item.querySelector("[data-avatar]");
      const fallback = item.querySelector("[data-avatar-fallback]");
      const actorName = item.querySelector("[data-display-name]");
      const actorHandle = item.querySelector("[data-handle]");
      const description = item.querySelector("[data-description]");
      setRelationshipAvatar(avatar, fallback, relatedProfile);
      actorName.textContent = relatedProfile.displayName || `@${relatedProfile.handle}`;
      actorHandle.textContent = `@${relatedProfile.handle}`;
      if (relationship.fromDid === profile.did) {
        description.textContent = relationship.label;
      } else {
        description.textContent = `${relationship.label} → @${profile.handle}`;
      }
      list.appendChild(item);
    }
    if (related.length > 0) empty.hidden = true;
  }

  /** Lädt die aktuellen öffentlichen Profildaten zu einer gespeicherten Beziehung. @param {object} relationship Gespeicherte Beziehung mit fromDid/toDid. @param {object} profile Geöffneter Account. @param {object} accounts Gespeicherte Account-Metadaten nach DID. @returns {Promise<object>} Profil des jeweils anderen Accounts oder gespeicherte Basisdaten. */
  async function loadRelationshipProfile(relationship, profile, accounts) {
    let did = relationship.toDid;
    if (relationship.fromDid !== profile.did) did = relationship.fromDid;
    const savedAccount = accounts[did];
    try {
      return await getProfile(did);
    } catch {
      let handle = did;
      let displayName = "";
      if (savedAccount && savedAccount.handle) handle = savedAccount.handle;
      if (savedAccount && savedAccount.displayName) displayName = savedAccount.displayName;
      return { did, handle, displayName, avatar: "" };
    }
  }

  /** Setzt das Avatarbild eines Beziehungs-Accounts und zeigt bei fehlendem Bild einen Anfangsbuchstaben. @param {HTMLImageElement} image Avatarbild im Beziehungseintrag. @param {HTMLElement} fallback Platzhalter neben dem Bild. @param {object} profile Öffentliches oder gespeichertes Profil. @returns {void} */
  function setRelationshipAvatar(image, fallback, profile) {
    fallback.textContent = getAvatarFallbackText(profile);
    if (profile.avatar) {
      image.src = profile.avatar;
      image.hidden = false;
      fallback.hidden = true;
      image.addEventListener("error", handleProfileAvatarError, { once: true });
    }
  }

  /** Öffnet den Notiz-Editor und lädt den bisherigen Text. @param {object} profile Account-Profil. @returns {Promise<void>} Abschluss der Darstellung. */
  async function openNoteDialog(profile) {
    const noteDialog = await openDialog("threadline-account-note-template", profile);
    const data = await ThreadlineAccountClient.getAll();
    const account = data.accounts[profile.did];
    if (account) noteDialog.querySelector("[data-note-input]").value = account.note;
  }

  /** Speichert den Notiztext aus dem aktiven Dialog. Keine Parameter. @returns {Promise<void>} Abschluss des Speicherns. */
  async function saveNoteFromDialog() {
    if (!dialog || !activeProfile) return;
    const note = dialog.querySelector("[data-note-input]").value;
    const feedback = dialog.querySelector("[data-feedback]");
    try {
      await ThreadlineAccountClient.saveNote(activeProfile, note);
      showNoteSavedFeedback(feedback);
    } catch {
      feedback.textContent = "Notiz konnte nicht gespeichert werden.";
      feedback.hidden = false;
    }
  }

  /** Öffnet das Formular zum Suchen und Beschriften einer Beziehung. @param {object} profile Ausgangs-Account. @returns {Promise<void>} Abschluss der Darstellung. */
  async function openRelationshipDialog(profile) {
    const relationDialog = await openDialog("threadline-account-relation-template", profile);
    relationDialog.querySelector("[data-source-account]").textContent = `@${profile.handle}`;
    relationDialog.querySelector("[data-search-input]").addEventListener("input", handleRelationSearchInput);
  }

  /** Öffnet die gespeicherten Bubbles zur Zuordnung des ausgewählten Accounts. @param {object} profile Öffentliches Account-Profil. @returns {Promise<void>} Abschluss des Ladens und Renderns. */
  async function openBubbleDialog(profile) {
    const bubbleDialog = await openDialog("threadline-account-bubble-template", profile);
    const bubblesLink = bubbleDialog.querySelector("[data-bubbles-link]");
    bubblesLink.href = chrome.runtime.getURL("bubbles.html");
    bubblesLink.addEventListener("click", handleBubbleManagementNavigation);
    const feedback = bubbleDialog.querySelector("[data-bubble-feedback]");
    try {
      const data = await ThreadlineAccountClient.getAll();
      if (dialog !== bubbleDialog) return;
      await renderBubbleOptions(bubbleDialog, data.bubbles || [], profile);
    } catch {
      feedback.textContent = "Deine Bubbles konnten nicht geladen werden.";
    }
  }

  /** Öffnet die Bubble-Verwaltung über den Erweiterungsdienst statt per Navigation aus der Social-Seite. @param {MouseEvent} event Klick auf den Verwaltungslink im Bubble-Dialog. @returns {void} Verhindert die vom Host blockierte Direktnavigation. */
  function handleBubbleManagementNavigation(event) {
    event.preventDefault();
    const feedback = event.currentTarget.closest("dialog").querySelector("[data-bubble-feedback]");
    chrome.runtime.sendMessage({ type: "threadline-open-sociogram-page", pageName: "bubbles.html" })
      .then((response) => {
        if (!response || !response.ok) throw new Error("Bubble-Verwaltung konnte nicht geöffnet werden.");
      })
      .catch(() => {
        feedback.textContent = "Bubble-Verwaltung konnte nicht geöffnet werden.";
      });
  }

  /** Rendert alle Bubbles und markiert bestehende Mitgliedschaften. @param {HTMLDialogElement} bubbleDialog Zuordnungsdialog. @param {Array<object>} bubbles Gespeicherte Bubbles. @param {object} profile Account, der zugeordnet werden soll. @returns {Promise<void>} Abschluss des Renderns. */
  async function renderBubbleOptions(bubbleDialog, bubbles, profile) {
    const list = bubbleDialog.querySelector("[data-bubble-list]");
    list.replaceChildren();
    for (const bubble of bubbles) {
      const option = await cloneTemplate("threadline-account-bubble-option-template");
      const button = option.querySelector("[data-bubble-id]");
      const isMember = bubble.memberDids.includes(profile.did);
      button.dataset.bubbleId = bubble.id;
      button.dataset.action = "add-to-bubble";
      button.querySelector("[data-bubble-name]").textContent = bubble.name;
      if (isMember) {
        button.querySelector("[data-bubble-status]").textContent = "Bereits Mitglied";
      } else {
        button.querySelector("[data-bubble-status]").textContent = "Hinzufügen";
      }
      button.disabled = isMember;
      list.appendChild(option);
    }
    bubbleDialog.querySelector("[data-bubble-empty]").hidden = bubbles.length > 0;
  }

  /** Fügt den aktuellen Account der gewählten Bubble hinzu und aktualisiert danach die Liste. @param {HTMLButtonElement} button Ausgewählte Bubble-Schaltfläche. @returns {Promise<void>} Abschluss des Speicherns. */
  async function addAccountToBubble(button) {
    const bubbleDialog = dialog;
    if (!bubbleDialog || !activeProfile) return;
    const bubbleId = button.dataset.bubbleId;
    const feedback = bubbleDialog.querySelector("[data-bubble-feedback]");
    button.disabled = true;
    feedback.textContent = "Account wird hinzugefügt …";
    try {
      const data = await ThreadlineAccountClient.getAll();
      const bubble = data.bubbles.find((entry) => entry.id === bubbleId);
      if (!bubble) throw new Error("Bubble nicht gefunden.");
      if (!bubble.memberDids.includes(activeProfile.did)) {
        const updatedBubble = { ...bubble, memberDids: bubble.memberDids.concat(activeProfile.did) };
        const updatedData = await ThreadlineAccountClient.saveBubble(updatedBubble, [activeProfile]);
        if (dialog !== bubbleDialog) return;
        await renderBubbleOptions(bubbleDialog, updatedData.bubbles || [], activeProfile);
        feedback.textContent = `Account zu „${bubble.name}“ hinzugefügt.`;
      } else {
        button.querySelector("[data-bubble-status]").textContent = "Bereits Mitglied";
      }
    } catch {
      if (dialog !== bubbleDialog) return;
      button.disabled = false;
      feedback.textContent = "Der Account konnte nicht hinzugefügt werden.";
    }
  }

  /** Wartet kurz nach einer Sucheingabe und startet dann die öffentliche Account-Suche. @param {InputEvent} event Eingabeereignis des Suchfeldes. @returns {void} */
  function handleRelationSearchInput(event) {
    clearTimeout(searchTimer);
    searchGeneration++;
    const query = event.target.value.trim();
    const results = dialog.querySelector("[data-search-results]");
    results.textContent = "";
    selectedProfile = null;
    dialog.querySelector("[data-action='save-relationship']").disabled = true;
    dialog.querySelector("[data-selected-account]").textContent = "";
    if (query.length < 2) return;
    pendingSearchQuery = query;
    pendingSearchGeneration = searchGeneration;
    searchTimer = setTimeout(handleRelationSearchTimer, 300);
  }

  /** Startet nach Ablauf der Wartezeit die aktuelle Account-Suche. Keine Parameter. @returns {void} */
  function handleRelationSearchTimer() {
    void searchAccounts(pendingSearchQuery, pendingSearchGeneration);
  }

  /** Sucht öffentlich nach Accounts und rendert passende Treffer. @param {string} query Name oder Handle. @param {number} generation Kennung der aktuellen Suche zum Verwerfen alter Antworten. @returns {Promise<void>} Abschluss der Suche. */
  async function searchAccounts(query, generation) {
    if (!dialog) return;
    const results = dialog.querySelector("[data-search-results]");
    const feedback = dialog.querySelector("[data-feedback]");
    feedback.textContent = "Suche läuft …";
    try {
      const params = new URLSearchParams({ q: query, limit: "8" });
      const response = await fetch(`${API_BASE}/app.bsky.actor.searchActorsTypeahead?${params.toString()}`, {
        credentials: "omit",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error("Suche fehlgeschlagen");
      const result = await response.json();
      if (generation !== searchGeneration) return;
      relationSearchProfiles = [];
      results.textContent = "";
      for (const actor of result.actors || []) {
        if (!actor || !actor.did || actor.did === activeProfile.did) continue;
        const profile = {
          did: actor.did,
          handle: String(actor.handle || ""),
          displayName: String(actor.displayName || ""),
          avatar: getSafeAvatarUrl(actor.avatar),
        };
        relationSearchProfiles.push(profile);
        const item = await cloneTemplate("threadline-account-search-result-template");
        const button = item.querySelector("button");
        button.dataset.profileIndex = String(relationSearchProfiles.length - 1);
        const avatar = item.querySelector("[data-avatar]");
        if (profile.avatar) {
          avatar.src = profile.avatar;
          avatar.hidden = false;
        }
        item.querySelector("[data-display-name]").textContent = profile.displayName || `@${profile.handle}`;
        item.querySelector("[data-handle]").textContent = `@${profile.handle}`;
        results.appendChild(item);
      }
      if (relationSearchProfiles.length === 0) feedback.textContent = "Keine passenden Accounts gefunden.";
      else feedback.textContent = "Account auswählen. Ein Beziehungstext ist optional.";
    } catch {
      if (generation !== searchGeneration) return;
      feedback.textContent = "Account-Suche derzeit nicht verfügbar.";
    }
  }

  /** Übernimmt einen Suchtreffer als Ziel der neuen Beziehung. @param {HTMLButtonElement} button Ausgewählter Suchtreffer. @returns {void} */
  function selectRelationTarget(button) {
    const profileIndex = Number(button.dataset.profileIndex);
    if (!Number.isInteger(profileIndex)) return;
    if (profileIndex < 0 || profileIndex >= relationSearchProfiles.length) return;
    selectedProfile = relationSearchProfiles[profileIndex];
    dialog.querySelector("[data-selected-account]").textContent = `Ausgewählt: @${selectedProfile.handle}`;
    dialog.querySelector("[data-action='save-relationship']").disabled = false;
  }

  /** Speichert die ausgewählte Beziehung und schließt das Formular. Keine Parameter. @returns {Promise<void>} Abschluss des Speicherns. */
  async function saveRelationshipFromDialog() {
    if (!dialog || !activeProfile || !selectedProfile) return;
    const label = dialog.querySelector("[data-relation-label]").value.trim();
    const feedback = dialog.querySelector("[data-feedback]");
    try {
      await ThreadlineAccountClient.saveRelationship(activeProfile, selectedProfile, label);
      feedback.textContent = "Beziehung gespeichert.";
      closeDialog();
    } catch {
      feedback.textContent = "Beziehung konnte nicht gespeichert werden.";
    }
  }

  /** Verarbeitet Aktionen der Schaltflächen neben einem Avatar. @param {MouseEvent} event Klickereignis auf einer Avatar-Aktion. @returns {Promise<void>} Abschluss der angeforderten Account-Aktion. */
  async function handleAvatarAction(event) {
    const button = event.target.closest("button[data-account-action]");
    if (!button) return;
    clearTimeout(previewCloseTimer);
    closeAvatarPreview();
    event.preventDefault();
    event.stopPropagation();
    const group = button.closest(".threadline-account-actions");
    const actor = group.dataset.actor;
    try {
      const profile = await getProfile(actor);
      if (button.dataset.accountAction === "view") await openViewDialog(profile);
      if (button.dataset.accountAction === "note") await openNoteDialog(profile);
      if (button.dataset.accountAction === "relationship") await openRelationshipDialog(profile);
      if (button.dataset.accountAction === "bubble") await openBubbleDialog(profile);
    } catch {
      console.debug("Threadline Account-UI: Profil konnte nicht geöffnet werden.");
    }
  }

  /** Startet Template-Laden und Beobachtung dynamisch nachgeladener Avatare. Keine Parameter. @returns {Promise<void>} Abschluss der UI-Initialisierung. */
  async function initialize() {
    try {
      await templatesTask;
      document.addEventListener("click", handleAvatarAction);
      const observer = new MutationObserver(scanAvatars);
      observer.observe(document.documentElement, { childList: true, subtree: true });
      scanAvatars();
    } catch (error) {
      console.debug("Threadline Account-UI konnte nicht initialisiert werden.", error);
    }
  }

  void initialize();
  return { initialize };
})();
