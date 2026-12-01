(() => {
  "use strict";

  const API_BASE = "https://public.api.bsky.app/xrpc";
  const POST_PATH_RE = /^\/profile\/([^/]+)\/post\/([^/?#]+)/;
  const POST_LINK_SELECTOR = 'a[href*="/profile/"][href*="/post/"]:not(.bsky-edit-detector-overlay *)';
  const NOTIFICATION_REPLY_SELECTOR = '[data-testid^="notification-reply-"]';
  const CACHE_TTL_MS = 10 * 60 * 1000;
  const MAX_PARALLEL = 4;
  const SCAN_DELAY_MS = 350;
  const PLC_DIRECTORY_URL = "https://plc.directory";
  const WSOCIAL_PDS_HOSTS = new Set(["pds.wsocial.network"]);
  const MUTUAL_STARDUST_SETTING = "mutualStardust";
  const MUTUAL_STARDUST_THEME_SETTING = "mutualStardustTheme";
  const THREAD_DATA_BUTTON_SETTING = "showThreadDataButton";
  const MUTUAL_STARDUST_COUNT_SETTING = "mutualStardustCount";
  const MIN_MUTUAL_STARDUST_COUNT = 10;
  const MAX_MUTUAL_STARDUST_COUNT = 50;
  const DEFAULT_MUTUAL_STARDUST_COUNT = 20;
  const STARDUST_THEMES = {
    stardust: { glyphs: ["✦", "✧", "⋆", "❋", "✺", "✨", "·"], color: "202, 138, 4" },
    space: { glyphs: ["🪐", "🌙", "☄️", "🚀", "🛸", "🌌", "⭐"], color: "124, 92, 220" },
    carnival: { glyphs: ["🎭", "🎉", "🎊", "🎈", "🥳", "🪅", "✨"], color: "219, 39, 119" },
    birthday: { glyphs: ["🎂", "🧁", "🎈", "🎉", "🎁", "🍰", "✨"], color: "236, 72, 153" },
    flowers: { glyphs: ["🌸", "🌼", "🌻", "🌷", "🦋", "🌿", "✨"], color: "219, 39, 119" },
    ocean: { glyphs: ["🐠", "🐚", "🫧", "🐬", "🪸", "🌊", "✨"], color: "8, 145, 178" },
    forest: { glyphs: ["🍃", "🍂", "🍄", "🌿", "🌱", "🦋", "✨"], color: "22, 120, 76" },
    disco: { glyphs: ["🪩", "💃", "🕺", "🎶", "🌈", "✨", "🎵"], color: "147, 51, 234" },
    halloween: { glyphs: ["🎃", "👻", "🦇", "🕸️", "🕷️", "🌙", "✨"], color: "234, 88, 12" },
    winter: { glyphs: ["❄️", "☃️", "⛄", "🧊", "🌨️", "⭐", "✨"], color: "37, 99, 235" },
  };

  const memoryCache = new Map();
  const pdsCache = new Map();
  const relationshipCache = new Map();
  const listMembershipCache = new Map();
  const pending = new Map();
  let activeRequests = 0;
  const queue = [];
  let scanTimer = null;
  let activeDialog = null;
  let mutualStardustSettingsTask = null;

  /** Plant einen gebündelten Durchlauf der sichtbaren Post-Links. Keine Parameter. @returns {void} */

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(scanPage, SCAN_DELAY_MS);
  }

  /** Zerlegt eine unterstützte Post-Adresse in Actor und Record-Schlüssel. @param {string} href Vollständige oder relative Post-Adresse. @returns {object|null} Aufgelöste Post-Daten oder null bei einer anderen Adresse. */
  function parsePostUrl(href) {
    let url;
    try {
      url = new URL(href, location.origin);
    } catch {
      return null;
    }

    if (!isSupportedPostHost(url.hostname)) return null;
    const match = url.pathname.match(POST_PATH_RE);
    if (!match) return null;

    return {
      actor: decodeURIComponent(match[1]),
      rkey: decodeURIComponent(match[2]),
      sourceUrl: url.href,
    };
  }

  /** Prüft, ob ein Host zu einer unterstützten Bluesky-Weboberfläche oder deren Subdomain gehört. @param {string} hostname Hostname aus einer Post-URL. @returns {boolean} Ob die URL für die Post-Erkennung unterstützt wird. */
  function isSupportedPostHost(hostname) {
    const host = hostname.toLowerCase();
    if (host === "bsky.app") return true;
    if (host === "mu.social" || host.endsWith(".mu.social")) return true;
    if (host === "cope.works") return true;
    if (host === "blacksky.app" || host.endsWith(".blacksky.app")) return true;
    if (host === "portal.eurosky.tech") return true;
    if (host === "eurosky.social" || host.endsWith(".eurosky.social")) return true;
    return false;
  }

  /** Liest die PDS-Adresse aus einem did:plc-Dokument. @param {object} didDocument DID-Dokument aus dem PLC-Verzeichnis. @returns {string} HTTPS-Ursprung oder leerer String. */
  function pdsFromDidDocument(didDocument) {
    if (!didDocument || !Array.isArray(didDocument.service)) return "";

    for (const service of didDocument.service) {
      if (!service || service.type !== "AtprotoPersonalDataServer") continue;
      if (typeof service.serviceEndpoint !== "string") continue;

      try {
        const endpoint = new URL(service.serviceEndpoint);
        if (endpoint.protocol === "https:") return endpoint.origin;
      } catch {
        continue;
      }
    }
    return "";
  }

  /** Ermittelt einmalig pro did:plc die veröffentlichte PDS-Adresse. @param {string} did Dezentrale Kennung des Kontos. @returns {Promise<string>} HTTPS-Ursprung oder leerer String bei unbekanntem PDS. */
  async function getPdsForDid(did) {
    if (!did.startsWith("did:plc:")) return "";
    if (pdsCache.has(did)) return pdsCache.get(did);

    const task = fetch(`${PLC_DIRECTORY_URL}/${encodeURIComponent(did)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    })
      .then(async (response) => {
        if (!response.ok) return "";
        const didDocument = await response.json();
        return pdsFromDidDocument(didDocument);
      })
      .catch(() => "");

    pdsCache.set(did, task);
    return task;
  }

  /** Prüft, ob eine PDS-Adresse zum bekannten WSocial-PDS gehört. @param {string} pds HTTPS-Ursprung einer PDS. @returns {boolean} Ob die PDS von WSocial betrieben wird. */
  function isWsocialPds(pds) {
    try {
      return WSOCIAL_PDS_HOSTS.has(new URL(pds).hostname.toLowerCase());
    } catch {
      return false;
    }
  }

  /** Prüft, ob ein Handle die öffentliche WSocial-Domain nutzt. @param {string} handle Handle eines Kontos. @returns {boolean} Ob das Handle auf wsocial.eu endet. */
  function isWsocialHandle(handle) {
    const normalized = String(handle || "").toLowerCase();
    if (normalized === "wsocial.eu") return true;
    return normalized.endsWith(".wsocial.eu");
  }

  /** Übersetzt eine Threadgate-Regel in einen lesbaren Antwortkreis. @param {object} rule Eintrag aus `threadgate.allow`. @returns {string} Deutscher Regelname oder leerer String. */
  function labelThreadgateRule(rule) {
    if (!rule || typeof rule.$type !== "string") return "";
    if (rule.$type === "app.bsky.feed.threadgate#mentionRule") return "Erwähnte";
    if (rule.$type === "app.bsky.feed.threadgate#followerRule") return "Follower";
    if (rule.$type === "app.bsky.feed.threadgate#followingRule") return "Gefolgte";
    if (rule.$type === "app.bsky.feed.threadgate#listRule") return "Liste";
    return "";
  }

  /** Fasst eine Threadgate-Antwortbeschränkung für die Anzeige zusammen. @param {object|null} record Threadgate-Record oder null. @returns {string} Hinweistext oder leerer String, wenn Antworten offen sind. */
  function getReplyRestriction(record) {
    if (!record || !Array.isArray(record.allow)) return "";
    if (record.allow.length === 0) return "Antworten gesperrt";

    const labels = [];
    for (const rule of record.allow) {
      const label = labelThreadgateRule(rule);
      if (label && !labels.includes(label)) labels.push(label);
    }
    if (labels.length === 0) return "Antworten eingeschränkt";
    return `Antworten nur für: ${labels.join(", ")}`;
  }

  /** Liest den optionalen Threadgate-Record eines Originalposts. @param {string} did DID des Post-Autors. @param {string} rkey Record-Schlüssel des Originalposts. @returns {Promise<object|null>} Threadgate-Record oder null, wenn keine Beschränkung gespeichert ist. */
  async function getThreadgateRecord(did, rkey) {
    const query = new URLSearchParams({
      repo: did,
      collection: "app.bsky.feed.threadgate",
      rkey,
    });
    const response = await fetch(`${API_BASE}/com.atproto.repo.getRecord?${query.toString()}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });

    if (response.status === 400 || response.status === 404) return null;
    if (!response.ok) throw new Error(`Threadgate request failed: ${response.status}`);

    const result = await response.json();
    if (!result || !result.value) return null;
    return result.value;
  }

  /** Liest ausschließlich die DID des lokal ausgewählten Bluesky-Kontos. Keine Parameter. @returns {string} DID des Kontos oder leerer String, wenn keine lesbare Sitzung vorliegt. */
  function getCurrentAccountDid() {
    try {
      const raw = localStorage.getItem("BSKY_STORAGE");
      if (!raw) return "";
      const session = JSON.parse(raw)?.session;
      const current = session?.currentAccount;
      if (!current || typeof current.did !== "string") return "";
      if (!current.did.startsWith("did:")) return "";
      return current.did;
    } catch {
      return "";
    }
  }

  /** Prüft, ob die eingeloggte DID in den Erwähnungen eines Posts steht. @param {object} record Post-Record mit optionalen Facets. @param {string} viewerDid DID des eingeloggten Kontos. @returns {boolean} Ob das Konto erwähnt wurde. */
  function postMentionsDid(record, viewerDid) {
    if (!record || !Array.isArray(record.facets) || !viewerDid) return false;

    for (const facet of record.facets) {
      if (!facet || !Array.isArray(facet.features)) continue;
      for (const feature of facet.features) {
        if (!feature || feature.$type !== "app.bsky.richtext.facet#mention") continue;
        if (feature.did === viewerDid) return true;
      }
    }
    return false;
  }

  /** Liest die öffentliche Beziehung zwischen dem eingeloggten Konto und dem Post-Autor. @param {string} viewerDid DID des eingeloggten Kontos. @param {string} authorDid DID des Post-Autors. @returns {Promise<object|null>} Beziehung oder null bei fehlender öffentlicher Antwort. */
  async function getRelationship(viewerDid, authorDid) {
    const key = `${viewerDid}:${authorDid}`;
    if (relationshipCache.has(key)) return relationshipCache.get(key);

    const task = xrpc("app.bsky.graph.getRelationships", {
      actor: viewerDid,
      others: authorDid,
    }).then((result) => {
      if (!result || !Array.isArray(result.relationships)) return null;
      for (const relationship of result.relationships) {
        if (relationship && relationship.did === authorDid) return relationship;
      }
      return null;
    });

    relationshipCache.set(key, task);
    return task;
  }

  /** Begrenzt eine gespeicherte Symbolanzahl auf den erlaubten Bereich. @param {unknown} value Gespeicherter Wert aus den Erweiterungseinstellungen. @returns {number} Ganze Symbolanzahl zwischen 10 und 50. */
  function normalizeMutualStardustCount(value) {
    const numericValue = Number(value);
    if (!Number.isInteger(numericValue)) return DEFAULT_MUTUAL_STARDUST_COUNT;
    if (numericValue < MIN_MUTUAL_STARDUST_COUNT) return MIN_MUTUAL_STARDUST_COUNT;
    if (numericValue > MAX_MUTUAL_STARDUST_COUNT) return MAX_MUTUAL_STARDUST_COUNT;
    return numericValue;
  }

  /** Liest die gespeicherten Einstellungen für Mutual-Sternenstaub höchstens einmal bis zur nächsten Änderung. Keine Parameter. @returns {Promise<{enabled: boolean, count: number}>} Schalterzustand und Symbolanzahl. */
  async function getMutualStardustSettings() {
    if (mutualStardustSettingsTask) return mutualStardustSettingsTask;

    const extensionChrome = globalThis.chrome;
    if (!extensionChrome || !extensionChrome.storage || !extensionChrome.storage.sync) {
      return { enabled: false, count: DEFAULT_MUTUAL_STARDUST_COUNT };
    }

    mutualStardustSettingsTask = extensionChrome.storage.sync.get({
      [MUTUAL_STARDUST_SETTING]: false,
      [MUTUAL_STARDUST_COUNT_SETTING]: DEFAULT_MUTUAL_STARDUST_COUNT,
      [MUTUAL_STARDUST_THEME_SETTING]: "stardust",
    })
      .then((settings) => {
        let theme = settings[MUTUAL_STARDUST_THEME_SETTING];
        if (!Object.hasOwn(STARDUST_THEMES, theme)) theme = "stardust";
        return {
          enabled: settings[MUTUAL_STARDUST_SETTING] === true,
          count: normalizeMutualStardustCount(settings[MUTUAL_STARDUST_COUNT_SETTING]),
          theme,
        };
      })
      .catch(() => ({ enabled: false, count: DEFAULT_MUTUAL_STARDUST_COUNT, theme: "stardust" }));
    return mutualStardustSettingsTask;
  }

  /** Prüft die öffentliche gegenseitige Folgebeziehung zum Post-Autor. @param {string} authorDid DID des Post-Autors. @returns {Promise<boolean>} Ob Autor und lokal eingeloggtes Konto ein Mutual sind. */
  async function isMutual(authorDid) {
    const viewerDid = getCurrentAccountDid();
    if (!viewerDid || viewerDid === authorDid) return false;

    try {
      const relationship = await getRelationship(viewerDid, authorDid);
      if (!relationship) return false;
      if (!relationship.following) return false;
      if (!relationship.followedBy) return false;
      return true;
    } catch {
      return false;
    }
  }

  /** Erzeugt oder findet das Template für einen einzelnen Mutual-Stern. Keine Parameter. @returns {HTMLTemplateElement} Wiederverwendbares Stern-Template. */
  function getMutualStardustTemplate() {
    const existing = document.getElementById("bsky-edit-detector-mutual-stardust-template");
    if (existing instanceof HTMLTemplateElement) return existing;

    const template = document.createElement("template");
    template.id = "bsky-edit-detector-mutual-stardust-template";
    const layer = document.createElement("span");
    layer.className = "bsky-edit-detector-mutual-stardust-layer";
    const star = document.createElement("span");
    star.className = "bsky-edit-detector-mutual-star";
    star.setAttribute("aria-hidden", "true");
    layer.appendChild(star);
    template.content.appendChild(layer);
    document.documentElement.appendChild(template);
    return template;
  }

  /** Wandelt einen Text in eine feste positive Zahl für die Sternpositionen um. @param {string} value Post-URI. @returns {number} Positive Ganzzahl. */
  function stardustSeed(value) {
    let seed = 0;
    for (const character of String(value || "")) {
      seed = (seed * 31 + character.charCodeAt(0)) >>> 0;
    }
    return seed;
  }

  /** Berechnet eine feste, zufällig wirkende Zahl zwischen null und eins. @param {number} seed Ausgangswert. @param {number} step Sternindex. @returns {number} Zahl im Bereich von null bis eins. */
  function stardustRandom(seed, step) {
    const value = (seed + step * 2654435761) >>> 0;
    return (value % 1000) / 1000;
  }

  /** Berechnet eine gleichmäßig über die Kartenhöhe verteilte Sternposition. @param {number} seed Fester Zufalls-Ausgangswert des Posts. @param {number} index Laufende Nummer des Sterns. @param {number} symbolCount Gesamtzahl der Symbole. @returns {number} Vertikale Position als Prozentwert. */
  function getStardustVerticalPosition(seed, index, symbolCount) {
    const bandSize = 88 / symbolCount;
    const verticalBand = 6 + bandSize * (index + 0.5);
    const verticalJitter = (stardustRandom(seed, index * 2 + 1) - 0.5) * bandSize * 0.5;
    return Math.round(verticalBand + verticalJitter);
  }

  /** Entfernt vorhandenen Mutual-Sternenstaub aus einem Post-Container. @param {Element|null} container Post-Container. @returns {void} */
  function removeMutualStardust(container) {
    if (!container) return;
    for (const layer of container.querySelectorAll(".bsky-edit-detector-mutual-stardust-layer")) {
      layer.remove();
    }
    container.classList.remove("bsky-edit-detector-has-mutual-stardust");
  }

  /** Rendert sanften Sternenstaub ausschließlich an Posts von Mutuals. @param {Element|null} container Post-Container. @param {string} authorDid DID des Post-Autors. @param {string} postUri AT-URI des Posts. @returns {Promise<void>} Abschluss der Bewertung und Darstellung. */
  async function renderMutualStardust(container, authorDid, postUri) {
    removeMutualStardust(container);
    if (!container) return;
    const stardustSettings = await getMutualStardustSettings();
    if (!stardustSettings.enabled) return;
    if (!(await isMutual(authorDid))) return;

    const seed = stardustSeed(postUri);
    const theme = STARDUST_THEMES[stardustSettings.theme];
    const template = getMutualStardustTemplate();
    container.classList.add("bsky-edit-detector-has-mutual-stardust");
    for (let index = 0; index < stardustSettings.count; index++) {
      const layer = template.content.firstElementChild.cloneNode(true);
      const star = layer.querySelector(".bsky-edit-detector-mutual-star");
      const horizontal = 3 + Math.round(stardustRandom(seed, index * 2) * 94);
      const vertical = getStardustVerticalPosition(seed, index, stardustSettings.count);
      const duration = 8000 + Math.round(stardustRandom(seed, index + 20) * 6000);
      const delay = -Math.round(stardustRandom(seed, index + 60) * duration);
      const glyphIndex = Math.floor(stardustRandom(seed, index + 40) * theme.glyphs.length);
      star.dataset.glyph = theme.glyphs[glyphIndex];
      star.style.setProperty("--stardust-color", theme.color);
      star.style.setProperty("--stardust-x", `${horizontal}%`);
      star.style.setProperty("--stardust-y", `${vertical}%`);
      star.style.setProperty("--stardust-duration", `${duration}ms`);
      star.style.setProperty("--stardust-delay", `${delay}ms`);
      container.appendChild(layer);
    }
  }

  /** Reagiert auf eine geänderte Sternenstaub-Einstellung und plant einen neuen Seitendurchlauf. Keine Parameter. @returns {void} */
  function refreshMutualStardust() {
    mutualStardustSettingsTask = null;
    for (const container of document.querySelectorAll("[data-bsky-edit-detector-current-post]")) {
      delete container.dataset.bskyEditDetectorCurrentPost;
    }
    for (const link of document.querySelectorAll('a[href*="/profile/"][href*="/post/"]')) {
      delete link.dataset.bskyEditDetectorChecked;
    }
    for (const container of document.querySelectorAll(".bsky-edit-detector-has-mutual-stardust")) {
      removeMutualStardust(container);
    }
    scheduleScan();
  }

  /** Prüft mit höchstens zehn öffentlichen Listenseiten, ob ein Konto Mitglied einer Antwortliste ist. @param {string} listUri AT-URI der Antwortliste. @param {string} viewerDid DID des eingeloggten Kontos. @returns {Promise<boolean|null>} true bei Mitgliedschaft, false bei vollständiger öffentlicher Liste, null bei unvollständiger Prüfung. */
  async function isOnReplyList(listUri, viewerDid) {
    const key = `${listUri}:${viewerDid}`;
    if (listMembershipCache.has(key)) return listMembershipCache.get(key);

    const task = (async () => {
      let cursor = "";
      for (let page = 0; page < 10; page++) {
        const params = { list: listUri, limit: "100" };
        if (cursor) params.cursor = cursor;
        const result = await xrpc("app.bsky.graph.getList", params);
        if (!result || !Array.isArray(result.items)) return null;
        for (const item of result.items) {
          if (item?.subject?.did === viewerDid) return true;
        }
        if (typeof result.cursor !== "string" || !result.cursor) return false;
        cursor = result.cursor;
      }
      return null;
    })();

    listMembershipCache.set(key, task);
    return task;
  }

  /** Ermittelt, ob die öffentliche Threadgate-Regel eine Antwort des eingeloggten Kontos zulässt. @param {object|null} threadgate Threadgate-Record oder null. @param {object} record Originaler Post-Record. @param {string} viewerDid DID des eingeloggten Kontos. @param {string} authorDid DID des Post-Autors. @returns {Promise<string>} Verständlicher persönlicher Antwortstatus. */
  async function getPersonalReplyStatus(threadgate, record, viewerDid, authorDid) {
    if (!viewerDid) return "Antwort für dich nicht prüfbar: kein eingeloggtes Konto";
    if (!threadgate || !Array.isArray(threadgate.allow)) return "Du kannst antworten";
    if (threadgate.allow.length === 0) return "Du kannst nicht antworten: Antworten gesperrt";
    if (postMentionsDid(record, viewerDid)) {
      for (const rule of threadgate.allow) {
        if (rule?.$type === "app.bsky.feed.threadgate#mentionRule") return "Du kannst antworten: Du bist erwähnt";
      }
    }

    let relationship;
    try {
      relationship = await getRelationship(viewerDid, authorDid);
    } catch {
      relationship = null;
    }

    if (!relationship) return "Antwort für dich nicht eindeutig bestimmbar";
    if (relationship?.blocking || relationship?.blockedBy || relationship?.blockingByList || relationship?.blockedByList) {
      return "Du kannst nicht antworten: Blockierung";
    }

    let hasUnknownRule = false;
    for (const rule of threadgate.allow) {
      if (!rule || typeof rule.$type !== "string") {
        hasUnknownRule = true;
        continue;
      }
      if (rule.$type === "app.bsky.feed.threadgate#followerRule") {
        if (!relationship) {
          hasUnknownRule = true;
          continue;
        }
        if (relationship.following) return "Du kannst antworten: Du folgst diesem Konto";
      }
      if (rule.$type === "app.bsky.feed.threadgate#followingRule") {
        if (!relationship) {
          hasUnknownRule = true;
          continue;
        }
        if (relationship.followedBy) return "Du kannst antworten: Das Konto folgt dir";
      }
      if (rule.$type === "app.bsky.feed.threadgate#listRule") {
        if (typeof rule.list !== "string" || !rule.list) {
          hasUnknownRule = true;
          continue;
        }
        try {
          const isMember = await isOnReplyList(rule.list, viewerDid);
          if (isMember === true) return "Du kannst antworten: Du bist auf der Antwortliste";
          if (isMember === null) hasUnknownRule = true;
        } catch {
          hasUnknownRule = true;
        }
      }
    }

    if (hasUnknownRule) return "Antwort für dich nicht eindeutig bestimmbar";
    return "Du kannst nicht antworten: Antwortkreis erlaubt dich nicht";
  }

  /** Fragt die öffentliche API ab und meldet das Ergebnis. @param {string} method XRPC-Methode. @param {object} params Suchparameter. @returns {Promise<object>} JSON-Antwort; wirft bei Fehlern. */
  async function xrpc(method, params) {
    const qs = new URLSearchParams(params);
    let response;
    try {
      response = await fetch(`${API_BASE}/${method}?${qs.toString()}`, {
        method: "GET",
        headers: { Accept: "application/json" },
      });
    } catch (error) {
      BskyEditDetectorConnection.reportRequest(method, "Netzwerkfehler");
      throw error;
    }

    if (!response.ok) {
      BskyEditDetectorConnection.reportRequest(method, `HTTP ${response.status}`);
      throw new Error(`${method} failed: ${response.status}`);
    }
    let data;
    try {
      data = await response.json();
    } catch (error) {
      BskyEditDetectorConnection.reportRequest(method, "Ungültige JSON-Antwort");
      throw error;
    }
    BskyEditDetectorConnection.reportRequest(method, `Erfolgreich · HTTP ${response.status}`);
    return data;
  }

  /** Löst einen Handle in die zugehörige DID auf. @param {string} actor Handle oder bereits vorhandene DID. @returns {Promise<string|null>} DID oder null bei unbekanntem Handle. */
  async function resolveHandleToDid(actor) {
    if (actor.startsWith("did:")) return actor;
    const data = await xrpc("com.atproto.identity.resolveHandle", { handle: actor });
    if (data && typeof data.did === "string") return data.did;
    return null;
  }

  /** Lädt einen Post und seine öffentlich sichtbaren direkten Antworten. @param {string} uri AT-URI des Posts. @returns {Promise<object|null>} Thread-Datensatz oder null. */
  async function getPostThread(uri) {
    const response = await xrpc("app.bsky.feed.getPostThread", {
      uri,
      depth: 1,
      parentHeight: 0,
    }, AbortSignal.timeout(5000));
    return response.thread;
  }

  /** Prüft, ob eine direkte Antwort dieselbe Post-URI mit einer anderen CID referenziert. @param {string} uri AT-URI des Posts. @param {string} cid Aktuelle Record-CID. @returns {Promise<boolean>} Ob eine sichtbare Antwort auf eine andere Fassung verweist. */
  async function hasDifferentReplyCid(uri, cid) {
    if (!cid) return false;
    try {
      const thread = await getPostThread(uri);
      if (!thread || !thread.post || thread.post.uri !== uri || thread.post.cid !== cid) return false;
      if (!Array.isArray(thread.replies)) return false;
      for (const reply of thread.replies) {
        const post = reply && reply.post;
        const parent = post && post.record && post.record.reply && post.record.reply.parent;
        if (!parent || parent.uri !== uri || typeof parent.cid !== "string") continue;
        if (parent.cid && parent.cid !== cid) return true;
      }
    } catch (error) {
      console.debug("Bsky Edit Detector: Antwortreferenzen konnten nicht geladen werden.", error);
    }
    return false;
  }

  /** Lädt, normalisiert und puffert Bearbeitungs-, PDS- und Antwortdaten eines Posts. @param {object} parsed Aufgelöste Post-URL. @param {Function|null} onActorDidResolved Optionale Rückruffunktion nach DID-Auflösung. @returns {Promise<object>} Bearbeitungs-, PDS- und Antwortdaten. */
  async function getPostEditInfo(parsed, onActorDidResolved) {
    const cacheKey = `${parsed.actor}/${parsed.rkey}`;
    const cached = memoryCache.get(cacheKey);
    if (cached && Date.now() - cached.time < CACHE_TTL_MS) {
      if (onActorDidResolved) onActorDidResolved(cached.value.actorDid);
      return cached.value;
    }

    if (pending.has(cacheKey)) {
      const value = await pending.get(cacheKey);
      if (onActorDidResolved) onActorDidResolved(value.actorDid);
      return value;
    }

    const task = enqueue(async () => {
      const did = await resolveHandleToDid(parsed.actor);
      if (!did) throw new Error("Could not resolve actor DID");
      if (onActorDidResolved) onActorDidResolved(did);

      const recordResponse = await xrpc("com.atproto.repo.getRecord", {
        repo: did,
        collection: "app.bsky.feed.post",
        rkey: parsed.rkey,
      });

      const record = recordResponse?.value;
      const isPost = record?.$type === "app.bsky.feed.post";
      const hasEditMetadata =
        isPost &&
        typeof record.originalText === "string" &&
        typeof record.updatedAt === "string";
      const uri = `at://${did}/app.bsky.feed.post/${parsed.rkey}`;
      const cid = String(recordResponse?.cid || "");
      const isEdited = hasEditMetadata || (isPost && await hasDifferentReplyCid(uri, cid));
      const pds = await getPdsForDid(did);
      const usesWsocialPds = isWsocialPds(pds);
      let replyRestriction = "";
      let personalReplyStatus = "";

      if (isPost && usesWsocialPds && !record.reply) {
        try {
          const threadgate = await getThreadgateRecord(did, parsed.rkey);
          replyRestriction = getReplyRestriction(threadgate);
          personalReplyStatus = await getPersonalReplyStatus(threadgate, record, getCurrentAccountDid(), did);
        } catch (error) {
          console.debug("Bsky Edit Detector: Threadgate konnte nicht geladen werden.", error);
          personalReplyStatus = "Antwort für dich derzeit nicht prüfbar";
        }
      }

      let text = "";
      let originalText = null;
      let createdAt = "";
      let updatedAt = "";
      if (isPost) {
        text = String(record.text || "");
        createdAt = String(record.createdAt || "");
      }
      if (hasEditMetadata) {
        originalText = String(record.originalText || "");
        updatedAt = String(record.updatedAt || "");
      }

      const value = {
        uri,
        cid,
        actorDid: did,
        sourceUrl: parsed.sourceUrl,
        isEdited,
        text,
        originalText,
        createdAt,
        updatedAt,
        pds,
        usesWsocialPds,
        usesWsocialHandle: isWsocialHandle(parsed.actor),
        replyRestriction,
        personalReplyStatus,
      };

      memoryCache.set(cacheKey, { time: Date.now(), value });
      return value;
    }).finally(() => pending.delete(cacheKey));

    pending.set(cacheKey, task);
    return task;
  }

  /** Stellt eine Netzaufgabe in die begrenzte Abrufwarteschlange. @param {Function} fn Asynchrone Aufgabe. @returns {Promise<unknown>} Ergebnis der eingeordneten Aufgabe. */
  function enqueue(fn) {
    return new Promise((resolve, reject) => {
      queue.push({ fn, resolve, reject });
      pumpQueue();
    });
  }

  /** Startet weitere wartende Netzaufgaben bis zum parallelen Limit. Keine Parameter. @returns {void} */
  function pumpQueue() {
    while (activeRequests < MAX_PARALLEL && queue.length > 0) {
      const job = queue.shift();
      activeRequests++;
      Promise.resolve()
        .then(job.fn)
        .then(job.resolve, job.reject)
        .finally(() => {
          activeRequests--;
          pumpQueue();
        });
    }
  }

  /** Zählt unterschiedliche Posts, auf die innerhalb eines Elements verlinkt wird. @param {Element} container Zu prüfender Vorfahr. @returns {number} Anzahl unterschiedlicher Post-Adressen. */
  function countDistinctPostLinks(container) {
    const posts = new Set();
    const links = container.querySelectorAll('a[href*="/profile/"][href*="/post/"]');
    for (const link of links) {
      const parsed = parsePostUrl(link.href);
      if (!parsed) continue;
      posts.add(`${parsed.actor}/${parsed.rkey}`);
    }
    return posts.size;
  }

  /** Findet den nächsten ausreichend großen Vorfahren mit Aktionsleiste und genau einem verlinkten Post. @param {HTMLAnchorElement} link Post-Link aus Bluesky oder einer kompatiblen Oberfläche. @returns {Element|null} Einzelne Post-Karte oder null, wenn sie nicht sicher erkannt wird. */
  function findInteractivePostContainer(link) {
    let ancestor = link.parentElement;
    while (ancestor && ancestor !== document.body) {
      const bounds = ancestor.getBoundingClientRect();
      const actionCount = ancestor.querySelectorAll('button, [role="button"]').length;
      const distinctPostCount = countDistinctPostLinks(ancestor);
      if (bounds.height >= 72 && actionCount >= 2 && distinctPostCount === 1) return ancestor;
      ancestor = ancestor.parentElement;
    }

    return null;
  }

  /** Findet den vollständigen, sichtbaren Karten-Container eines Post-Links. @param {HTMLAnchorElement} link Post-Link aus Bluesky oder einer kompatiblen Oberfläche. @returns {Element|null} Umfassender Post-Container oder eine einzelne interaktive Post-Karte. */
  function findPostContainer(link) {
    const notification = link.closest('[data-testid="notification"], [data-testid="notificationItem"], [data-testid="feedItem"]');
    if (notification) return notification;

    const feedItem = link.closest('[data-testid="feedItem"]');
    if (feedItem) return feedItem;

    const article = link.closest('article');
    if (article) return article;

    const roleArticle = link.closest('[role="article"]');
    if (roleArticle) return roleArticle;

    return findInteractivePostContainer(link);
  }

  /** Formatiert einen Zeitstempel für die sichtbare Bearbeitungsanzeige. @param {string} value ISO-Zeitstempel oder leerer Wert. @returns {string} Lesbares Datum oder der unveränderte Wert. */
  function formatDate(value) {
    if (!value) return "unbekannt";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "short",
      timeStyle: "short",
    }).format(date);
  }

  /** Fügt einen anklickbaren Bearbeitungshinweis an einen Post an. @param {Element} container Post-Container. @param {object} info Abgerufene Post-Informationen. @returns {void} */
  function addBadge(container, info) {
    if (!container || container.querySelector(":scope > .bsky-edit-detector-badge")) return;

    const badge = getEditBadgeTemplate().content.firstElementChild.cloneNode(true);
    let badgeText = "✏️ bearbeitet";
    if (info.updatedAt) {
      badgeText += ` · ${formatDate(info.updatedAt)}`;
    }
    badge.textContent = badgeText;
    badge.title = "Bearbeitungsdetails anzeigen";
    badge.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      showEditDialog(info);
    });

    const target = findInsertionPoint(container) || container;
    target.appendChild(badge);
  }

  /** Erstellt oder findet das DOM-Template für einen anklickbaren Bearbeitungshinweis. Keine Parameter. @returns {HTMLTemplateElement} Wiederverwendbares Badge-Template. */
  function getEditBadgeTemplate() {
    const existing = document.getElementById("bsky-edit-detector-edit-badge-template");
    if (existing instanceof HTMLTemplateElement) return existing;

    const template = document.createElement("template");
    template.id = "bsky-edit-detector-edit-badge-template";
    const badge = document.createElement("button");
    badge.type = "button";
    badge.className = "bsky-edit-detector-badge";
    template.content.appendChild(badge);
    document.documentElement.appendChild(template);
    return template;
  }

  /** Erstellt oder findet das DOM-Template für WSocial- und Antwort-Hinweise. Keine Parameter. @returns {HTMLTemplateElement} Wiederverwendbares Badge-Template. */
  function getSignalTemplate() {
    const existing = document.getElementById("bsky-edit-detector-signal-template");
    if (existing instanceof HTMLTemplateElement) return existing;

    const template = document.createElement("template");
    template.id = "bsky-edit-detector-signal-template";
    const badge = document.createElement("span");
    badge.className = "bsky-edit-detector-signal";
    badge.setAttribute("role", "status");
    template.content.appendChild(badge);
    document.documentElement.appendChild(template);
    return template;
  }

  /** Fügt einen einmaligen, nicht anklickbaren Hinweis an einen Post an. @param {Element} container Post-Container. @param {string} key Stabile Kennung gegen doppelte Hinweise. @param {string} text Sichtbarer Hinweistext. @param {string} variant CSS-Variante. @returns {void} */
  function addSignalBadge(container, key, text, variant) {
    if (!container) return;
    if (container.querySelector(`[data-bsky-edit-detector-signal="${key}"]`)) return;

    const badge = getSignalTemplate().content.firstElementChild.cloneNode(true);
    badge.dataset.bskyEditDetectorSignal = key;
    badge.classList.add(`bsky-edit-detector-signal--${variant}`);
    badge.textContent = text;

    const target = findInsertionPoint(container) || container;
    target.appendChild(badge);
  }

  /** Markiert WSocial-Hosting und die Antwortbeschränkung eines Originalposts. @param {Element} container Post-Container. @param {object} info Abgerufene Post-Informationen. @returns {void} */
  function addAccountSignals(container, info) {
    if (info.usesWsocialPds) {
      let pdsLabel = "WSocial-PDS";
      if (info.usesWsocialHandle) pdsLabel = "WSocial-PDS · WSocial-Handle";
      addSignalBadge(container, "wsocial-pds", pdsLabel, "provider");
    }

    if (info.replyRestriction) {
      addSignalBadge(container, "reply-restriction", info.replyRestriction, "restriction");
    }

    if (info.personalReplyStatus) {
      let variant = "reply-blocked";
      if (info.personalReplyStatus.startsWith("Du kannst antworten")) variant = "reply-possible";
      addSignalBadge(container, "personal-reply-status", info.personalReplyStatus, variant);
    }
  }

  /** Erstellt oder findet das Template für die Thread-Daten-Schaltfläche. Keine Parameter. @returns {HTMLTemplateElement} Wiederverwendbares Button-Template. */
  function getThreadDataButtonTemplate() {
    const existing = document.getElementById("bsky-edit-detector-thread-button-template");
    if (existing instanceof HTMLTemplateElement) return existing;
    const template = document.createElement("template");
    template.id = "bsky-edit-detector-thread-button-template";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bsky-edit-detector-thread-button";
    button.textContent = "Thread-Daten";
    template.content.appendChild(button);
    document.documentElement.appendChild(template);
    return template;
  }

  /** Fügt einen Button zum Öffnen der Thread-Daten in die Post-Karte ein. @param {Element|null} container Zugehörige Post-Karte. @param {object} parsed Aufgelöste Post-Adresse. @returns {void} */
  function addThreadDataButton(container, parsed) {
    if (!container) return;
    if (document.documentElement && document.documentElement.hasAttribute("data-bsky-edit-detector-hide-thread-data")) return;
    if (container.querySelector(".bsky-edit-detector-thread-button")) return;
    const button = getThreadDataButtonTemplate().content.firstElementChild.cloneNode(true);
    button.dataset.actor = parsed.actor;
    button.dataset.rkey = parsed.rkey;
    button.dataset.sourceUrl = parsed.sourceUrl;
    button.addEventListener("click", handleThreadDataButtonClick);
    const target = findInsertionPoint(container) || container;
    target.appendChild(button);
  }

  /** Öffnet die Thread-Daten zum angeklickten Post. @param {MouseEvent} event Klickereignis des Thread-Daten-Buttons. @returns {void} */
  function handleThreadDataButtonClick(event) {
    event.preventDefault();
    event.stopPropagation();
    const button = event.currentTarget;
    if (!(button instanceof HTMLButtonElement)) return;
    const parsed = {
      actor: button.dataset.actor,
      rkey: button.dataset.rkey,
      sourceUrl: button.dataset.sourceUrl,
    };
    void showThreadData(parsed);
  }

  /** Erstellt oder findet das Template für die Thread-Daten-Dialogstruktur. Keine Parameter. @returns {HTMLTemplateElement} Wiederverwendbares Dialog-Template. */
  function getThreadDataDialogTemplate() {
    const existing = document.getElementById("bsky-edit-detector-thread-dialog-template");
    if (existing instanceof HTMLTemplateElement) return existing;
    const template = document.createElement("template");
    template.id = "bsky-edit-detector-thread-dialog-template";
    const dialog = createThreadElement("dialog", "bsky-edit-detector-thread-dialog", "");
    dialog.setAttribute("aria-label", "Thread-Daten");
    const closeForm = document.createElement("form");
    closeForm.method = "dialog";
    closeForm.className = "bsky-edit-detector-actions";
    const closeButton = createThreadElement("button", "", "Schließen");
    closeButton.autofocus = true;
    closeForm.appendChild(closeButton);
    dialog.appendChild(closeForm);
    dialog.appendChild(createThreadElement("h2", "", "Thread-Daten"));
    const status = createThreadElement("p", "", "Thread-Daten werden geladen …");
    status.setAttribute("role", "status");
    dialog.appendChild(status);
    dialog.appendChild(createThreadElement("div", "bsky-edit-detector-thread-content", ""));
    template.content.appendChild(dialog);
    document.documentElement.appendChild(template);
    return template;
  }

  /** Erstellt oder findet das Template für eine Tabellenzeile mit CID-Referenzen. Keine Parameter. @returns {HTMLTemplateElement} Wiederverwendbares Tabellenzeilen-Template. */
  function getThreadDataRowTemplate() {
    const existing = document.getElementById("bsky-edit-detector-thread-row-template");
    if (existing instanceof HTMLTemplateElement) return existing;
    const template = document.createElement("template");
    template.id = "bsky-edit-detector-thread-row-template";
    const row = document.createElement("tr");
    const postCell = document.createElement("th");
    postCell.scope = "row";
    postCell.appendChild(createThreadElement("span", "", ""));
    postCell.appendChild(createThreadElement("code", "bsky-edit-detector-thread-uri", ""));
    row.appendChild(postCell);
    row.appendChild(createThreadElement("td", "bsky-edit-detector-thread-text", ""));
    row.appendChild(createThreadElement("td", "", ""));
    row.appendChild(createThreadElement("td", "", ""));
    row.appendChild(createThreadElement("td", "", ""));
    template.content.appendChild(row);
    document.documentElement.appendChild(template);
    return template;
  }

  /** Erstellt ein Thread-Daten-Element mit Klasse und sicherem Textinhalt. @param {string} tagName HTML-Elementname. @param {string} className Optionale CSS-Klasse. @param {string} text Sichtbarer Text. @returns {HTMLElement} Erzeugtes Element. */
  function createThreadElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  /** Rendert eine Thread-Referenzzelle mit URI, CID und Vergleich zum aktuellen Record. @param {HTMLTableCellElement} cell Zielzelle. @param {object|null} reference Parent- oder Root-Referenz. @param {string} uri URI des aktuellen Posts. @param {string} recordCid Aktuelle Record-CID. @returns {void} */
  function renderThreadReferenceCell(cell, reference, uri, recordCid) {
    cell.replaceChildren();
    if (!reference || !reference.uri || !reference.cid) {
      cell.textContent = "—";
      return;
    }
    cell.appendChild(createThreadElement("code", "", reference.uri));
    cell.appendChild(createThreadElement("code", "", reference.cid));
    if (reference.uri !== uri || !recordCid) return;
    let comparisonText = "CID weicht ab";
    let comparisonClass = "bsky-edit-detector-cid-mismatch";
    if (reference.cid === recordCid) {
      comparisonText = "Stimmt überein";
      comparisonClass = "bsky-edit-detector-cid-match";
    }
    cell.appendChild(createThreadElement("strong", comparisonClass, comparisonText));
  }

  /** Rendert eine Post- oder Antwortzeile mit aktuellen Parent- und Root-Referenzen. @param {HTMLTableSectionElement} body Tabelleninhalt. @param {object} view Öffentliche Post-Ansicht. @param {string} label Zeilentitel. @param {string} uri URI des betrachteten Posts. @param {string} recordCid Aktuelle Record-CID. @returns {void} */
  function appendThreadDataRow(body, view, label, uri, recordCid) {
    const row = getThreadDataRowTemplate().content.firstElementChild.cloneNode(true);
    const cells = row.querySelectorAll("th, td");
    cells[0].querySelector("span").textContent = label;
    cells[0].querySelector("code").textContent = String(view.uri || "");
    cells[1].textContent = String(view.record && view.record.text || "—");
    cells[2].textContent = String(view.cid || "—");
    const reply = view.record && view.record.reply;
    const parent = reply && reply.parent;
    const root = reply && reply.root;
    renderThreadReferenceCell(cells[3], parent, uri, recordCid);
    renderThreadReferenceCell(cells[4], root, uri, recordCid);
    body.appendChild(row);
  }

  /** Rendert Thread-Tabelle und Diagrammplatzhalter aus der öffentlichen Thread-Antwort. @param {HTMLElement} target Dialoginhalt. @param {object} thread Öffentlicher Thread. @param {object} record Aktueller Repository-Record samt CID. @param {string} uri URI des Posts. @returns {HTMLElement} Platzhalter für das Verlaufsdiagramm. */
  function renderThreadData(target, thread, record, uri) {
    const post = thread && thread.post;
    if (!post || post.uri !== uri) throw new Error("Post fehlt in der Thread-Antwort.");
    const currentCid = String(record.cid || "");
    const currentCidLine = createThreadElement("p", "", "");
    currentCidLine.appendChild(createThreadElement("strong", "", "Aktuelle Record-CID "));
    currentCidLine.appendChild(createThreadElement("code", "", currentCid || "—"));
    target.appendChild(currentCidLine);
    if (post.cid !== currentCid) {
      target.appendChild(createThreadElement("p", "", "Thread-Ansicht und Record liefern unterschiedliche CIDs."));
    }

    const diagramSection = document.createElement("section");
    diagramSection.setAttribute("aria-label", "Verlauf der Post-Fassungen");
    diagramSection.appendChild(createThreadElement("h3", "", "Verlauf der Post-Fassungen"));
    const diagram = createThreadElement("div", "bsky-edit-detector-thread-diagram", "Diagramm wird geladen …");
    diagramSection.appendChild(diagram);
    target.appendChild(diagramSection);

    const tableWrap = createThreadElement("div", "bsky-edit-detector-thread-table-wrap", "");
    tableWrap.tabIndex = 0;
    tableWrap.setAttribute("role", "region");
    tableWrap.setAttribute("aria-label", "CID-Referenzen");
    const table = createThreadElement("table", "bsky-edit-detector-thread-table", "");
    table.appendChild(createThreadElement("caption", "", "Post und direkte Antworten aus der öffentlichen Thread-Ansicht"));
    const headings = ["Post", "Text", "CID in der Thread-Ansicht", "Parent-Referenz", "Root-Referenz"];
    const head = document.createElement("thead");
    const headingRow = document.createElement("tr");
    for (let index = 0; index < headings.length; index++) {
      const heading = createThreadElement("th", "", headings[index]);
      heading.scope = "col";
      if (index === 1) heading.className = "bsky-edit-detector-thread-text-heading";
      headingRow.appendChild(heading);
    }
    head.appendChild(headingRow);
    table.appendChild(head);
    const body = document.createElement("tbody");
    appendThreadDataRow(body, post, "Ausgewählter Post", uri, currentCid);
    const replies = [];
    if (Array.isArray(thread.replies)) {
      for (const reply of thread.replies) {
        if (reply && reply.post) replies.push(reply.post);
      }
    }
    for (const reply of replies) {
      let replyLabel = "Antwort von @unbekannt";
      if (reply.author && reply.author.handle) replyLabel = `Antwort von @${reply.author.handle}`;
      appendThreadDataRow(body, reply, replyLabel, uri, currentCid);
    }
    table.appendChild(body);
    tableWrap.appendChild(table);
    target.appendChild(tableWrap);
    if (replies.length === 0) {
      target.appendChild(createThreadElement("p", "", "Keine direkten Antworten in der API-Antwort verfügbar."));
    }
    return diagram;
  }

  /** Erstellt eine Mermaid-Beschreibung der chronologischen Antworten und ihrer CID-Bezüge. @param {object} thread Öffentlicher Thread. @param {object} record Aktueller Repository-Record. @param {string} uri AT-URI des betrachteten Posts. @returns {string} Mermaid-Flowchart-Quelle. */
  function threadDiagramSource(thread, record, uri) {
    const cid = String(record.cid || "");
    const shortCid = (value) => String(value || "").replace(/[^a-z0-9]/gi, "").slice(0, 18);
    const lines = ["flowchart TB"];
    const post = thread.post;
    const currentText = String(record.value && record.value.text || "").replace(/[\"<>]/g, " ").slice(0, 180);
    lines.push(`current["Aktuelle Fassung<br/>CID ${shortCid(cid)}<br/>${currentText}"]`);
    let replyIndex = 0;
    const referencedVersions = new Map();
    if (Array.isArray(thread.replies)) {
      for (const reply of thread.replies) {
        const view = reply && reply.post;
        const parent = view && view.record && view.record.reply && view.record.reply.parent;
        if (!parent || parent.uri !== uri) continue;
        replyIndex += 1;
        const handle = String(view.author && view.author.handle || "unbekannt").replace(/[^a-z0-9.-]/gi, "");
        const text = String(view.record && view.record.text || "").replace(/[\"<>]/g, " ").slice(0, 180);
        const replyId = `reply${replyIndex}`;
        lines.push(`${replyId}["Antwort<br/>@${handle}<br/>Bezug auf CID ${shortCid(parent.cid)}<br/>${text}"]`);
        if (parent.cid !== cid) {
          let versionId = referencedVersions.get(parent.cid);
          if (!versionId) {
            versionId = `version${referencedVersions.size + 1}`;
            referencedVersions.set(parent.cid, versionId);
            lines.push(`${versionId}["Referenzierte Fassung<br/>CID ${shortCid(parent.cid)}<br/>Zeitpunkt unbekannt"]`);
          }
          lines.push(`${versionId} -.->|referenziert von| ${replyId}`);
        }
        lines.push(`current --> ${replyId}`);
      }
    }
    return lines.join("\n");
  }

  /** Rendert das Verlaufsdiagramm oder zeigt bei fehlender Mermaid-Bibliothek den Quelltext. @param {HTMLElement} target Diagrammplatzhalter. @param {object} thread Öffentlicher Thread. @param {object} record Aktueller Repository-Record. @param {string} uri AT-URI des Posts. @returns {Promise<void>} Abschluss des Renderns. */
  async function renderThreadDiagram(target, thread, record, uri) {
    const source = threadDiagramSource(thread, record, uri);
    const mermaid = globalThis.mermaid;
    try {
      if (!mermaid || !mermaid.render) throw new Error("Mermaid fehlt im Content-Script.");
      mermaid.initialize({ startOnLoad: false, securityLevel: "strict", htmlLabels: false, theme: "neutral" });
      const result = await mermaid.render(`threadline-diagram-${Date.now()}`, source);
      if (!target.isConnected) return;
      const parsedSvg = new DOMParser().parseFromString(result.svg, "image/svg+xml").documentElement;
      target.replaceChildren(document.importNode(parsedSvg, true));
    } catch (error) {
      if (!target.isConnected) return;
      const details = document.createElement("details");
      const summary = createThreadElement("summary", "", "Diagramm-Quelltext anzeigen");
      const code = createThreadElement("pre", "", source);
      const explanation = createThreadElement("p", "", "Das Diagramm konnte nicht gerendert werden.");
      details.append(summary, code);
      target.replaceChildren(explanation, details);
    }
  }

  /** Öffnet den Thread-Daten-Dialog, lädt Post und Antworten und zeigt Tabelle sowie Diagramm. @param {object} parsed Aufgelöste Post-Adresse. @returns {Promise<void>} Abschluss der Anzeige. */
  async function showThreadData(parsed) {
    const dialog = getThreadDataDialogTemplate().content.firstElementChild.cloneNode(true);
    const status = dialog.querySelector('[role="status"]');
    const content = dialog.querySelector(".bsky-edit-detector-thread-content");
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    document.body.appendChild(dialog);
    dialog.showModal();
    try {
      const did = await resolveHandleToDid(parsed.actor);
      if (!did || !dialog.open) return;
      const uri = `at://${did}/app.bsky.feed.post/${parsed.rkey}`;
      const [thread, record] = await Promise.all([
        getPostThread(uri),
        xrpc("com.atproto.repo.getRecord", { repo: did, collection: "app.bsky.feed.post", rkey: parsed.rkey }, AbortSignal.timeout(5000)),
      ]);
      if (!dialog.open) return;
      const diagram = renderThreadData(content, thread, record, uri);
      status.hidden = true;
      await renderThreadDiagram(diagram, thread, record, uri);
    } catch (error) {
      console.debug("Bsky Edit Detector: Thread-Daten konnten nicht geladen werden.", error);
      status.textContent = "Thread-Daten konnten nicht geladen werden. Schließe den Dialog und öffne ihn erneut.";
    }
  }

  /** Markiert einen Post einmalig, falls seine Daten nicht geladen werden konnten. @param {Element|null} container Zugehöriger Post-Container. @returns {void} */
  function addErrorMark(container) {
    if (!container || container.dataset.bskyEditDetectorError === "1") return;
    container.dataset.bskyEditDetectorError = "1";
  }

  /** Findet einen stabilen Einfügepunkt nahe Zeitstempel und Kopfbereich eines Posts. @param {Element} container Post-Container. @returns {Element} Ziel für Hinweise und Badges. */
  function findInsertionPoint(container) {
    const candidates = container.querySelectorAll("span, div");
    for (const el of candidates) {
      const text = (el.textContent || "").trim();
      if (/^\d+[smhd]$/.test(text) || text.includes(" ago") || text.includes("·")) {
        return el.parentElement || el;
      }
    }
    return container;
  }

  /** Zerlegt einen Text in Leerraum- und Inhaltssegmente für den Vergleich. @param {string} text Ausgangstext. @returns {Array<string>} Geordnete Textsegmente. */
  function tokenize(text) {
    return String(text || "").match(/\s+|[^\s]+/g) || [];
  }

  /** Berechnet einen wortweisen Longest-Common-Subsequence-Vergleich. @param {string} oldText Ursprünglicher Post-Text. @param {string} newText Aktueller Post-Text. @returns {{oldParts: Array<object>, newParts: Array<object>}} Markierte Segmente beider Texte. */
  function diffTokens(oldText, newText) {
    const oldTokens = tokenize(oldText);
    const newTokens = tokenize(newText);
    const n = oldTokens.length;
    const m = newTokens.length;
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));

    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (oldTokens[i] === newTokens[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
    }

    const oldParts = [];
    const newParts = [];
    let i = 0;
    let j = 0;

    while (i < n && j < m) {
      if (oldTokens[i] === newTokens[j]) {
        oldParts.push({ type: "equal", text: oldTokens[i] });
        newParts.push({ type: "equal", text: newTokens[j] });
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        oldParts.push({ type: "removed", text: oldTokens[i] });
        i++;
      } else {
        newParts.push({ type: "added", text: newTokens[j] });
        j++;
      }
    }

    while (i < n) oldParts.push({ type: "removed", text: oldTokens[i++] });
    while (j < m) newParts.push({ type: "added", text: newTokens[j++] });

    return { oldParts: mergeParts(oldParts), newParts: mergeParts(newParts) };
  }

  /** Fasst unmittelbar aufeinanderfolgende Vergleichssegmente gleicher Art zusammen. @param {Array<object>} parts Unverdichtete Segmente. @returns {Array<object>} Zusammengefasste Segmente. */
  function mergeParts(parts) {
    const merged = [];
    for (const part of parts) {
      const last = merged[merged.length - 1];
      if (last && last.type === part.type) last.text += part.text;
      else merged.push({ ...part });
    }
    return merged;
  }

  /** Rendert markierte Vergleichssegmente sicher per Textknoten. @param {Element} container Zielbereich im Dialog. @param {Array<object>} parts Vergleichssegmente. @returns {void} */
  function renderDiff(container, parts) {
    container.textContent = "";
    const fragment = document.createDocumentFragment();
    for (const part of parts) {
      const span = getDiffPartTemplate().content.firstElementChild.cloneNode(true);
      span.textContent = part.text;
      if (part.type === "added") span.className = "bsky-edit-detector-added";
      if (part.type === "removed") span.className = "bsky-edit-detector-removed";
      fragment.appendChild(span);
    }
    container.appendChild(fragment);
  }

  /** Erstellt oder findet das DOM-Template für ein Segment im Bearbeitungsvergleich. Keine Parameter. @returns {HTMLTemplateElement} Wiederverwendbares Segment-Template. */
  function getDiffPartTemplate() {
    const existing = document.getElementById("bsky-edit-detector-diff-part-template");
    if (existing instanceof HTMLTemplateElement) return existing;

    const template = document.createElement("template");
    template.id = "bsky-edit-detector-diff-part-template";
    template.content.appendChild(document.createElement("span"));
    document.documentElement.appendChild(template);
    return template;
  }

  /** Erstellt ein Element für die einmalige Struktur des Bearbeitungsdialog-Templates. @param {string} tagName HTML-Elementname. @param {string} className CSS-Klasse oder leerer String. @param {string} text Sichtbarer Text oder leerer String. @returns {HTMLElement} Neues strukturelles Dialog-Element. */
  function createEditDialogElement(tagName, className, text) {
    const element = document.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  /** Fügt eine beschriftete Metazeile in das Dialog-Template ein. @param {Element} parent Metadaten-Container. @param {string} label Sichtbare Beschriftung. @param {string} key Datenkennung für den Wert. @returns {void} */
  function appendEditDialogMetaField(parent, label, key) {
    const row = createEditDialogElement("div", "", "");
    row.appendChild(createEditDialogElement("span", "", label));
    const value = createEditDialogElement("strong", "", "");
    value.dataset.info = key;
    row.appendChild(value);
    parent.appendChild(row);
  }

  /** Fügt eine Seite des Textvergleichs in das Dialog-Template ein. @param {Element} parent Vergleichscontainer. @param {string} title Sichtbare Überschrift. @param {string} side Kennung für ursprünglichen oder aktuellen Text. @returns {void} */
  function appendEditDialogDiffPanel(parent, title, side) {
    const panel = createEditDialogElement("div", "bsky-edit-detector-panel", "");
    panel.appendChild(createEditDialogElement("h3", "", title));
    const text = createEditDialogElement("div", "bsky-edit-detector-text", "");
    text.dataset.side = side;
    panel.appendChild(text);
    parent.appendChild(panel);
  }

  /** Fügt einen Eintrag für hinzugefügte oder entfernte Textsegmente ein. @param {Element} parent Legenden-Container. @param {string} className CSS-Klasse für die Farbbox. @param {string} label Sichtbarer Legendeneintrag. @returns {void} */
  function appendEditDialogLegend(parent, className, label) {
    const entry = createEditDialogElement("span", "", "");
    entry.appendChild(createEditDialogElement("i", className, ""));
    entry.append(` ${label}`);
    parent.appendChild(entry);
  }

  /** Erstellt oder findet das vollständig strukturierte Template für den Bearbeitungsdialog. Keine Parameter. @returns {HTMLTemplateElement} Wiederverwendbares Dialog-Template. */
  function getEditDialogTemplate() {
    const existing = document.getElementById("bsky-edit-detector-dialog-template");
    if (existing instanceof HTMLTemplateElement) return existing;

    const template = document.createElement("template");
    template.id = "bsky-edit-detector-dialog-template";
    const overlay = createEditDialogElement("div", "bsky-edit-detector-overlay", "");
    const dialog = createEditDialogElement("section", "bsky-edit-detector-dialog", "");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", "Bearbeitungs-Details");

    const closeButton = createEditDialogElement("button", "bsky-edit-detector-close", "×");
    closeButton.type = "button";
    closeButton.setAttribute("aria-label", "Schließen");
    dialog.appendChild(closeButton);
    dialog.appendChild(createEditDialogElement("h2", "", "Bearbeitungs-Details"));
    dialog.appendChild(createEditDialogElement("p", "bsky-edit-detector-muted", "Dieser Post enthält eine Bearbeitung, die von Mu dokumentiert wurde."));

    const meta = createEditDialogElement("div", "bsky-edit-detector-meta", "");
    appendEditDialogMetaField(meta, "Erstellt:", "created-at");
    appendEditDialogMetaField(meta, "Geändert:", "updated-at");
    dialog.appendChild(meta);

    const urlSection = createEditDialogElement("div", "bsky-edit-detector-url", "");
    urlSection.appendChild(createEditDialogElement("strong", "", "Post-URL"));
    const postUrl = createEditDialogElement("a", "", "");
    postUrl.dataset.info = "post-url";
    postUrl.target = "_blank";
    postUrl.rel = "noreferrer";
    urlSection.appendChild(postUrl);
    dialog.appendChild(urlSection);

    const diffGrid = createEditDialogElement("div", "bsky-edit-detector-diff-grid", "");
    appendEditDialogDiffPanel(diffGrid, "Ursprünglicher Text", "old");
    appendEditDialogDiffPanel(diffGrid, "Aktueller Text", "new");
    dialog.appendChild(diffGrid);

    const legend = createEditDialogElement("div", "bsky-edit-detector-legend", "");
    appendEditDialogLegend(legend, "bsky-edit-detector-added", "Hinzugefügt");
    appendEditDialogLegend(legend, "bsky-edit-detector-removed", "Entfernt");
    dialog.appendChild(legend);

    const note = createEditDialogElement("p", "bsky-edit-detector-note", "Hinweis: Änderungen werden von Mu (mu.social) im ATProto-Record als ");
    note.appendChild(createEditDialogElement("code", "", "originalText"));
    note.append(" und ");
    note.appendChild(createEditDialogElement("code", "", "updatedAt"));
    note.append(" gespeichert.");
    dialog.appendChild(note);

    const actions = createEditDialogElement("div", "bsky-edit-detector-actions", "");
    const actionButton = createEditDialogElement("button", "", "Schließen");
    actionButton.type = "button";
    actions.appendChild(actionButton);
    dialog.appendChild(actions);
    overlay.appendChild(dialog);
    template.content.appendChild(overlay);
    document.documentElement.appendChild(template);
    return template;
  }

  /** Öffnet den Dialog mit dem Vergleich zwischen ursprünglichem und aktuellem Post-Text. @param {object} info Bearbeitungsdaten des Posts. @returns {void} */
  function showEditDialog(info) {
    closeEditDialog();

    const overlay = getEditDialogTemplate().content.firstElementChild.cloneNode(true);
    const dialog = overlay.querySelector(".bsky-edit-detector-dialog");

    let diff = null;
    if (typeof info.originalText === "string") diff = diffTokens(info.originalText, info.text);

    const description = dialog.querySelector(".bsky-edit-detector-muted");
    const legend = dialog.querySelector(".bsky-edit-detector-legend");
    const note = dialog.querySelector(".bsky-edit-detector-note");
    if (diff) {
      description.textContent = "Dieser Post enthält eine Bearbeitung, die in seinem Record dokumentiert wurde.";
    } else {
      description.textContent = "Eine direkte Antwort verweist auf eine andere Fassung dieses Posts. Der genaue Bearbeitungszeitpunkt ist unbekannt.";
      legend.hidden = true;
      note.textContent = "Die frühere Textfassung ist über die öffentlichen Postdaten nicht verfügbar.";
    }

    dialog.querySelector('[data-info="created-at"]').textContent = formatDate(info.createdAt);
    dialog.querySelector('[data-info="updated-at"]').textContent = formatDate(info.updatedAt);
    const postUrl = dialog.querySelector('[data-info="post-url"]');
    postUrl.href = info.sourceUrl;
    postUrl.textContent = info.sourceUrl;

    document.documentElement.appendChild(overlay);

    if (diff) {
      renderDiff(dialog.querySelector('[data-side="old"]'), diff.oldParts);
      renderDiff(dialog.querySelector('[data-side="new"]'), diff.newParts);
    } else {
      dialog.querySelector('[data-side="old"]').textContent = "Frühere Fassung nicht verfügbar.";
      dialog.querySelector('[data-side="new"]').textContent = info.text;
    }

    overlay.addEventListener("click", closeEditDialogOnOverlayClick);
    dialog.querySelector(".bsky-edit-detector-close").addEventListener("click", closeEditDialog);
    dialog.querySelector(".bsky-edit-detector-actions button").addEventListener("click", closeEditDialog);
    document.addEventListener("keydown", closeEditDialogOnEscape);

    activeDialog = { overlay };
  }

  /** Schließt den Dialog, wenn neben dem Dialogfenster in die Überlagerung geklickt wird. @param {MouseEvent} event Klickereignis der Überlagerung. @returns {void} */
  function closeEditDialogOnOverlayClick(event) {
    if (!activeDialog) return;
    if (event.target === activeDialog.overlay) closeEditDialog();
  }

  /** Schließt den geöffneten Dialog bei der Escape-Taste. @param {KeyboardEvent} event Tastaturereignis. @returns {void} */
  function closeEditDialogOnEscape(event) {
    if (event.key === "Escape") closeEditDialog();
  }

  /** Schließt den aktiven Bearbeitungsdialog und entfernt seine Ereignisbeobachtung. Keine Parameter. @returns {void} */
  function closeEditDialog() {
    if (!activeDialog) return;
    document.removeEventListener("keydown", closeEditDialogOnEscape);
    activeDialog.overlay.remove();
    activeDialog = null;
  }

  /** Lädt die Post-Informationen und fügt Bearbeitungs- sowie Kontohinweise ein. @param {object} parsed Aufgelöste Post-URL. @param {Element|null} container Zugehöriger Post-Container. @returns {Promise<void>} Abschluss der Verarbeitung. */
  async function processPost(parsed, container) {
    addThreadDataButton(container, parsed);
    try {
      const info = await getPostEditInfo(parsed);
      if (info.isEdited) addBadge(container, info);
      addAccountSignals(container, info);
      await renderMutualStardust(container, info.actorDid, info.uri);
    } catch (error) {
      console.debug("Bsky Edit Detector:", error);
      addErrorMark(container);
    }
  }

  /** Verarbeitet einen Post-Link in einer Übersicht höchstens einmal. @param {HTMLAnchorElement} link Post-Link aus der Seite. @returns {Promise<void>} Abschluss der Verarbeitung. */
  async function processLink(link) {
    if (link.dataset.bskyEditDetectorChecked === "1") return;
    const parsed = parsePostUrl(link.href);
    if (!parsed) return;

    link.dataset.bskyEditDetectorChecked = "1";
    const container = findPostContainer(link);
    await processPost(parsed, container);
  }

  /** Findet auf einer einzelnen Postseite zuerst den Container des aktuellen Posts. @param {object} parsed Aufgelöste URL des geöffneten Posts. @returns {Element|null} Passender Container oder null, solange die Seite noch lädt. */
  function findCurrentPostContainer(parsed) {
    const links = document.querySelectorAll('a[href*="/profile/"][href*="/post/"]');
    for (const link of links) {
      const candidate = parsePostUrl(link.href);
      if (!candidate) continue;
      if (candidate.actor === parsed.actor && candidate.rkey === parsed.rkey) {
        return findPostContainer(link);
      }
    }

    return null;
  }

  /** Verarbeitet den in der Adressleiste geöffneten Post, auch ohne Feed-Link. Keine Parameter. @returns {void} */
  function processCurrentPostPage() {
    const parsed = parsePostUrl(location.href);
    if (!parsed) return;

    const container = findCurrentPostContainer(parsed);
    if (!container) return;
    const key = `${parsed.actor}/${parsed.rkey}`;
    if (container.dataset.bskyEditDetectorCurrentPost === key) return;

    container.dataset.bskyEditDetectorCurrentPost = key;
    void processPost(parsed, container);
  }

  /** Durchsucht Feed-Links und verarbeitet zusätzlich den direkt geöffneten Post. Keine Parameter. @returns {void} */
  function scanPage() {
    const links = Array.from(document.querySelectorAll('a[href*="/profile/"][href*="/post/"]'));
    for (const link of links) processLink(link);
    processCurrentPostPage();
  }

  /** Entfernt beim Wiederherstellen einer Verlaufsseite alte Dekorationsflächen und startet die Erkennung erneut. Keine Parameter. @returns {void} */
  function refreshAfterHistoryNavigation() {
    refreshMutualStardust();
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("pageshow", refreshAfterHistoryNavigation);
  window.addEventListener("popstate", refreshAfterHistoryNavigation);

  const extensionChrome = globalThis.chrome;
  if (extensionChrome?.storage?.onChanged) {
    extensionChrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== "sync") return;
      const hasStardustChange = Boolean(changes[MUTUAL_STARDUST_SETTING] || changes[MUTUAL_STARDUST_COUNT_SETTING] || changes[MUTUAL_STARDUST_THEME_SETTING]);
      const hasThreadDataChange = Boolean(changes[THREAD_DATA_BUTTON_SETTING]);
      if (hasStardustChange) refreshMutualStardust();
      if (hasThreadDataChange) {
        if (changes[THREAD_DATA_BUTTON_SETTING].newValue === false) document.documentElement.setAttribute("data-bsky-edit-detector-hide-thread-data", "");
        else document.documentElement.removeAttribute("data-bsky-edit-detector-hide-thread-data");
        scheduleScan();
      }
    });
    extensionChrome.storage.sync.get({ [THREAD_DATA_BUTTON_SETTING]: true }).then((settings) => {
      if (settings[THREAD_DATA_BUTTON_SETTING] === false) document.documentElement.setAttribute("data-bsky-edit-detector-hide-thread-data", "");
    }).catch(() => {});
  }

  scanPage();
})();
