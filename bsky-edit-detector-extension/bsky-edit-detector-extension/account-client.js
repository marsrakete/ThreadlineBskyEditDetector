"use strict";

/** Stellt lokale Account-Daten und öffentliche Profilabfragen für Erweiterungsseiten bereit. */
const ThreadlineAccountClient = (() => {
  const PROFILE_API_BASE = "https://public.api.bsky.app/xrpc";
  const publicProfileCache = new Map();

  /** Akzeptiert ausschließlich HTTPS-Adressen als öffentliche Avatarquelle. @param {unknown} value Avatar-Adresse aus einem öffentlichen Profil. @returns {string} Sichere Bildadresse oder leerer String. */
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

  /** Lädt öffentliche Profildaten und puffert sie anhand von Handle und DID. @param {string} actor Handle oder DID des Accounts. @returns {Promise<object>} Profil mit DID, Handle, Anzeigename und Avataradresse. */
  async function getPublicProfile(actor) {
    if (typeof actor !== "string" || !actor.trim()) throw new Error("Account-Kennung fehlt.");
    if (publicProfileCache.has(actor)) return publicProfileCache.get(actor);
    const query = new URLSearchParams({ actor });
    const response = await fetch(`${PROFILE_API_BASE}/app.bsky.actor.getProfile?${query.toString()}`, {
      credentials: "omit",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("Account-Profil konnte nicht geladen werden.");
    const profile = await response.json();
    if (!profile || typeof profile.did !== "string") throw new Error("Der Account hat keine gültige DID.");
    const result = {
      did: profile.did,
      handle: String(profile.handle || actor),
      displayName: String(profile.displayName || ""),
      avatar: getSafeAvatarUrl(profile.avatar),
    };
    publicProfileCache.set(actor, result);
    publicProfileCache.set(result.did, result);
    return result;
  }

  /** Sucht öffentliche Accounts über die Bluesky-Profileingabe. @param {string} query Suchtext aus Handle oder Name. @param {number} limit Maximale Zahl der Treffer. @returns {Promise<Array<object>>} Öffentliche Treffer mit DID, Name, Handle und Avatar. */
  async function searchPublicProfiles(query, limit) {
    if (typeof query !== "string" || !query.trim()) return [];
    let resultLimit = Math.floor(Number(limit));
    if (!Number.isFinite(resultLimit) || resultLimit < 1) resultLimit = 8;
    resultLimit = Math.min(resultLimit, 20);
    const params = new URLSearchParams({ q: query.trim(), limit: String(resultLimit) });
    const response = await fetch(`${PROFILE_API_BASE}/app.bsky.actor.searchActorsTypeahead?${params.toString()}`, {
      credentials: "omit",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) throw new Error("Account-Suche konnte nicht ausgeführt werden.");
    const payload = await response.json();
    if (!payload || !Array.isArray(payload.actors)) return [];
    const profiles = [];
    const seenDids = new Set();
    for (const profile of payload.actors) {
      if (!profile || typeof profile.did !== "string" || seenDids.has(profile.did)) continue;
      seenDids.add(profile.did);
      profiles.push({
        did: profile.did,
        handle: String(profile.handle || profile.did),
        displayName: String(profile.displayName || ""),
        avatar: getSafeAvatarUrl(profile.avatar),
      });
    }
    return profiles;
  }

  /** Sendet eine Account-Operation an den Service Worker und prüft die Antwort. @param {string} type Operationstyp. @param {object} details Zusätzliche Operationsdaten. @returns {Promise<object>} Ergebnisdaten der Operation. */
  async function send(type, details) {
    const response = await chrome.runtime.sendMessage({ ...details, type });
    if (!response || response.ok !== true) {
      let message = "Account-Daten konnten nicht geladen werden.";
      if (response && typeof response.error === "string") message = response.error;
      throw new Error(message);
    }
    return response.data;
  }

  /** Lädt alle gespeicherten Accounts und Beziehungen. Keine Parameter. @returns {Promise<object>} Lokale Account-Datenbank. */
  function getAll() {
    return send("threadline-accounts-get", {});
  }

  /** Lädt die gespeicherte Netzwerkansicht. Keine Parameter. @returns {Promise<object>} Lokale Knotenpositionen und Ansichtsparameter. */
  function getNetworkLayout() {
    return send("threadline-network-layout-get", {});
  }

  /** Speichert die manuelle Netzwerkansicht. @param {object} layout Positionen, Fokus-Account, Zoom und Scrollposition. @returns {Promise<object>} Bereinigte gespeicherte Ansicht. */
  function saveNetworkLayout(layout) {
    return send("threadline-network-layout-save", { layout });
  }

  /** Speichert Name und Mitglieder einer Bubble. @param {object} bubble Bubble-Datensatz mit ID, Name und Member-DIDs. @param {Array<object>} profiles Optionale Profilmetadaten der Bubble-Mitglieder. @returns {Promise<object>} Aktualisierte Account-Datenbank. */
  function saveBubble(bubble, profiles) {
    return send("threadline-accounts-save-bubble", { bubble, profiles });
  }

  /** Löscht eine Bubble, ohne ihre Accounts oder Beziehungen zu löschen. @param {string} id Bubble-ID. @returns {Promise<object>} Aktualisierte Account-Datenbank. */
  function removeBubble(id) {
    return send("threadline-accounts-remove-bubble", { id });
  }

  /** Speichert eine Notiz und die sichtbaren Profildaten zu einem Account. @param {object} profile Öffentliches Account-Profil mit DID. @param {string} note Private Freitextnotiz. @returns {Promise<object>} Aktualisierte Datenbank. */
  function saveNote(profile, note) {
    return send("threadline-accounts-save-note", {
      did: profile.did,
      handle: profile.handle,
      displayName: profile.displayName,
      note,
    });
  }

  /** Speichert eine beschriftete Beziehung vom gewählten Account zum Ziel-Account. @param {object} source Ausgangs-Account mit DID. @param {object} target Ziel-Account mit DID. @param {string} label Freie Beziehungsbeschriftung. @returns {Promise<object>} Aktualisierte Datenbank. */
  function saveRelationship(source, target, label) {
    return send("threadline-accounts-save-relationship", {
      fromDid: source.did,
      fromHandle: source.handle,
      fromDisplayName: source.displayName,
      toDid: target.did,
      toHandle: target.handle,
      toDisplayName: target.displayName,
      label,
    });
  }

  /** Löscht eine Beziehung anhand ihrer Kennung. @param {string} id Stabile Beziehungs-ID. @returns {Promise<object>} Aktualisierte Datenbank. */
  function removeRelationship(id) {
    return send("threadline-accounts-remove-relationship", { id });
  }

  /** Löscht einen Account samt seinen Beziehungen. @param {string} did DID des Accounts. @returns {Promise<object>} Aktualisierte Datenbank. */
  function removeAccount(did) {
    return send("threadline-accounts-remove-account", { did });
  }

  /** Importiert Daten durch Zusammenführen oder vollständiges Ersetzen. @param {object} data Importierte Account-Datenbank. @param {string} mode Importmodus: merge oder replace. @returns {Promise<object>} Importierte lokale Datenbank. */
  function importData(data, mode) {
    return send("threadline-accounts-import", { data, mode });
  }

  return { getAll, getNetworkLayout, getPublicProfile, searchPublicProfiles, saveNetworkLayout, saveBubble, removeBubble, saveNote, saveRelationship, removeRelationship, removeAccount, importData };
})();
