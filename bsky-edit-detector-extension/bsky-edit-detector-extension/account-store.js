"use strict";

/** Verwaltet private Account-Notizen und Beziehungen serialisiert in der lokalen Erweiterungsablage. */
const ThreadlineAccountStore = (() => {
  const STORAGE_KEY = "threadlineAccounts";
  const NETWORK_LAYOUT_STORAGE_KEY = "threadlineNetworkLayout";
  let writeQueue = Promise.resolve();

  /** Erstellt eine leere Datenbank mit aktuellem Schema. Keine Parameter. @returns {{schemaVersion: number, accounts: object, relationships: Array<object>}} Leere Account-Datenbank. */
  function createEmptyData() {
    return { schemaVersion: 1, accounts: {}, relationships: [] };
  }

  /** Prüft, ob eine Kennung wie eine ATProto-DID aufgebaut ist. @param {unknown} did Zu prüfende Kennung. @returns {boolean} Ob die Kennung akzeptiert wird. */
  function isValidDid(did) {
    if (typeof did !== "string") return false;
    if (!/^did:[a-z0-9]+:[a-zA-Z0-9._:%-]+$/.test(did)) return false;
    return true;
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
    return { did, handle, displayName, note, updatedAt };
  }

  /** Bereinigt eine Beziehung zwischen zwei Accounts. @param {unknown} value Gespeicherte Beziehung. @returns {object|null} Gültige Beziehung oder null. */
  function normalizeRelationship(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    if (!isValidDid(value.fromDid) || !isValidDid(value.toDid)) return null;
    if (value.fromDid === value.toDid) return null;
    if (typeof value.label !== "string") return null;
    const label = value.label.trim().slice(0, 200);
    if (!label) return null;
    let id = `${value.fromDid}->${value.toDid}`;
    if (typeof value.id === "string" && value.id.length <= 600) id = value.id;
    let updatedAt = "";
    if (typeof value.updatedAt === "string") updatedAt = value.updatedAt;
    return { id, fromDid: value.fromDid, toDid: value.toDid, label, updatedAt };
  }

  /** Normalisiert gespeicherte oder importierte Account-Daten. @param {unknown} value Rohe Datenbank. @returns {{schemaVersion: number, accounts: object, relationships: Array<object>}} Bereinigte Datenbank. */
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
    return data;
  }

  /** Liest den aktuellen Datenbankstand aus storage.local. Keine Parameter. @returns {Promise<object>} Bereinigte Account-Datenbank. */
  async function readData() {
    const result = await chrome.storage.local.get(STORAGE_KEY);
    return normalizeData(result[STORAGE_KEY]);
  }

  /** Bereinigt lokal gespeicherte Knotenpositionen und Ansichtsparameter. @param {unknown} value Rohe Netzwerkansicht aus storage.local. @returns {object} Gültige lokale Netzwerkansicht. */
  function normalizeNetworkLayout(value) {
    const layout = { schemaVersion: 1, positions: {}, zoom: 1, centerDid: "", scrollLeft: 0, scrollTop: 0, hasSavedView: false };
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
    const zoom = Number(value.zoom);
    if (Number.isFinite(zoom)) layout.zoom = Math.max(0.5, Math.min(2, zoom));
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
      }
      data.accounts[request.did] = normalizeAccount(candidate, request.did);
      return data;
    }

    return updateData(applyNote);
  }

  /** Speichert eine beschriftete Beziehung vom Ausgangs- zum Ziel-Account. @param {object} request Anfrage mit beiden DIDs und Beziehungstext. @returns {Promise<object>} Aktualisierte Datenbank. */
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
      }, relationship.fromDid);
      data.accounts[relationship.toDid] = normalizeAccount({
        handle: request.toHandle || targetAccount.handle,
        displayName: request.toDisplayName || targetAccount.displayName,
        note: targetAccount.note,
        updatedAt: targetAccount.updatedAt,
      }, relationship.toDid);
      return data;
    }

    return updateData(applyRelationship);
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
      return data;
    }

    return updateData(applyAccountRemoval);
  }

  /** Importiert gültige Accounts und Beziehungen und führt sie anhand ihrer stabilen IDs zusammen. @param {object} request Anfrage mit importierter Datenbank. @returns {Promise<object>} Zusammengeführte Datenbank. */
  function mergeImport(request) {
    const imported = normalizeData(request.data);
    /** Übernimmt importierte Accounts und führt Beziehungen anhand ihrer ID zusammen. @param {object} data Aktueller Datenbankstand. @returns {object} Zusammengeführter Datenbankstand. */
    function applyImport(data) {
      for (const [did, account] of Object.entries(imported.accounts)) data.accounts[did] = account;
      const relationships = new Map();
      for (const relationship of data.relationships) relationships.set(relationship.id, relationship);
      for (const relationship of imported.relationships) relationships.set(relationship.id, relationship);
      data.relationships = Array.from(relationships.values());
      return data;
    }

    return updateData(applyImport);
  }

  /** Bearbeitet eine autorisierte Anfrage für die Account-Datenbank. @param {object} request Anfrage mit Operationstyp. @returns {Promise<object>} Antwortdaten für den Aufrufer. */
  async function handleRequest(request) {
    if (!request || typeof request.type !== "string") throw new Error("Ungültige Anfrage");
    if (request.type === "threadline-network-layout-get") return readNetworkLayout();
    if (request.type === "threadline-network-layout-save") return saveNetworkLayout(request);
    if (request.type === "threadline-accounts-get") return readData();
    if (request.type === "threadline-accounts-save-note") return saveNote(request);
    if (request.type === "threadline-accounts-save-relationship") return saveRelationship(request);
    if (request.type === "threadline-accounts-remove-relationship") return removeRelationship(request);
    if (request.type === "threadline-accounts-remove-account") return removeAccount(request);
    if (request.type === "threadline-accounts-import") return mergeImport(request);
    throw new Error("Unbekannte Account-Operation");
  }

  return { handleRequest };
})();
