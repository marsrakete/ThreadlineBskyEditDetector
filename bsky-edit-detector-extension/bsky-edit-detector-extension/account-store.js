"use strict";

/** Verwaltet private Account-Notizen und Beziehungen serialisiert in der lokalen Erweiterungsablage. */
const ThreadlineAccountStore = (() => {
  const STORAGE_KEY = "threadlineAccounts";
  const NETWORK_LAYOUT_STORAGE_KEY = "threadlineNetworkLayout";
  let writeQueue = Promise.resolve();

  /** Erstellt eine leere Datenbank mit aktuellem Schema. Keine Parameter. @returns {{schemaVersion: number, accounts: object, relationships: Array<object>, bubbles: Array<object>}} Leere Account-Datenbank. */
  function createEmptyData() {
    return { schemaVersion: 2, accounts: {}, relationships: [], bubbles: [] };
  }

  /** Prüft, ob eine Kennung wie eine ATProto-DID aufgebaut ist. @param {unknown} did Zu prüfende Kennung. @returns {boolean} Ob die Kennung akzeptiert wird. */
  function isValidDid(did) {
    if (typeof did !== "string") return false;
    if (!/^did:[a-z0-9]+:[a-zA-Z0-9._:%-]+$/.test(did)) return false;
    return true;
  }

  /** Akzeptiert nur das einfache Demo-Avatar-SVG mit Vollkreis und Initialen. @param {unknown} value Eingebetteter SVG-Text aus JSON. @returns {string} Sicher normalisiertes SVG oder leerer String. */
  function normalizeDemoAvatarSvg(value) {
    if (typeof value !== "string") return "";
    if (value.length > 2000) return "";
    const match = value.match(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="48" fill="(#[0-9a-fA-F]{6})"\/><text x="48" y="56" text-anchor="middle" font-family="Arial,sans-serif" font-size="32" font-weight="700" fill="#ffffff">([A-Za-z0-9]{1,2})<\/text><\/svg>$/);
    if (!match) return "";
    const color = match[1].toLowerCase();
    const initials = match[2].toUpperCase();
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="48" fill="${color}"/><text x="48" y="56" text-anchor="middle" font-family="Arial,sans-serif" font-size="32" font-weight="700" fill="#ffffff">${initials}</text></svg>`;
  }

  /** Bereinigt öffentliche Account-Metadaten und private Notizfelder. @param {unknown} value Gespeicherter Account-Datensatz. @param {string} did Schlüssel des Datensatzes. @returns {object|null} Bereinigter Datensatz oder null. */
  function normalizeAccount(value, did) {
    if (!isValidDid(did)) return null;
    let account = {};
    if (value && typeof value === "object" && !Array.isArray(value)) account = value;
    let handle = "";
    if (typeof account.handle === "string") handle = account.handle.slice(0, 253);
    let displayName = "";
    if (typeof account.displayName === "string") displayName = account.displayName.slice(0, 200);
    let note = "";
    if (typeof account.note === "string") note = account.note.slice(0, 10000);
    let updatedAt = "";
    if (typeof account.updatedAt === "string") updatedAt = account.updatedAt;
    const accountData = { did, handle, displayName, note, updatedAt };
    const demoAvatarSvg = normalizeDemoAvatarSvg(account.demoAvatarSvg);
    if (demoAvatarSvg) {
      accountData.demoAvatarSvg = demoAvatarSvg;
      accountData.avatar = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(demoAvatarSvg)}`;
    }
    return accountData;
  }

  /** Bereinigt eine Beziehung zwischen zwei Accounts. @param {unknown} value Gespeicherte Beziehung. @returns {object|null} Gültige Beziehung oder null. */
  function normalizeRelationship(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (!isValidDid(value.fromDid) || !isValidDid(value.toDid)) return null;
    if (value.fromDid === value.toDid) return null;
    if (typeof value.label !== "string") return null;
    const label = value.label.trim().slice(0, 200);
    let id = `${value.fromDid}->${value.toDid}`;
    if (typeof value.id === "string" && value.id.length <= 600) id = value.id;
    let updatedAt = "";
    if (typeof value.updatedAt === "string") updatedAt = value.updatedAt;
    return { id, fromDid: value.fromDid, toDid: value.toDid, label, updatedAt };
  }

  /** Bereinigt eine Bubble und ihre Account-Mitgliedschaften. @param {unknown} value Gespeicherte Bubble. @returns {object|null} Bereinigte Bubble oder null. */
  function normalizeBubble(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (typeof value.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.id)) return null;
    if (typeof value.name !== "string") return null;
    const name = value.name.trim().slice(0, 100);
    if (!name) return null;
    const memberDids = [];
    const seenDids = new Set();
    if (Array.isArray(value.memberDids)) {
      for (const did of value.memberDids) {
        if (!isValidDid(did) || seenDids.has(did)) continue;
        seenDids.add(did);
        memberDids.push(did);
      }
    }
    return { id: value.id, name, memberDids };
  }

  /** Normalisiert gespeicherte oder importierte Account-Daten. @param {unknown} value Rohe Datenbank. @returns {{schemaVersion: number, accounts: object, relationships: Array<object>, bubbles: Array<object>}} Bereinigte Datenbank. */
  function normalizeData(value) {
    const data = createEmptyData();
    if (!value || typeof value !== "object" || Array.isArray(value)) return data;
    if (value.accounts && typeof value.accounts === "object" && !Array.isArray(value.accounts)) {
      for (const [did, entry] of Object.entries(value.accounts)) {
        const account = normalizeAccount(entry, did);
        if (account) data.accounts[did] = account;
      }
    }
    if (Array.isArray(value.relationships)) {
      const relationships = new Map();
      for (const entry of value.relationships) {
        const relationship = normalizeRelationship(entry);
        if (relationship) relationships.set(relationship.id, relationship);
      }
      data.relationships = Array.from(relationships.values());
    }
    if (Array.isArray(value.bubbles)) {
      const bubbles = new Map();
      for (const entry of value.bubbles) {
        const bubble = normalizeBubble(entry);
        if (bubble) bubbles.set(bubble.id, bubble);
      }
      data.bubbles = Array.from(bubbles.values());
    }
    return data;
  }

  /** Liest den aktuellen Datenbankstand aus storage.local. Keine Parameter. @returns {Promise<object>} Bereinigte Account-Datenbank. */
  async function readData() {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    return normalizeData(result[STORAGE_KEY]);
  }

  /** Bereinigt lokal gespeicherte Knotenpositionen und Ansichtsparameter. @param {unknown} value Rohe Netzwerkansicht aus storage.local. @returns {object} Gültige lokale Netzwerkansicht. */
  function normalizeNetworkLayout(value) {
    const layout = { schemaVersion: 2, positions: {}, membershipPositions: {}, viewPositions: {}, bubblePositions: {}, selectedBubbleIds: [], showExternalAccounts: false, showAllOverlaps: false, showEdgeLabels: true, showEdgeArrows: true, zoom: 1, centerDid: "", scrollLeft: 0, scrollTop: 0, hasSavedView: false };
    if (!value || typeof value !== "object" || Array.isArray(value)) return layout;
    if (value.positions && typeof value.positions === "object" && !Array.isArray(value.positions)) {
      for (const [did, position] of Object.entries(value.positions)) {
        if (!isValidDid(did) || !position || typeof position !== "object") continue;
        const x = Number(position.x);
        const y = Number(position.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (Math.abs(x) > 1000000 || Math.abs(y) > 1000000) continue;
        layout.positions[did] = { x, y };
      }
    }
    if (value.viewPositions && typeof value.viewPositions === "object" && !Array.isArray(value.viewPositions)) {
      for (const [viewKey, positions] of Object.entries(value.viewPositions)) {
        if (!viewKey || viewKey.length > 1000 || !positions || typeof positions !== "object" || Array.isArray(positions)) continue;
        const validPositions = {};
        for (const [did, position] of Object.entries(positions)) {
          if (!isValidDid(did) || !position || typeof position !== "object") continue;
          const x = Number(position.x);
          const y = Number(position.y);
          if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1000000 || Math.abs(y) > 1000000) continue;
          validPositions[did] = { x, y };
        }
        layout.viewPositions[viewKey] = validPositions;
      }
    }
    if (value.membershipPositions && typeof value.membershipPositions === "object" && !Array.isArray(value.membershipPositions)) {
      for (const [bubbleId, positions] of Object.entries(value.membershipPositions)) {
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(bubbleId) || !positions || typeof positions !== "object" || Array.isArray(positions)) continue;
        const validPositions = {};
        for (const [did, position] of Object.entries(positions)) {
          if (!isValidDid(did) || !position || typeof position !== "object") continue;
          const x = Number(position.x);
          const y = Number(position.y);
          if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 1000000 || Math.abs(y) > 1000000) continue;
          validPositions[did] = { x, y };
        }
        layout.membershipPositions[bubbleId] = validPositions;
      }
    }
    if (value.bubblePositions && typeof value.bubblePositions === "object" && !Array.isArray(value.bubblePositions)) {
      for (const [bubbleId, position] of Object.entries(value.bubblePositions)) {
        if (!/^[a-zA-Z0-9_-]{1,100}$/.test(bubbleId) || !position || typeof position !== "object") continue;
        const x = Number(position.x);
        const y = Number(position.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
        if (Math.abs(x) > 1000000 || Math.abs(y) > 1000000) continue;
        layout.bubblePositions[bubbleId] = { x, y };
      }
    }
    if (Array.isArray(value.selectedBubbleIds)) {
      layout.selectedBubbleIds = Array.from(new Set(value.selectedBubbleIds.filter((id) => typeof id === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(id))));
    }
    if (value.showExternalAccounts === true) layout.showExternalAccounts = true;
    if (value.showAllOverlaps === true) layout.showAllOverlaps = true;
    if (value.showEdgeLabels === false) layout.showEdgeLabels = false;
    if (value.showEdgeArrows === false) layout.showEdgeArrows = false;
    const zoom = Number(value.zoom);
    if (Number.isFinite(zoom)) layout.zoom = Math.max(0.1, Math.min(2, zoom));
    if (typeof value.centerDid === "string" && (!value.centerDid || isValidDid(value.centerDid))) layout.centerDid = value.centerDid;
    const scrollLeft = Number(value.scrollLeft);
    const scrollTop = Number(value.scrollTop);
    if (Number.isFinite(scrollLeft) && scrollLeft >= 0 && scrollLeft <= 1000000) layout.scrollLeft = scrollLeft;
    if (Number.isFinite(scrollTop) && scrollTop >= 0 && scrollTop <= 1000000) layout.scrollTop = scrollTop;
    if (value.hasSavedView === true) layout.hasSavedView = true;
    return layout;
  }

  /** Liest die gespeicherte Netzwerkansicht aus storage.local. Keine Parameter. @returns {Promise<object>} Bereinigte Positionen und Ansichtsparameter. */
  async function readNetworkLayout() {
    const result = await chrome.storage.local.get(NETWORK_LAYOUT_STORAGE_KEY);
    return normalizeNetworkLayout(result[NETWORK_LAYOUT_STORAGE_KEY]);
  }

  /** Speichert bereinigte Knotenpositionen und Ansichtsparameter lokal. @param {object} request Anfrage mit layout-Daten. @returns {Promise<object>} Gespeicherte Netzwerkansicht. */
  async function saveNetworkLayout(request) {
    const layout = normalizeNetworkLayout(request.layout);
    await chrome.storage.local.set({ [NETWORK_LAYOUT_STORAGE_KEY]: layout });
    return layout;
  }

  /** Schreibt einen konsistenten Datenbankstand in storage.local. @param {object} data Normalisierte Account-Datenbank. @returns {Promise<object>} Gespeicherte Datenbank. */
  async function writeData(data) {
    const normalized = normalizeData(data);
    await chrome.storage.local.set({ [STORAGE_KEY]: normalized });
    return normalized;
  }

  /** Führt Änderungen nacheinander aus, damit parallele Popup-Aktionen keine Notizen überschreiben. @param {Function} operation Änderung an der Datenbank. @returns {Promise<object>} Aktualisierter Datenbankstand. */
  function updateData(operation) {
    /** Liest den jüngsten Stand, wendet genau eine Änderung an und speichert ihn. Keine Parameter. @returns {Promise<object>} Aktualisierte Datenbank. */
    async function runQueuedUpdate() {
      const data = await readData();
      const updated = operation(data);
      return writeData(updated);
    }

    /** Hält die Warteschlange nach einem Fehler für nachfolgende Schreibvorgänge offen. @param {Error} error Vorheriger Schreibfehler. @returns {void} */
    function recoverWriteQueue(error) {
      void error;
    }

    const task = writeQueue.then(runQueuedUpdate);
    writeQueue = task.catch(recoverWriteQueue);
    return task;
  }

  /** Speichert Account-Metadaten und eine Freitextnotiz. @param {object} request Anfrage mit DID, Metadaten und Notiz. @returns {Promise<object>} Aktualisierte Datenbank. */
  function saveNote(request) {
    if (!isValidDid(request.did)) throw new Error("Ungültige DID");
    if (typeof request.note !== "string") throw new Error("Notiz muss Text sein");
    /** Übernimmt die Notiz und erhält vorhandene Profildaten, falls sie nicht erneut geliefert wurden. @param {object} data Aktueller Datenbankstand. @returns {object} Geänderter Datenbankstand. */
    function applyNote(data) {
      const previous = data.accounts[request.did];
      const candidate = {
        handle: request.handle,
        displayName: request.displayName,
        note: request.note,
        updatedAt: new Date().toISOString(),
      };
      if (previous) {
        if (!candidate.handle) candidate.handle = previous.handle;
        if (!candidate.displayName) candidate.displayName = previous.displayName;
        candidate.demoAvatarSvg = previous.demoAvatarSvg;
      }
      data.accounts[request.did] = normalizeAccount(candidate, request.did);
      return data;
    }

    return updateData(applyNote);
  }

  /** Speichert eine Beziehung vom Ausgangs- zum Ziel-Account; der Beziehungstext darf leer sein. @param {object} request Anfrage mit beiden DIDs und Beziehungstext. @returns {Promise<object>} Aktualisierte Datenbank. */
  function saveRelationship(request) {
    const relationship = normalizeRelationship({
      fromDid: request.fromDid,
      toDid: request.toDid,
      label: request.label,
      updatedAt: new Date().toISOString(),
    });
    if (!relationship) throw new Error("Ungültige Beziehung");
    /** Ersetzt die Beziehung gleichen Ursprungs und Ziels und bewahrt die Account-Metadaten. @param {object} data Aktueller Datenbankstand. @returns {object} Geänderter Datenbankstand. */
    function applyRelationship(data) {
      const remainingRelationships = [];
      for (const entry of data.relationships) {
        if (entry.id !== relationship.id) remainingRelationships.push(entry);
      }
      data.relationships = remainingRelationships;
      data.relationships.push(relationship);
      const sourceAccount = data.accounts[relationship.fromDid] || {};
      const targetAccount = data.accounts[relationship.toDid] || {};
      data.accounts[relationship.fromDid] = normalizeAccount({
        handle: request.fromHandle || sourceAccount.handle,
        displayName: request.fromDisplayName || sourceAccount.displayName,
        note: sourceAccount.note,
        updatedAt: sourceAccount.updatedAt,
        demoAvatarSvg: sourceAccount.demoAvatarSvg,
      }, relationship.fromDid);
      data.accounts[relationship.toDid] = normalizeAccount({
        handle: request.toHandle || targetAccount.handle,
        displayName: request.toDisplayName || targetAccount.displayName,
        note: targetAccount.note,
        updatedAt: targetAccount.updatedAt,
        demoAvatarSvg: targetAccount.demoAvatarSvg,
      }, relationship.toDid);
      return data;
    }

    return updateData(applyRelationship);
  }

  /** Speichert Name und Mitgliedschaften einer Bubble samt Profil-Metadaten ihrer Mitglieder. @param {object} request Anfrage mit Bubble und optionalen Profilen. @returns {Promise<object>} Aktualisierte Account-Datenbank. */
  function saveBubble(request) {
    const bubble = normalizeBubble(request.bubble);
    if (!bubble) throw new Error("Ungültige Bubble");
    let profiles = [];
    if (Array.isArray(request.profiles)) profiles = request.profiles;
    /** Übernimmt die Bubble und ergänzt öffentliche Profildaten ohne persönliche Notizen zu überschreiben. @param {object} data Aktueller Datenbankstand. @returns {object} Geänderter Datenbankstand. */
    function applyBubble(data) {
      const accountProfiles = new Map();
      for (const profile of profiles) {
        if (!profile || !isValidDid(profile.did)) continue;
        accountProfiles.set(profile.did, profile);
      }
      for (const did of bubble.memberDids) {
        const profile = accountProfiles.get(did);
        if (!profile) continue;
        const previous = data.accounts[did] || {};
        data.accounts[did] = normalizeAccount({
          handle: profile.handle || previous.handle,
          displayName: profile.displayName || previous.displayName,
          note: previous.note,
          updatedAt: previous.updatedAt,
          demoAvatarSvg: previous.demoAvatarSvg,
        }, did);
      }
      const bubbles = new Map();
      for (const entry of data.bubbles) bubbles.set(entry.id, entry);
      bubbles.set(bubble.id, bubble);
      data.bubbles = Array.from(bubbles.values());
      return data;
    }

    return updateData(applyBubble);
  }

  /** Löscht eine Bubble, ohne Accounts oder deren Beziehungen und Notizen anzutasten. @param {object} request Anfrage mit Bubble-ID. @returns {Promise<object>} Aktualisierte Account-Datenbank. */
  async function removeBubble(request) {
    if (typeof request.id !== "string") throw new Error("Ungültige Bubble-ID");
    /** Entfernt genau die Bubble anhand ihrer ID. @param {object} data Aktueller Datenbankstand. @returns {object} Geänderter Datenbankstand. */
    function applyBubbleRemoval(data) {
      data.bubbles = data.bubbles.filter((bubble) => bubble.id !== request.id);
      return data;
    }
    const updated = await updateData(applyBubbleRemoval);
    const layout = await readNetworkLayout();
    delete layout.bubblePositions[request.id];
    layout.selectedBubbleIds = layout.selectedBubbleIds.filter((bubbleId) => bubbleId !== request.id);
    for (const viewKey of Object.keys(layout.viewPositions)) {
      if (!viewKey.startsWith("bubbles:")) continue;
      const selectedIds = viewKey.slice("bubbles:".length).split(",");
      if (selectedIds.includes(request.id)) delete layout.viewPositions[viewKey];
    }
    await saveNetworkLayout({ layout });
    return updated;
  }

  /** Löscht eine Beziehung anhand ihrer stabilen Kennung. @param {object} request Anfrage mit Beziehungs-ID. @returns {Promise<object>} Aktualisierte Datenbank. */
  function removeRelationship(request) {
    if (typeof request.id !== "string") throw new Error("Ungültige Beziehungs-ID");
    /** Entfernt die angegebene Beziehung aus dem Datenbankstand. @param {object} data Aktueller Datenbankstand. @returns {object} Geänderter Datenbankstand. */
    function applyRelationshipRemoval(data) {
      const remainingRelationships = [];
      for (const entry of data.relationships) {
        if (entry.id !== request.id) remainingRelationships.push(entry);
      }
      data.relationships = remainingRelationships;
      return data;
    }

    return updateData(applyRelationshipRemoval);
  }

  /** Löscht einen Account samt allen ein- und ausgehenden Beziehungen. @param {object} request Anfrage mit Account-DID. @returns {Promise<object>} Aktualisierte Datenbank. */
  function removeAccount(request) {
    if (!isValidDid(request.did)) throw new Error("Ungültige DID");
    /** Entfernt den Account und alle auf ihn verweisenden Beziehungen. @param {object} data Aktueller Datenbankstand. @returns {object} Geänderter Datenbankstand. */
    function applyAccountRemoval(data) {
      delete data.accounts[request.did];
      const remainingRelationships = [];
      for (const entry of data.relationships) {
        if (entry.fromDid !== request.did && entry.toDid !== request.did) remainingRelationships.push(entry);
      }
      data.relationships = remainingRelationships;
      for (const bubble of data.bubbles) {
        bubble.memberDids = bubble.memberDids.filter((did) => did !== request.did);
      }
      return data;
    }

    return updateData(applyAccountRemoval);
  }

  /** Führt importierte Daten zusammen oder ersetzt die Datenbank inklusive Netzwerkansicht vollständig. @param {object} request Anfrage mit importierter Datenbank und Modus. @returns {Promise<object>} Importierte Account-Datenbank. */
  async function mergeImport(request) {
    const imported = normalizeData(request.data);
    if (request.mode === "replace") {
      let layout = normalizeNetworkLayout(null);
      if (request.data && request.data.networkLayout) layout = normalizeNetworkLayout(request.data.networkLayout);
      await chrome.storage.local.set({
        [STORAGE_KEY]: imported,
        [NETWORK_LAYOUT_STORAGE_KEY]: layout,
      });
      return imported;
    }
    /** Übernimmt importierte Accounts und führt Beziehungen anhand ihrer ID zusammen. @param {object} data Aktueller Datenbankstand. @returns {object} Zusammengeführter Datenbankstand. */
    function applyImport(data) {
      for (const [did, account] of Object.entries(imported.accounts)) data.accounts[did] = account;
      const relationships = new Map();
      for (const relationship of data.relationships) relationships.set(relationship.id, relationship);
      for (const relationship of imported.relationships) relationships.set(relationship.id, relationship);
      data.relationships = Array.from(relationships.values());
      const bubbles = new Map();
      for (const bubble of data.bubbles) bubbles.set(bubble.id, bubble);
      for (const bubble of imported.bubbles) bubbles.set(bubble.id, bubble);
      data.bubbles = Array.from(bubbles.values());
      return data;
    }

    const updated = await updateData(applyImport);
    if (request.data && request.data.networkLayout) {
      await saveNetworkLayout({ layout: request.data.networkLayout });
    }
    return updated;
  }

  /** Bearbeitet eine autorisierte Anfrage für die Account-Datenbank. @param {object} request Anfrage mit Operationstyp. @returns {Promise<object>} Antwortdaten für den Aufrufer. */
  async function handleRequest(request) {
    if (!request || typeof request.type !== "string") throw new Error("Ungültige Anfrage");
    if (request.type === "threadline-network-layout-get") return readNetworkLayout();
    if (request.type === "threadline-network-layout-save") return saveNetworkLayout(request);
    if (request.type === "threadline-accounts-get") return readData();
    if (request.type === "threadline-accounts-save-note") return saveNote(request);
    if (request.type === "threadline-accounts-save-relationship") return saveRelationship(request);
    if (request.type === "threadline-accounts-save-bubble") return saveBubble(request);
    if (request.type === "threadline-accounts-remove-bubble") return removeBubble(request);
    if (request.type === "threadline-accounts-remove-relationship") return removeRelationship(request);
    if (request.type === "threadline-accounts-remove-account") return removeAccount(request);
    if (request.type === "threadline-accounts-import") return mergeImport(request);
    throw new Error("Unbekannte Account-Operation");
  }

  return { handleRequest };
})();
