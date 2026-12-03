"use strict";

const networkTemplate = document.querySelector("#threadline-network-page-template");
document.body.appendChild(networkTemplate.content.cloneNode(true));

const networkPage = document.querySelector(".threadline-network");
const centerSelect = networkPage.querySelector("[data-center]");
const bubbleOptions = networkPage.querySelector("[data-bubble-options]");
const bubbleSelect = networkPage.querySelector("[data-bubble-select]");
const showExternalToggle = networkPage.querySelector("[data-show-external]");
const showAllOverlapsToggle = networkPage.querySelector("[data-show-all-overlaps]");
const showEdgeLabelsToggle = networkPage.querySelector("[data-show-edge-labels]");
const showEdgeArrowsToggle = networkPage.querySelector("[data-show-edge-arrows]");
const networkStatus = networkPage.querySelector("[data-status]");
const emptyMessage = networkPage.querySelector("[data-empty]");
const networkViewport = networkPage.querySelector("[data-network-scroll]");
const networkWorld = networkPage.querySelector("[data-network-world]");
const networkCanvas = networkPage.querySelector("[data-network-canvas]");
const edgeSvg = networkPage.querySelector("[data-edges]");
const edgeLines = networkPage.querySelector("[data-edge-lines]");
const edgeLabels = networkPage.querySelector("[data-edge-labels]");
const networkNodes = networkPage.querySelector("[data-nodes]");
const bubbleZones = networkPage.querySelector("[data-bubble-zones]");
const zoomLevel = networkPage.querySelector("[data-zoom-level]");
let networkData = { accounts: {}, relationships: [], bubbles: [] };
let graphAccounts = [];
let graphRelationships = [];
let activeBubbles = [];
let activeViewIncludesExternal = false;
let networkLayout = { positions: {}, bubblePositions: {}, selectedBubbleIds: [], showExternalAccounts: false, showAllOverlaps: false, showEdgeLabels: true, showEdgeArrows: true, zoom: 1, centerDid: "", scrollLeft: 0, scrollTop: 0, hasSavedView: false };
let networkPositions = new Map();
let networkNodeElements = new Map();
let networkEdgeElements = new Map();
let bubbleZoneElements = new Map();
let graphSize = { width: 900, height: 620 };
let networkZoom = 1;
let dragState = null;
let layoutSaveTimer = null;
const NETWORK_EXPANSION_MARGIN = 180;
const NETWORK_EXPANSION_STEP = 500;
const NETWORK_ACCOUNT_PREVIEW_DELAY = 850;
let networkAccountPreview = null;
let networkAccountPreviewTimer = null;
let networkAccountPreviewCloseTimer = null;
let hoveredNetworkAccount = null;

/** Klont ein Verzeichnis-Template für einen Knoten oder eine Kantenbeschriftung. @param {string} templateId ID des Templates. @returns {Element} Geklonter Template-Inhalt. */
function cloneNetworkTemplate(templateId) {
  const template = document.getElementById(templateId);
  if (!(template instanceof HTMLTemplateElement)) throw new Error(`Vorlage fehlt: ${templateId}`);
  return template.content.firstElementChild.cloneNode(true);
}

/** Erstellt eine lesbare Beschriftung für einen Account. @param {object} account Gespeicherte Account-Metadaten. @returns {string} Anzeigename, Handle oder DID. */
function getNetworkAccountLabel(account) {
  if (account.displayName) return account.displayName;
  if (account.handle) return `@${account.handle}`;
  return account.did;
}

/** Ermittelt die Accounts, die mindestens einer gespeicherten Beziehung angehören. @param {object} data Lokale Account-Datenbank. @returns {Array<object>} Netzwerk-Accounts mit gespeicherten Metadaten. */
function getConnectedAccounts(data) {
  const connectedDids = new Set();
  for (const relationship of data.relationships) {
    connectedDids.add(relationship.fromDid);
    connectedDids.add(relationship.toDid);
  }
  const accounts = [];
  for (const did of connectedDids) {
    let account = data.accounts[did];
    if (!account) account = { did, handle: did, displayName: "", note: "" };
    accounts.push(account);
  }
  return accounts;
}

/** Rendert die Checkboxen für die gespeicherten Bubbles und ihre aktuelle Auswahl. @returns {void} */
function renderBubbleOptions() {
  bubbleOptions.replaceChildren();
  let bubbles = [];
  if (Array.isArray(networkData.bubbles)) bubbles = networkData.bubbles;
  bubbleSelect.hidden = bubbles.length === 0;
  for (const bubble of bubbles) {
    const option = cloneNetworkTemplate("threadline-network-bubble-option-template");
    const checkbox = option.querySelector("[data-bubble-id]");
    checkbox.value = bubble.id;
    checkbox.checked = networkLayout.selectedBubbleIds.includes(bubble.id);
    option.querySelector("[data-bubble-name]").textContent = bubble.name;
    bubbleOptions.appendChild(option);
  }
  showExternalToggle.checked = networkLayout.showExternalAccounts;
  showAllOverlapsToggle.checked = networkLayout.showAllOverlaps === true;
}

/** Liefert aktuell angehakte Bubbles in der gewählten Anzeigereihenfolge. @returns {Array<object>} Ausgewählte Bubble-Datensätze. */
function getSelectedBubbles() {
  const selectedIds = new Set();
  for (const checkbox of bubbleOptions.querySelectorAll("input[data-bubble-id]:checked")) selectedIds.add(checkbox.value);
  const selected = [];
  for (const bubble of networkData.bubbles || []) {
    if (selectedIds.has(bubble.id)) selected.push(bubble);
  }
  return selected;
}

/** Baut den Graph aus ausgewählten Bubble-Mitgliedern sowie optional allen weiteren bekannten Accounts und Beziehungen. @param {Array<object>} bubbles Ausgewählte Bubbles. @param {boolean} includeExternal Ob alle nicht ausgewählten Accounts und ihre Beziehungen erscheinen. @returns {{accounts:Array<object>,relationships:Array<object>}} Gefilterte Graphdaten. */
function buildBubbleGraph(bubbles, includeExternal) {
  const memberDids = new Set();
  for (const bubble of bubbles) {
    for (const did of bubble.memberDids) memberDids.add(did);
  }
  const visibleDids = new Set(memberDids);
  if (includeExternal) {
    for (const did of Object.keys(networkData.accounts || {})) visibleDids.add(did);
    for (const bubble of networkData.bubbles || []) {
      for (const did of bubble.memberDids) visibleDids.add(did);
    }
    for (const relationship of networkData.relationships) {
      visibleDids.add(relationship.fromDid);
      visibleDids.add(relationship.toDid);
    }
  }
  const relationships = [];
  for (const relationship of networkData.relationships) {
    const sourceVisible = visibleDids.has(relationship.fromDid);
    const targetVisible = visibleDids.has(relationship.toDid);
    if (sourceVisible && targetVisible) {
      if (includeExternal || (memberDids.has(relationship.fromDid) && memberDids.has(relationship.toDid))) {
        relationships.push(relationship);
      }
    }
  }
  const accounts = [];
  for (const did of visibleDids) {
    let account = networkData.accounts[did];
    if (!account) account = { did, handle: did, displayName: "", note: "" };
    accounts.push(account);
  }
  return { accounts, relationships };
}

/** Wählt bei einer Bubble-Auswahl den Account mit den meisten Beziehungen innerhalb der Gruppe(n). @param {Array<object>} bubbles Ausgewählte Bubbles. @param {Array<object>} relationships Sichtbare Beziehungen. @returns {string} DID des am stärksten verknüpften Mitglieds. */
function getBubbleCenterDid(bubbles, relationships) {
  const memberDids = new Set();
  for (const bubble of bubbles) {
    for (const did of bubble.memberDids) memberDids.add(did);
  }
  const internalRelationships = relationships.filter((relationship) => memberDids.has(relationship.fromDid) && memberDids.has(relationship.toDid));
  const accounts = [];
  for (const did of memberDids) {
    let account = networkData.accounts[did];
    if (!account) account = { did, handle: did, displayName: "", note: "" };
    accounts.push(account);
  }
  return getSuggestedCenterDid(accounts, internalRelationships);
}

/** Rendert die ausgewählte Bubble-Kombination oder das gesamte bisherige Netzwerk. @param {boolean} chooseNewCenter Ob ein Fokus anhand der Auswahl neu bestimmt werden soll. @returns {void} */
function renderSelectedBubbleView(chooseNewCenter) {
  stashCurrentNetworkPositions();
  if (chooseNewCenter) networkLayout.hasSavedView = false;
  activeBubbles = getSelectedBubbles();
  const includeExternal = showExternalToggle.checked;
  const viewKey = getNetworkViewKey(activeBubbles, includeExternal);
  let shouldFitBubbleView = false;
  if (chooseNewCenter) {
    networkLayout.positions = {};
    networkLayout.hasSavedView = false;
    networkLayout.scrollLeft = 0;
    networkLayout.scrollTop = 0;
    shouldFitBubbleView = true;
  } else if (networkLayout.viewPositions && networkLayout.viewPositions[viewKey]) {
    networkLayout.positions = { ...networkLayout.viewPositions[viewKey] };
  } else if (activeBubbles.length > 0 || includeExternal) {
    networkLayout.positions = {};
    networkLayout.hasSavedView = false;
    networkLayout.scrollLeft = 0;
    networkLayout.scrollTop = 0;
    shouldFitBubbleView = true;
    for (const bubble of activeBubbles) delete networkLayout.bubblePositions[bubble.id];
  }
  activeViewIncludesExternal = includeExternal;
  networkLayout.selectedBubbleIds = activeBubbles.map((bubble) => bubble.id);
  networkLayout.showExternalAccounts = includeExternal;
  let accounts = getConnectedAccounts(networkData);
  let relationships = networkData.relationships;
  let centerDid = networkLayout.centerDid;
  if (activeBubbles.length > 0 || includeExternal) {
    const graph = buildBubbleGraph(activeBubbles, includeExternal);
    accounts = graph.accounts;
    relationships = graph.relationships;
    if (activeBubbles.length > 0 && (chooseNewCenter || !accounts.some((account) => account.did === centerDid))) {
      centerDid = getBubbleCenterDid(activeBubbles, relationships);
    }
  }
  renderNetworkPage(accounts, relationships, centerDid);
  if (shouldFitBubbleView) fitNetworkViewToViewport();
  scheduleNetworkLayoutSave();
}

/** Erstellt einen stabilen Schlüssel für gespeicherte Positionen der Bubble-Auswahl und Außen-Accounts-Ansicht. @param {Array<object>} bubbles Ausgewählte Bubbles. @param {boolean} includeExternal Ob externe Accounts sichtbar sind. @returns {string} Schlüssel für alle oder die ausgewählten Bubbles und Ansichtsvariante. */
function getNetworkViewKey(bubbles, includeExternal) {
  let overlapKey = "primary-membership";
  if (showAllOverlapsToggle.checked) overlapKey = "all-memberships";
  if (bubbles.length === 0) {
    if (includeExternal) return `all:external-v1:${overlapKey}`;
    return `all:${overlapKey}`;
  }
  const ids = bubbles.map((bubble) => bubble.id).sort();
  let externalKey = "members-v3";
  if (includeExternal) externalKey = "external-v3";
  return `bubbles:${ids.join(",")}:${externalKey}:${overlapKey}`;
}

/** Sichert die aktuellen Knotenpositionen unter dem Schlüssel der gerade sichtbaren Netzwerkauswahl. Keine Parameter. @returns {void} */
function stashCurrentNetworkPositions() {
  if (!networkPositions.size) return;
  if (!networkLayout.viewPositions) networkLayout.viewPositions = {};
  const positions = {};
  for (const [did, position] of networkPositions) positions[did] = { x: position.x, y: position.y };
  stashCurrentMembershipPositions();
  networkLayout.viewPositions[getNetworkViewKey(activeBubbles, activeViewIncludesExternal)] = positions;
}

/** Übernimmt manuell verschobene Mitgliedskopien in die Bubble-spezifische Ansicht. Keine Parameter. @returns {void} */
function stashCurrentMembershipPositions() {
  if (!networkLayout.membershipPositions) networkLayout.membershipPositions = {};
  for (const node of networkNodes.querySelectorAll('.threadline-network-node[data-replica="true"]')) {
    const bubbleId = node.dataset.bubbleId;
    const did = node.dataset.did;
    if (!networkLayout.membershipPositions[bubbleId]) networkLayout.membershipPositions[bubbleId] = {};
    networkLayout.membershipPositions[bubbleId][did] = { x: Number(node.dataset.x), y: Number(node.dataset.y) };
  }
}

/** Reagiert auf geänderte Bubble- oder Außenverbindungs-Auswahl. Keine Parameter. @returns {void} */
function handleBubbleSelectionChange() {
  renderSelectedBubbleView(true);
}

/** Schaltet die Beziehungstexte ein oder aus und speichert die Auswahl. @param {Event} event Änderungsereignis des Kontrollkästchens. @returns {void} */
function handleEdgeLabelVisibilityChange(event) {
  const shouldShowLabels = event.currentTarget.checked;
  edgeLabels.hidden = !shouldShowLabels;
  networkLayout.showEdgeLabels = shouldShowLabels;
  scheduleNetworkLayoutSave();
}

/** Schaltet Beziehungslinien samt Pfeilspitzen ein oder aus und speichert die Auswahl. @param {Event} event Änderungsereignis des Kontrollkästchens. @returns {void} */
function handleEdgeArrowVisibilityChange(event) {
  const shouldShowArrows = event.currentTarget.checked;
  edgeSvg.hidden = !shouldShowArrows;
  edgeSvg.classList.toggle("is-hidden", !shouldShowArrows);
  networkLayout.showEdgeArrows = shouldShowArrows;
  scheduleNetworkLayoutSave();
}

/** Schaltet zusätzliche Karten für jede ausgewählte Bubble-Mitgliedschaft um. @param {Event} event Änderungsereignis des Kontrollkästchens. @returns {void} */
function handleAllOverlapVisibilityChange(event) {
  networkLayout.showAllOverlaps = event.currentTarget.checked;
  renderSelectedBubbleView(true);
}

/** Wählt standardmäßig den Account mit den meisten direkten Beziehungen als Mittelpunkt. @param {Array<object>} accounts Accounts im Netzwerk. @param {Array<object>} relationships Gespeicherte Verbindungen. @returns {string} DID des am stärksten verknüpften Accounts oder leerer String. */
function getSuggestedCenterDid(accounts, relationships) {
  let bestDid = "";
  let highestDegree = -1;
  for (const account of accounts) {
    let degree = 0;
    for (const relationship of relationships) {
      if (relationship.fromDid === account.did || relationship.toDid === account.did) degree++;
    }
    if (degree > highestDegree) {
      highestDegree = degree;
      bestDid = account.did;
    }
  }
  return bestDid;
}

/** Berechnet den Bubble-Durchmesser passend zum radialen Mitgliederlayout. @param {object} bubble Bubble-Datensatz mit memberDids. @returns {number} Benötigter Kreisdurchmesser in Diagrammpixeln. */
function getBubbleDiameter(bubble) {
  const memberCount = getAccountsAssignedToBubble(bubble.id).length;
  let distributedMemberCount = memberCount;
  let distributionArc = Math.PI * 2;
  if (activeBubbles.length > 1) distributionArc = (220 * Math.PI) / 180;
  else distributedMemberCount = Math.max(0, memberCount - 1);
  const memberRadius = Math.max(170, (distributedMemberCount * 190) / distributionArc);
  return Math.max(560, (memberRadius + 110) * 2);
}

/** Wählt die Haupt-Bubble für einen Account aus der aktiven Auswahl. @param {string} did Account-DID. @param {Map<string, Array<string>>} membershipByDid Mitgliedschaften nach DID. @returns {string} Bubble-ID für die Hauptkarte oder leerer String. */
function getPrimaryBubbleId(did, membershipByDid) {
  const membershipIds = membershipByDid.get(did) || [];
  if (membershipIds.length === 0) return "";
  return membershipIds[0];
}

/** Liefert die erste aktive Bubble, zu der ein Account gehört. @param {string} did Account-DID. @returns {string} Bubble-ID der Hauptkarte oder leerer String. */
function getAccountPrimaryBubbleId(did) {
  for (const bubble of activeBubbles) {
    if (bubble.memberDids.includes(did)) return bubble.id;
  }
  return "";
}

/** Begrenzt eine Kartenposition so, dass die ganze Karte innerhalb des Bubble-Kreises bleibt. @param {{x:number,y:number}} position Vorgeschlagene Kartenmitte. @param {string} bubbleId Zugehörige Bubble. @returns {{x:number,y:number}} Unveränderte oder nach innen verschobene Kartenmitte. */
function constrainAccountPositionToBubble(position, bubbleId) {
  const bubblePosition = networkLayout.bubblePositions[bubbleId];
  const zone = bubbleZoneElements.get(bubbleId);
  if (!bubblePosition || !zone) return position;

  const deltaX = position.x - bubblePosition.x;
  const deltaY = position.y - bubblePosition.y;
  const distance = Math.hypot(deltaX, deltaY);
  let unitX = 0;
  let unitY = -1;
  if (distance > 0) {
    unitX = deltaX / distance;
    unitY = deltaY / distance;
  }

  const halfWidth = 90;
  const halfHeight = 30;
  const cardExtent = halfWidth * Math.abs(unitX) + halfHeight * Math.abs(unitY);
  const circleRadius = Number(zone.dataset.diameter) / 2;
  const maximumDistance = Math.max(0, circleRadius - cardExtent - 20);
  if (distance <= maximumDistance) return position;

  return {
    x: bubblePosition.x + unitX * maximumDistance,
    y: bubblePosition.y + unitY * maximumDistance,
  };
}

/** Korrigiert gespeicherte Haupt- und Mitgliedskartenpositionen für aktive Bubbles. @param {Array<object>} accounts Aktuell dargestellte Accounts. @returns {void} */
function constrainSavedBubbleAccountPositions(accounts) {
  for (const account of accounts) {
    const primaryBubbleId = getAccountPrimaryBubbleId(account.did);
    if (primaryBubbleId) {
      const position = networkPositions.get(account.did);
      if (position) networkPositions.set(account.did, constrainAccountPositionToBubble(position, primaryBubbleId));
    }

    for (const bubble of activeBubbles) {
      if (!bubble.memberDids.includes(account.did)) continue;
      const savedPosition = networkLayout.membershipPositions[bubble.id] && networkLayout.membershipPositions[bubble.id][account.did];
      if (!savedPosition) continue;
      networkLayout.membershipPositions[bubble.id][account.did] = constrainAccountPositionToBubble(savedPosition, bubble.id);
    }
  }
}

/** Liefert die Accounts, deren Hauptkarte in einer Bubble liegt, oder alle Mitglieder, wenn Überschneidungen eingeblendet sind. @param {string} bubbleId Bubble-ID. @returns {Array<object>} Accounts für den Bubble-Kreis. */
function getAccountsAssignedToBubble(bubbleId) {
  const members = [];
  for (const account of graphAccounts) {
    const membershipIds = [];
    for (const bubble of activeBubbles) {
      if (bubble.memberDids.includes(account.did)) membershipIds.push(bubble.id);
    }
    if (showAllOverlapsToggle.checked) {
      if (membershipIds.includes(bubbleId)) members.push(account);
    } else if (membershipIds.length > 0 && membershipIds[0] === bubbleId) {
      members.push(account);
    }
  }
  return members;
}

/** Platziert die dieser Bubble zugeordneten Karten radial innerhalb der Bubble. @param {object} bubble Bubble, deren Karten verteilt werden. @param {Array<object>} members Accounts mit Hauptkarte oder Mitgliedskopie in der Bubble. @param {Array<object>} relationships Beziehungen für die Wahl des Fokus-Accounts. @returns {Map<string, {x:number,y:number}>} Neu berechnete Positionen nach DID. */
function getBubbleAccountPositions(bubble, members, relationships) {
  const positions = new Map();
  const anchor = networkLayout.bubblePositions[bubble.id];
  if (!anchor || members.length === 0) return positions;

  if (activeBubbles.length === 1) {
    const selectedCenter = getSuggestedCenterDid(members, relationships);
    const centerAccount = members.find((account) => account.did === selectedCenter);
    if (centerAccount) positions.set(centerAccount.did, { x: anchor.x, y: anchor.y });
    const outerMembers = members.filter((account) => account.did !== selectedCenter);
    const radius = Math.max(170, (outerMembers.length * 190) / (Math.PI * 2));
    for (let index = 0; index < outerMembers.length; index++) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / outerMembers.length;
      positions.set(outerMembers[index].did, {
        x: anchor.x + Math.cos(angle) * radius,
        y: anchor.y + Math.sin(angle) * radius,
      });
    }
    return positions;
  }

  let otherCenterX = 0;
  let otherCenterY = 0;
  let otherBubbleCount = 0;
  for (const otherBubble of activeBubbles) {
    if (otherBubble.id === bubble.id) continue;
    const otherPosition = networkLayout.bubblePositions[otherBubble.id];
    if (!otherPosition) continue;
    otherCenterX += otherPosition.x;
    otherCenterY += otherPosition.y;
    otherBubbleCount++;
  }

  let outwardAngle = 0;
  if (otherBubbleCount > 0) {
    const directionX = anchor.x - otherCenterX / otherBubbleCount;
    const directionY = anchor.y - otherCenterY / otherBubbleCount;
    outwardAngle = Math.atan2(directionY, directionX);
  }
  const distributionArc = (220 * Math.PI) / 180;
  const radius = Math.max(170, (members.length * 190) / distributionArc);
  const startAngle = outwardAngle - distributionArc / 2;
  for (let index = 0; index < members.length; index++) {
    const angle = startAngle + (distributionArc * (index + 0.5)) / members.length;
    positions.set(members[index].did, {
      x: anchor.x + Math.cos(angle) * radius,
      y: anchor.y + Math.sin(angle) * radius,
    });
  }
  return positions;
}

/** Zeichnet Accounts und Beziehungen ausgehend vom gewählten Mittelpunkt. @param {Array<object>} accounts Accounts im Netzwerk. @param {Array<object>} relationships Gespeicherte Verbindungen. @param {string} centerDid DID des Mittelpunkts. @param {boolean} centerSelectedBubbleAccount Bei manueller Zentrierung die Bubble-Ansicht als Einheit auf den Account ausrichten. @returns {void} */
function renderNetworkGraph(accounts, relationships, centerDid, centerSelectedBubbleAccount = false) {
  closeNetworkAccountPreview();
  edgeLines.replaceChildren();
  edgeLabels.replaceChildren();
  networkNodes.replaceChildren();
  bubbleZones.replaceChildren();
  networkPositions = new Map();
  networkNodeElements = new Map();
  networkEdgeElements = new Map();
  bubbleZoneElements = new Map();
  graphRelationships = relationships;
  let centerAccount = null;
  const outerAccounts = [];
  for (const account of accounts) {
    if (account.did === centerDid) centerAccount = account;
    else outerAccounts.push(account);
  }
  if (!centerAccount) return;

  const radius = Math.max(220, (outerAccounts.length * 205) / (Math.PI * 2));
  let externalRadius = Math.max(340, radius + 180);
  let width = Math.max(900, radius * 2 + 240);
  let height = Math.max(620, radius * 2 + 240);
  if (activeBubbles.length > 0) {
    let maximumBubbleDiameter = 0;
    let minimumBubbleDiameter = Number.POSITIVE_INFINITY;
    for (const bubble of activeBubbles) {
      const diameter = getBubbleDiameter(bubble);
      maximumBubbleDiameter = Math.max(maximumBubbleDiameter, diameter);
      minimumBubbleDiameter = Math.min(minimumBubbleDiameter, diameter);
    }
    let clusterRadius = 0;
    if (activeBubbles.length === 2) clusterRadius = minimumBubbleDiameter * 0.32;
    if (activeBubbles.length > 2) clusterRadius = minimumBubbleDiameter * 0.34;
    const bubbleExtent = maximumBubbleDiameter / 2 + clusterRadius;
    const bubbleMemberDids = new Set();
    for (const bubble of activeBubbles) {
      for (const did of bubble.memberDids) bubbleMemberDids.add(did);
    }
    let externalAccountCount = 0;
    for (const account of accounts) {
      if (!bubbleMemberDids.has(account.did)) externalAccountCount++;
    }
    if (externalAccountCount > 0) externalRadius = getBubbleExternalRadius(externalAccountCount, bubbleExtent);
    else externalRadius = 0;
    width = Math.max(1100, bubbleExtent * 2 + 160, externalRadius * 2 + 160);
    height = Math.max(760, bubbleExtent * 2 + 160, Math.sqrt(accounts.length) * 180 + 420, externalRadius * 2 + 160);
  }
  const centerX = width / 2;
  const centerY = height / 2;
  graphSize = { width, height };
  let positionsByBubble = new Map();

  if (activeBubbles.length === 0) {
    networkPositions.set(centerDid, { x: centerX, y: centerY });
    for (let index = 0; index < outerAccounts.length; index++) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / outerAccounts.length;
      const account = outerAccounts[index];
      networkPositions.set(account.did, {
        x: centerX + Math.cos(angle) * radius,
        y: centerY + Math.sin(angle) * radius,
      });
    }
  } else {
    renderBubbleZones(centerX, centerY);
    const membershipByDid = new Map();
    const externalAccounts = [];
    for (const bubble of activeBubbles) {
      for (const did of bubble.memberDids) {
        if (!membershipByDid.has(did)) membershipByDid.set(did, []);
        membershipByDid.get(did).push(bubble.id);
      }
    }
    const accountsByBubble = new Map();
    for (const bubble of activeBubbles) {
      const members = accounts.filter((account) => {
        const membershipIds = membershipByDid.get(account.did) || [];
        if (showAllOverlapsToggle.checked) return membershipIds.includes(bubble.id);
        return getPrimaryBubbleId(account.did, membershipByDid) === bubble.id;
      });
      accountsByBubble.set(bubble.id, members);
    }
    positionsByBubble = new Map();
    for (const bubble of activeBubbles) {
      positionsByBubble.set(
        bubble.id,
        getBubbleAccountPositions(bubble, accountsByBubble.get(bubble.id), relationships)
      );
    }
    for (const account of accounts) {
      const membershipIds = membershipByDid.get(account.did) || [];
      if (membershipIds.length > 0) {
        const primaryBubbleId = getPrimaryBubbleId(account.did, membershipByDid);
        const positions = positionsByBubble.get(primaryBubbleId);
        networkPositions.set(account.did, positions.get(account.did));
      } else {
        externalAccounts.push(account);
      }
    }
    const externalPositions = getBubbleExternalPositions(
      externalAccounts,
      activeBubbles,
      networkLayout.bubblePositions,
      bubbleZoneElements,
      centerX,
      centerY
    );
    for (const [did, position] of externalPositions) networkPositions.set(did, position);
  }

  for (const account of accounts) {
    const savedPosition = networkLayout.positions[account.did];
    if (!savedPosition) continue;
    networkPositions.set(account.did, { x: Number(savedPosition.x), y: Number(savedPosition.y) });
  }

  if (centerSelectedBubbleAccount && activeBubbles.length > 0) {
    centerBubbleGraphOnAccount(centerDid, centerX, centerY);
  }
  constrainSavedBubbleAccountPositions(accounts);
  fitGraphToSavedPositions();
  updateNetworkGraphDimensions();
  const renderedRelationshipIds = new Set();
  for (const relationship of relationships) {
    const source = networkPositions.get(relationship.fromDid);
    const target = networkPositions.get(relationship.toDid);
    if (!source || !target) continue;
    if (renderedRelationshipIds.has(relationship.id)) continue;
    const reverseRelationship = relationships.find((entry) => entry.fromDid === relationship.toDid && entry.toDid === relationship.fromDid);
    const displayRelationship = { ...relationship };
    renderedRelationshipIds.add(relationship.id);
    if (reverseRelationship) {
      displayRelationship.isReciprocal = true;
      displayRelationship.label = getReciprocalRelationshipLabel(relationship, reverseRelationship);
      renderedRelationshipIds.add(reverseRelationship.id);
    }
    const edgeElements = renderNetworkEdge(displayRelationship, source, target);
    if (reverseRelationship) networkEdgeElements.set(reverseRelationship.id, edgeElements);
  }

  for (const account of accounts) {
    const position = networkPositions.get(account.did);
    const membershipIds = [];
    for (const bubble of activeBubbles) {
      if (bubble.memberDids.includes(account.did)) membershipIds.push(bubble.id);
    }
    const isCommonCore = activeBubbles.length > 1 && membershipIds.length === activeBubbles.length;
    renderNetworkNode(account, position, centerDid, { isCommonCore, isReplica: false });
    if (showAllOverlapsToggle.checked && membershipIds.length > 1) {
      for (const bubbleId of membershipIds) {
        if (bubbleId === membershipIds[0]) continue;
        const positionByBubble = positionsByBubble.get(bubbleId);
        let replicaPosition = positionByBubble.get(account.did);
        const savedReplicaPosition = networkLayout.membershipPositions && networkLayout.membershipPositions[bubbleId] && networkLayout.membershipPositions[bubbleId][account.did];
        if (savedReplicaPosition) replicaPosition = { x: Number(savedReplicaPosition.x), y: Number(savedReplicaPosition.y) };
        replicaPosition = constrainAccountPositionToBubble(replicaPosition, bubbleId);
        if (!networkLayout.membershipPositions[bubbleId]) networkLayout.membershipPositions[bubbleId] = {};
        networkLayout.membershipPositions[bubbleId][account.did] = replicaPosition;
        renderNetworkNode(account, replicaPosition, centerDid, { isCommonCore, isReplica: true, bubbleId });
      }
    }
  }
  updateNetworkFocus(centerDid);
}

/** Fasst gleichgerichtete Beziehungstexte für eine gegenseitige Verbindung zusammen. @param {object} relationship Erste gerichtete Beziehung. @param {object} reverseRelationship Beziehung in Gegenrichtung. @returns {string} Ein gemeinsamer Text oder beide unterschiedlichen Texte. */
function getReciprocalRelationshipLabel(relationship, reverseRelationship) {
  if (relationship.label === reverseRelationship.label) return relationship.label;
  return `${relationship.label} · ${reverseRelationship.label}`;
}

/** Berechnet den nötigen Außenradius mit kompakten, konzentrischen Account-Ringen. @param {number} accountCount Zahl externer Accounts. @param {number} bubbleExtent Größter Abstand der Bubble-Ränder vom Clusterzentrum. @returns {number} Radius des äußersten benötigten Rings. */
function getBubbleExternalRadius(accountCount, bubbleExtent) {
  let radius = Math.max(300, bubbleExtent + 40);
  let remainingAccounts = accountCount;
  while (remainingAccounts > 0) {
    const capacity = Math.max(1, Math.floor((Math.PI * 2 * radius) / 220));
    remainingAccounts -= Math.min(capacity, remainingAccounts);
    if (remainingAccounts > 0) radius += 220;
  }
  return radius;
}

/** Platziert externe Accounts knapp außerhalb des Bubble-Verbunds, passend zur jeweiligen Außenkante. @param {Array<object>} accounts Externe Accounts ohne Mitgliedschaft in ausgewählten Bubbles. @param {Array<object>} bubbles Ausgewählte Bubbles. @param {object} bubblePositions Gespeicherte Mittelpunkte der Bubbles. @param {Map<string, HTMLElement>} zoneElements Gerenderte Kreisflächen nach Bubble-ID. @param {number} fallbackCenterX Diagrammmitte, falls keine Bubble-Position vorliegt. @param {number} fallbackCenterY Vertikale Diagrammmitte, falls keine Bubble-Position vorliegt. @returns {Map<string, {x:number,y:number}>} Koordinaten der externen Accounts. */
function getBubbleExternalPositions(accounts, bubbles, bubblePositions, zoneElements, fallbackCenterX, fallbackCenterY) {
  const positions = new Map();
  if (accounts.length === 0) return positions;
  let centerX = 0;
  let centerY = 0;
  let positionedBubbleCount = 0;
  for (const bubble of bubbles) {
    const bubblePosition = bubblePositions[bubble.id];
    if (!bubblePosition) continue;
    centerX += bubblePosition.x;
    centerY += bubblePosition.y;
    positionedBubbleCount++;
  }
  if (positionedBubbleCount > 0) {
    centerX /= positionedBubbleCount;
    centerY /= positionedBubbleCount;
  } else {
    centerX = fallbackCenterX;
    centerY = fallbackCenterY;
  }
  let accountIndex = 0;
  let ringIndex = 0;
  while (accountIndex < accounts.length) {
    const capacityRadius = 320 + ringIndex * 220;
    const capacity = Math.max(1, Math.floor((Math.PI * 2 * capacityRadius) / 220));
    const ringCount = Math.min(capacity, accounts.length - accountIndex);
    let phase = 0;
    if (ringIndex % 2 === 1) phase = Math.PI / ringCount;
    for (let ringPosition = 0; ringPosition < ringCount; ringPosition++) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * ringPosition) / ringCount + phase;
      const directionX = Math.cos(angle);
      const directionY = Math.sin(angle);
      const bubbleEdgeDistance = getBubbleEdgeDistanceInDirection(bubbles, bubblePositions, zoneElements, centerX, centerY, directionX, directionY);
      const accountEdgeDistance = 90 * Math.abs(directionX) + 30 * Math.abs(directionY);
      const radius = Math.max(300, bubbleEdgeDistance + accountEdgeDistance + 24) + ringIndex * 220;
      const account = accounts[accountIndex];
      positions.set(account.did, {
        x: centerX + directionX * radius,
        y: centerY + directionY * radius,
      });
      accountIndex++;
    }
    ringIndex++;
  }
  return positions;
}

/** Ermittelt die äußerste Bubble-Kante in einer Richtung vom Clusterzentrum. @param {Array<object>} bubbles Ausgewählte Bubbles. @param {object} bubblePositions Gespeicherte Mittelpunkte der Bubbles. @param {Map<string, HTMLElement>} zoneElements Gerenderte Bubble-Kreise nach ID. @param {number} centerX Horizontales Clusterzentrum. @param {number} centerY Vertikales Clusterzentrum. @param {number} directionX Horizontale Komponente der Einheitsrichtung. @param {number} directionY Vertikale Komponente der Einheitsrichtung. @returns {number} Abstand bis zur äußersten Bubble-Kante in dieser Richtung. */
function getBubbleEdgeDistanceInDirection(bubbles, bubblePositions, zoneElements, centerX, centerY, directionX, directionY) {
  let edgeDistance = 0;
  for (const bubble of bubbles) {
    const position = bubblePositions[bubble.id];
    const zone = zoneElements.get(bubble.id);
    if (!position || !zone) continue;
    const radius = Number(zone.dataset.diameter) / 2;
    const centerProjection = (position.x - centerX) * directionX + (position.y - centerY) * directionY;
    edgeDistance = Math.max(edgeDistance, centerProjection + radius);
  }
  return edgeDistance;
}

/** Platziert Accounts in dicht gesetzten Ringen um einen Mittelpunkt. @param {Array<object>} accounts Accounts in der gewünschten Reihenfolge. @param {number} centerX Horizontales Zentrum der Ringe. @param {number} centerY Vertikales Zentrum der Ringe. @param {number} firstRadius Abstand des ersten Rings vom Zentrum. @returns {Map<string, {x:number,y:number}>} Account-Koordinaten nach DID. */
function getRadialAccountPositions(accounts, centerX, centerY, firstRadius) {
  const positions = new Map();
  let radius = firstRadius;
  let accountIndex = 0;
  let ringIndex = 0;
  while (accountIndex < accounts.length) {
    const capacity = Math.max(1, Math.floor((Math.PI * 2 * radius) / 220));
    const ringCount = Math.min(capacity, accounts.length - accountIndex);
    let phase = 0;
    if (ringIndex % 2 === 1) phase = Math.PI / ringCount;
    for (let ringPosition = 0; ringPosition < ringCount; ringPosition++) {
      const account = accounts[accountIndex];
      const angle = -Math.PI / 2 + (Math.PI * 2 * ringPosition) / ringCount + phase;
      positions.set(account.did, {
        x: centerX + Math.cos(angle) * radius,
        y: centerY + Math.sin(angle) * radius,
      });
      accountIndex++;
    }
    radius += 220;
    ringIndex++;
  }
  return positions;
}

/** Verschiebt eine Bubble-Ansicht als Einheit, damit der gewählte Account im Diagrammzentrum liegt. @param {string} did DID des gewählten Accounts. @param {number} centerX Horizontales Diagrammzentrum. @param {number} centerY Vertikales Diagrammzentrum. @returns {void} */
function centerBubbleGraphOnAccount(did, centerX, centerY) {
  const centerPosition = networkPositions.get(did);
  if (!centerPosition) return;
  const offsetX = centerX - centerPosition.x;
  const offsetY = centerY - centerPosition.y;
  for (const position of networkPositions.values()) {
    position.x += offsetX;
    position.y += offsetY;
  }
  for (const positions of Object.values(networkLayout.membershipPositions || {})) {
    for (const position of Object.values(positions)) {
      position.x += offsetX;
      position.y += offsetY;
    }
  }
  for (const bubble of activeBubbles) {
    const bubblePosition = networkLayout.bubblePositions[bubble.id];
    if (!bubblePosition) continue;
    bubblePosition.x += offsetX;
    bubblePosition.y += offsetY;
    updateBubbleZonePosition(bubble.id);
  }

  const bubbleMemberDids = new Set();
  for (const bubble of activeBubbles) {
    for (const memberDid of bubble.memberDids) bubbleMemberDids.add(memberDid);
  }
  const externalAccounts = graphAccounts.filter((account) => !bubbleMemberDids.has(account.did) && account.did !== did);
  const directlyConnectedDids = new Set();
  for (const relationship of graphRelationships) {
    if (relationship.fromDid === did && !bubbleMemberDids.has(relationship.toDid)) directlyConnectedDids.add(relationship.toDid);
    if (relationship.toDid === did && !bubbleMemberDids.has(relationship.fromDid)) directlyConnectedDids.add(relationship.fromDid);
  }
  const directAccounts = externalAccounts.filter((account) => directlyConnectedDids.has(account.did));
  const remainingAccounts = externalAccounts.filter((account) => !directlyConnectedDids.has(account.did));
  const directPositions = getRadialAccountPositions(directAccounts, centerX, centerY, 440);
  for (const [externalDid, position] of directPositions) networkPositions.set(externalDid, position);

  let remainingRadius = 700;
  if (directAccounts.length > 0) remainingRadius = 900;
  const remainingPositions = getRadialAccountPositions(remainingAccounts, centerX, centerY, remainingRadius);
  for (const [externalDid, position] of remainingPositions) networkPositions.set(externalDid, position);
}

/** Gruppiert ausgewählte Bubbles anhand tatsächlich gemeinsamer Mitglieder. @param {Array<object>} bubbles Ausgewählte Bubbles. @returns {Array<{bubbles:Array<object>,sharedPairCount:number,accountCount:number}>} Zusammenhangskomponenten samt Überschneidungsgewicht. */
function getBubbleOverlapComponents(bubbles) {
  const neighborsById = new Map();
  const bubbleById = new Map();
  for (const bubble of bubbles) {
    neighborsById.set(bubble.id, new Set());
    bubbleById.set(bubble.id, bubble);
  }

  for (let leftIndex = 0; leftIndex < bubbles.length; leftIndex++) {
    const leftBubble = bubbles[leftIndex];
    const leftMembers = new Set(leftBubble.memberDids);
    for (let rightIndex = leftIndex + 1; rightIndex < bubbles.length; rightIndex++) {
      const rightBubble = bubbles[rightIndex];
      let hasSharedAccount = false;
      for (const did of rightBubble.memberDids) {
        if (leftMembers.has(did)) {
          hasSharedAccount = true;
          break;
        }
      }
      if (!hasSharedAccount) continue;
      neighborsById.get(leftBubble.id).add(rightBubble.id);
      neighborsById.get(rightBubble.id).add(leftBubble.id);
    }
  }

  const visitedIds = new Set();
  const components = [];
  for (const bubble of bubbles) {
    if (visitedIds.has(bubble.id)) continue;
    const pendingIds = [bubble.id];
    const componentBubbles = [];
    const uniqueAccountDids = new Set();
    let sharedPairCount = 0;
    visitedIds.add(bubble.id);
    while (pendingIds.length > 0) {
      const currentId = pendingIds.shift();
      const currentBubble = bubbleById.get(currentId);
      if (!currentBubble) continue;
      componentBubbles.push(currentBubble);
      for (const did of currentBubble.memberDids) uniqueAccountDids.add(did);
      const neighbors = neighborsById.get(currentId);
      if (!neighbors) continue;
      sharedPairCount += neighbors.size;
      for (const neighborId of neighbors) {
        if (visitedIds.has(neighborId)) continue;
        visitedIds.add(neighborId);
        pendingIds.push(neighborId);
      }
    }
    components.push({
      bubbles: componentBubbles,
      sharedPairCount: sharedPairCount / 2,
      accountCount: uniqueAccountDids.size,
    });
  }
  return components;
}

/** Ordnet Bubble-Komponenten kompakt um ihre jeweilige Mitte an. @param {Array<object>} bubbles Zusammenhangsgruppe aus Bubbles. @param {number} centerX Horizontale Gruppenmitte. @param {number} centerY Vertikale Gruppenmitte. @returns {Map<string,{x:number,y:number}>} Bubble-Mittelpunkte nach ID. */
function getBubbleComponentPositions(bubbles, centerX, centerY) {
  const positions = new Map();
  let minimumDiameter = Number.POSITIVE_INFINITY;
  for (const bubble of bubbles) {
    minimumDiameter = Math.min(minimumDiameter, getBubbleDiameter(bubble));
  }
  let clusterRadius = 0;
  if (bubbles.length === 2) clusterRadius = minimumDiameter * 0.32;
  if (bubbles.length > 2) clusterRadius = minimumDiameter * 0.34;

  for (let index = 0; index < bubbles.length; index++) {
    const bubble = bubbles[index];
    let position = { x: centerX, y: centerY };
    if (bubbles.length === 2) {
      let horizontalDirection = -1;
      if (index === 1) horizontalDirection = 1;
      position = { x: centerX + horizontalDirection * clusterRadius, y: centerY };
    }
    if (bubbles.length > 2) {
      const angle = -Math.PI / 2 + (Math.PI * 2 * index) / bubbles.length;
      position = { x: centerX + Math.cos(angle) * clusterRadius, y: centerY + Math.sin(angle) * clusterRadius };
    }
    positions.set(bubble.id, position);
  }
  return positions;
}

/** Berechnet eine frische Anordnung: Überschneidungsgruppen bleiben zusammen, unabhängige Gruppen kommen nach außen. @param {Array<object>} bubbles Ausgewählte Bubbles. @param {number} centerX Mitte des Netzwerkfeldes. @param {number} centerY Vertikale Mitte des Netzwerkfeldes. @returns {Map<string,{x:number,y:number}>} Standardpositionen aller Bubble-Kreise. */
function getArrangedBubblePositions(bubbles, centerX, centerY) {
  const positions = new Map();
  if (bubbles.length === 0) return positions;
  if (bubbles.length === 1) {
    positions.set(bubbles[0].id, { x: centerX, y: centerY });
    return positions;
  }

  const components = getBubbleOverlapComponents(bubbles);
  let mainComponent = null;
  for (const component of components) {
    if (component.sharedPairCount === 0) continue;
    if (!mainComponent) {
      mainComponent = component;
      continue;
    }
    if (component.sharedPairCount > mainComponent.sharedPairCount) mainComponent = component;
    else if (component.sharedPairCount === mainComponent.sharedPairCount && component.accountCount > mainComponent.accountCount) mainComponent = component;
  }

  const satelliteComponents = [];
  let mainExtent = 0;
  if (mainComponent) {
    const mainPositions = getBubbleComponentPositions(mainComponent.bubbles, centerX, centerY);
    for (const bubble of mainComponent.bubbles) {
      const position = mainPositions.get(bubble.id);
      positions.set(bubble.id, position);
      const radius = getBubbleDiameter(bubble) / 2;
      mainExtent = Math.max(mainExtent, Math.hypot(position.x - centerX, position.y - centerY) + radius);
    }
  }
  for (const component of components) {
    if (component === mainComponent) continue;
    satelliteComponents.push(component);
  }

  if (satelliteComponents.length === 0) return positions;
  const satelliteLayouts = [];
  let totalSatelliteCircumference = 0;
  let largestSatelliteExtent = 0;
  for (const component of satelliteComponents) {
    const componentPositions = getBubbleComponentPositions(component.bubbles, 0, 0);
    let componentExtent = 0;
    for (const bubble of component.bubbles) {
      const position = componentPositions.get(bubble.id);
      const radius = getBubbleDiameter(bubble) / 2;
      componentExtent = Math.max(componentExtent, Math.hypot(position.x, position.y) + radius);
      totalSatelliteCircumference += getBubbleDiameter(bubble) + 180;
    }
    largestSatelliteExtent = Math.max(largestSatelliteExtent, componentExtent);
    satelliteLayouts.push({ component, componentPositions, componentExtent });
  }

  let orbitRadius = mainExtent + largestSatelliteExtent + 180;
  if (!mainComponent) orbitRadius = Math.max(520, largestSatelliteExtent + 220);
  if (satelliteLayouts.length > 1) {
    const nearestAngle = (Math.PI * 2) / satelliteLayouts.length;
    const nearestChord = 2 * Math.sin(nearestAngle / 2);
    const separationRadius = (largestSatelliteExtent * 2 + 180) / nearestChord;
    orbitRadius = Math.max(orbitRadius, separationRadius, totalSatelliteCircumference / (Math.PI * 2));
  }

  for (let index = 0; index < satelliteLayouts.length; index++) {
    const layout = satelliteLayouts[index];
    let angle = -Math.PI / 2;
    if (satelliteLayouts.length > 1) angle += (Math.PI * 2 * index) / satelliteLayouts.length;
    const groupCenterX = centerX + Math.cos(angle) * orbitRadius;
    const groupCenterY = centerY + Math.sin(angle) * orbitRadius;
    for (const bubble of layout.component.bubbles) {
      const localPosition = layout.componentPositions.get(bubble.id);
      positions.set(bubble.id, {
        x: groupCenterX + localPosition.x,
        y: groupCenterY + localPosition.y,
      });
    }
  }
  return positions;
}

/** Rendert die ausgewählten Bubble-Kreise samt verschiebbaren Kopfzeilen. @param {number} centerX Horizontale Mitte des Netzwerkfeldes. @param {number} centerY Vertikale Mitte des Netzwerkfeldes. @returns {void} */
function renderBubbleZones(centerX, centerY) {
  const arrangedPositions = getArrangedBubblePositions(activeBubbles, centerX, centerY);
  for (let index = 0; index < activeBubbles.length; index++) {
    const bubble = activeBubbles[index];
    const diameter = getBubbleDiameter(bubble);
    const defaultPosition = arrangedPositions.get(bubble.id);
    if (!networkLayout.bubblePositions) networkLayout.bubblePositions = {};
    if (!networkLayout.bubblePositions[bubble.id]) networkLayout.bubblePositions[bubble.id] = defaultPosition;
    const position = networkLayout.bubblePositions[bubble.id];
    const zone = cloneNetworkTemplate("threadline-network-bubble-zone-template");
    zone.dataset.bubbleId = bubble.id;
    zone.style.setProperty("--bubble-hue", String((index * 67 + 210) % 360));
    zone.style.left = `${position.x - diameter / 2}px`;
    zone.style.top = `${position.y - diameter / 2}px`;
    zone.style.width = `${diameter}px`;
    zone.style.height = `${diameter}px`;
    zone.dataset.diameter = String(diameter);
    const handle = zone.querySelector("[data-bubble-handle]");
    handle.textContent = bubble.name;
    handle.setAttribute("aria-label", `Bubble ${bubble.name} verschieben`);
    bubbleZones.appendChild(zone);
    bubbleZoneElements.set(bubble.id, zone);
  }
}

/** Ermittelt Hauptkarten, die beim Verschieben einer Bubble mitwandern. @param {string} bubbleId ID der Bubble, die verschoben wird. @returns {Array<string>} DIDs der dieser Bubble zugeordneten Hauptkarten. */
function getPrimaryBubbleMembers(bubbleId) {
  const memberDids = [];
  for (const account of graphAccounts) {
    const membershipIds = [];
    for (const bubble of activeBubbles) {
      if (bubble.memberDids.includes(account.did)) membershipIds.push(bubble.id);
    }
    if (membershipIds[0] === bubbleId) memberDids.push(account.did);
  }
  return memberDids;
}

/** Positioniert einen Bubble-Kreis anhand seines gespeicherten Mittelpunkts. @param {string} bubbleId Bubble-ID. @returns {void} */
function updateBubbleZonePosition(bubbleId) {
  const zone = bubbleZoneElements.get(bubbleId);
  const position = networkLayout.bubblePositions[bubbleId];
  if (!zone || !position) return;
  const diameter = Number(zone.dataset.diameter);
  zone.style.left = `${position.x - diameter / 2}px`;
  zone.style.top = `${position.y - diameter / 2}px`;
}

/** Erweitert die Diagrammfläche, damit alle gespeicherten Knoten mit Randabstand Platz haben. Keine Parameter. @returns {void} */
function fitGraphToSavedPositions() {
  let minimumX = 0;
  let maximumX = graphSize.width;
  let minimumY = 0;
  let maximumY = graphSize.height;
  for (const position of networkPositions.values()) {
    minimumX = Math.min(minimumX, position.x - 90);
    maximumX = Math.max(maximumX, position.x + 90);
    minimumY = Math.min(minimumY, position.y - 30);
    maximumY = Math.max(maximumY, position.y + 30);
  }
  for (const [bubbleId, positions] of Object.entries(networkLayout.membershipPositions || {})) {
    if (!activeBubbles.some((bubble) => bubble.id === bubbleId)) continue;
    for (const [did, position] of Object.entries(positions)) {
      const account = graphAccounts.find((entry) => entry.did === did);
      if (!account || !activeBubbles.some((bubble) => bubble.id === bubbleId && bubble.memberDids.includes(did))) continue;
      minimumX = Math.min(minimumX, position.x - 90);
      maximumX = Math.max(maximumX, position.x + 90);
      minimumY = Math.min(minimumY, position.y - 30);
      maximumY = Math.max(maximumY, position.y + 30);
    }
  }
  for (const bubble of activeBubbles) {
    const position = networkLayout.bubblePositions[bubble.id];
    const zone = bubbleZoneElements.get(bubble.id);
    if (!position || !zone) continue;
    const halfDiameter = Number(zone.dataset.diameter) / 2;
    minimumX = Math.min(minimumX, position.x - halfDiameter);
    maximumX = Math.max(maximumX, position.x + halfDiameter);
    minimumY = Math.min(minimumY, position.y - halfDiameter);
    maximumY = Math.max(maximumY, position.y + halfDiameter);
  }
  const leftExpansion = getExpansionDistance(-minimumX);
  const topExpansion = getExpansionDistance(-minimumY);
  const rightExpansion = getExpansionDistance(maximumX - graphSize.width);
  const bottomExpansion = getExpansionDistance(maximumY - graphSize.height);
  if (!leftExpansion && !topExpansion && !rightExpansion && !bottomExpansion) return;
  for (const position of networkPositions.values()) {
    position.x += leftExpansion;
    position.y += topExpansion;
  }
  for (const position of Object.values(networkLayout.bubblePositions || {})) {
    position.x += leftExpansion;
    position.y += topExpansion;
  }
  for (const positions of Object.values(networkLayout.membershipPositions || {})) {
    for (const position of Object.values(positions)) {
      position.x += leftExpansion;
      position.y += topExpansion;
    }
  }
  for (const bubble of activeBubbles) updateBubbleZonePosition(bubble.id);
  graphSize = {
    width: graphSize.width + leftExpansion + rightExpansion,
    height: graphSize.height + topExpansion + bottomExpansion,
  };
}

/** Rundet einen benötigten zusätzlichen Rand auf volle Diagrammerweiterungsschritte auf. @param {number} distance Benötigter Randabstand. @returns {number} Zusätzlicher Platz in 500-Pixel-Schritten oder null bei negativem Bedarf. */
function getExpansionDistance(distance) {
  if (distance <= 0) return 0;
  return Math.ceil(distance / NETWORK_EXPANSION_STEP) * NETWORK_EXPANSION_STEP;
}

/** Aktualisiert Diagramm-, SVG- und scrollbare Weltabmessungen aus graphSize. Keine Parameter. @returns {void} */
function updateNetworkGraphDimensions() {
  networkCanvas.style.width = `${graphSize.width}px`;
  networkCanvas.style.height = `${graphSize.height}px`;
  edgeSvg.setAttribute("viewBox", `0 0 ${graphSize.width} ${graphSize.height}`);
  edgeSvg.setAttribute("width", String(graphSize.width));
  edgeSvg.setAttribute("height", String(graphSize.height));
  updateNetworkWorldSize();
}

/** Erweitert den Arbeitsbereich beim Verschieben in Randnähe und erhält die Bildschirmposition vorhandener Knoten. @param {{x:number,y:number}} position Zielposition des gezogenen Accounts. @returns {{x:number,y:number}} Zielposition nach einer möglichen Flächenerweiterung. */
function expandNetworkForPosition(position) {
  let leftExpansion = 0;
  let rightExpansion = 0;
  let topExpansion = 0;
  let bottomExpansion = 0;
  if (position.x < NETWORK_EXPANSION_MARGIN) {
    leftExpansion = getExpansionDistance(NETWORK_EXPANSION_MARGIN - position.x);
  }
  if (position.x > graphSize.width - NETWORK_EXPANSION_MARGIN) {
    rightExpansion = getExpansionDistance(position.x - graphSize.width + NETWORK_EXPANSION_MARGIN);
  }
  if (position.y < NETWORK_EXPANSION_MARGIN) {
    topExpansion = getExpansionDistance(NETWORK_EXPANSION_MARGIN - position.y);
  }
  if (position.y > graphSize.height - NETWORK_EXPANSION_MARGIN) {
    bottomExpansion = getExpansionDistance(position.y - graphSize.height + NETWORK_EXPANSION_MARGIN);
  }
  if (!leftExpansion && !rightExpansion && !topExpansion && !bottomExpansion) return position;

  for (const [did, currentPosition] of networkPositions) {
    currentPosition.x += leftExpansion;
    currentPosition.y += topExpansion;
    networkPositions.set(did, currentPosition);
    updateNetworkNodePosition(did);
  }
  for (const position of Object.values(networkLayout.bubblePositions || {})) {
    position.x += leftExpansion;
    position.y += topExpansion;
  }
  for (const positions of Object.values(networkLayout.membershipPositions || {})) {
    for (const position of Object.values(positions)) {
      position.x += leftExpansion;
      position.y += topExpansion;
    }
  }
  for (const node of networkNodes.querySelectorAll('.threadline-network-node[data-replica="true"]')) {
    const x = Number(node.dataset.x) + leftExpansion;
    const y = Number(node.dataset.y) + topExpansion;
    node.dataset.x = String(x);
    node.dataset.y = String(y);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
  }
  for (const bubble of activeBubbles) updateBubbleZonePosition(bubble.id);
  if (dragState && dragState.kind === "node") {
    dragState.startPosition.x += leftExpansion;
    dragState.startPosition.y += topExpansion;
  }
  if (dragState && dragState.kind === "replica") {
    dragState.startPosition.x += leftExpansion;
    dragState.startPosition.y += topExpansion;
  }
  graphSize = {
    width: graphSize.width + leftExpansion + rightExpansion,
    height: graphSize.height + topExpansion + bottomExpansion,
  };
  updateNetworkGraphDimensions();
  networkViewport.scrollLeft += leftExpansion * networkZoom;
  networkViewport.scrollTop += topExpansion * networkZoom;
  updateNetworkEdges();
  return { x: position.x + leftExpansion, y: position.y + topExpansion };
}

/** Erweitert den Arbeitsbereich, wenn ein Bubble-Kreis beim Verschieben an den Rand kommt. @param {{x:number,y:number}} position Zielmittelpunkt des Kreises. @param {string} bubbleId ID des verschobenen Kreises. @returns {{x:number,y:number}} Mittelpunkt nach der Flächenerweiterung. */
function expandNetworkForBubblePosition(position, bubbleId) {
  const zone = bubbleZoneElements.get(bubbleId);
  if (!zone) return position;
  const halfDiameter = Number(zone.dataset.diameter) / 2;
  let leftExpansion = 0;
  let rightExpansion = 0;
  let topExpansion = 0;
  let bottomExpansion = 0;
  if (position.x - halfDiameter < NETWORK_EXPANSION_MARGIN) {
    leftExpansion = getExpansionDistance(NETWORK_EXPANSION_MARGIN - position.x + halfDiameter);
  }
  if (position.x + halfDiameter > graphSize.width - NETWORK_EXPANSION_MARGIN) {
    rightExpansion = getExpansionDistance(position.x + halfDiameter - graphSize.width + NETWORK_EXPANSION_MARGIN);
  }
  if (position.y - halfDiameter < NETWORK_EXPANSION_MARGIN) {
    topExpansion = getExpansionDistance(NETWORK_EXPANSION_MARGIN - position.y + halfDiameter);
  }
  if (position.y + halfDiameter > graphSize.height - NETWORK_EXPANSION_MARGIN) {
    bottomExpansion = getExpansionDistance(position.y + halfDiameter - graphSize.height + NETWORK_EXPANSION_MARGIN);
  }
  if (!leftExpansion && !rightExpansion && !topExpansion && !bottomExpansion) return position;

  for (const [did, currentPosition] of networkPositions) {
    currentPosition.x += leftExpansion;
    currentPosition.y += topExpansion;
    networkPositions.set(did, currentPosition);
    updateNetworkNodePosition(did);
  }
  for (const currentPosition of Object.values(networkLayout.bubblePositions)) {
    currentPosition.x += leftExpansion;
    currentPosition.y += topExpansion;
  }
  for (const positions of Object.values(networkLayout.membershipPositions || {})) {
    for (const currentPosition of Object.values(positions)) {
      currentPosition.x += leftExpansion;
      currentPosition.y += topExpansion;
    }
  }
  if (dragState && dragState.kind === "bubble") {
    for (const replica of dragState.replicaStarts) {
      replica.x += leftExpansion;
      replica.y += topExpansion;
    }
  }
  for (const node of networkNodes.querySelectorAll('.threadline-network-node[data-replica="true"]')) {
    const x = Number(node.dataset.x) + leftExpansion;
    const y = Number(node.dataset.y) + topExpansion;
    node.dataset.x = String(x);
    node.dataset.y = String(y);
    node.style.left = `${x}px`;
    node.style.top = `${y}px`;
  }
  for (const bubble of activeBubbles) updateBubbleZonePosition(bubble.id);
  if (dragState && dragState.kind === "bubble") {
    dragState.startPosition.x += leftExpansion;
    dragState.startPosition.y += topExpansion;
    for (const startPosition of dragState.memberStarts.values()) {
      startPosition.x += leftExpansion;
      startPosition.y += topExpansion;
    }
  }
  graphSize = {
    width: graphSize.width + leftExpansion + rightExpansion,
    height: graphSize.height + topExpansion + bottomExpansion,
  };
  updateNetworkGraphDimensions();
  networkViewport.scrollLeft += leftExpansion * networkZoom;
  networkViewport.scrollTop += topExpansion * networkZoom;
  updateNetworkEdges();
  return { x: position.x + leftExpansion, y: position.y + topExpansion };
}

/** Aktualisiert Zoomtransformation und Größe der scrollbaren Welt. Keine Parameter. @returns {void} */
function updateNetworkWorldSize() {
  const horizontalPadding = networkViewport.clientWidth / 2;
  const verticalPadding = networkViewport.clientHeight / 2;
  networkWorld.style.width = `${graphSize.width * networkZoom + horizontalPadding * 2}px`;
  networkWorld.style.height = `${graphSize.height * networkZoom + verticalPadding * 2}px`;
  networkCanvas.style.transform = `translate(${horizontalPadding}px, ${verticalPadding}px) scale(${networkZoom})`;
  zoomLevel.textContent = `${Math.round(networkZoom * 100)}%`;
}

/** Hebt den Fokus-Account, seine direkten Nachbarn und deren Beziehungen hervor. @param {string} did DID des gewählten Fokus-Accounts. @returns {void} */
function updateNetworkFocus(did) {
  const relatedDids = new Set();
  for (const relationship of graphRelationships) {
    if (relationship.fromDid === did) relatedDids.add(relationship.toDid);
    if (relationship.toDid === did) relatedDids.add(relationship.fromDid);
    const elements = networkEdgeElements.get(relationship.id);
    if (!elements) continue;
    const isFocused = relationship.fromDid === did || relationship.toDid === did;
    elements.line.classList.toggle("is-focused", isFocused);
    elements.label.classList.toggle("is-focused", isFocused);
  }
  for (const node of networkNodes.querySelectorAll(".threadline-network-node")) {
    const accountDid = node.dataset.did;
    node.setAttribute("aria-pressed", String(accountDid === did));
    node.classList.toggle("is-related", relatedDids.has(accountDid));
  }
}

/** Fügt eine gerichtete oder gegenseitige Linie mit Beziehungstext zum SVG-Netzwerk hinzu. @param {object} relationship Gespeicherte Beziehung mit label und optionalem isReciprocal. @param {{x:number,y:number}} source Position des Ausgangs-Accounts. @param {{x:number,y:number}} target Position des Ziel-Accounts. @returns {{line:SVGLineElement,label:HTMLElement}} Gerenderte Linie und Beschriftung. */
function renderNetworkEdge(relationship, source, target) {
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  if (relationship.isReciprocal) line.setAttribute("marker-start", "url(#threadline-network-arrow)");
  edgeLines.appendChild(line);

  const label = cloneNetworkTemplate("threadline-network-edge-label-template");
  const labelText = label.querySelector("[data-label]");
  if (labelText) labelText.textContent = relationship.label;
  else label.textContent = relationship.label;
  edgeLabels.appendChild(label);
  const elements = { line, label };
  networkEdgeElements.set(relationship.id, elements);
  updateNetworkEdge(relationship, source, target, elements);
  return elements;
}

/** Aktualisiert eine Beziehungslinie und ihre Beschriftung zu zwei Knotenpositionen. @param {object} relationship Gespeicherte Beziehung. @param {{x:number,y:number}} source Position des Ausgangsknotens. @param {{x:number,y:number}} target Position des Zielknotens. @param {object} elements SVG-Linie und Beschriftung. @returns {void} */
function updateNetworkEdge(relationship, source, target, elements) {
  const deltaX = target.x - source.x;
  const deltaY = target.y - source.y;
  const sourceOffset = getNodeBoundaryOffset(deltaX, deltaY);
  const targetOffset = getNodeBoundaryOffset(deltaX, deltaY);
  elements.line.setAttribute("x1", String(source.x + deltaX * sourceOffset));
  elements.line.setAttribute("y1", String(source.y + deltaY * sourceOffset));
  elements.line.setAttribute("x2", String(target.x - deltaX * targetOffset));
  elements.line.setAttribute("y2", String(target.y - deltaY * targetOffset));
  elements.label.style.left = `${(source.x + target.x) / 2}px`;
  elements.label.style.top = `${(source.y + target.y) / 2}px`;
}

/** Neuberechnet alle Linien, nachdem ein Account verschoben wurde. Keine Parameter. @returns {void} */
function updateNetworkEdges() {
  for (const relationship of graphRelationships) {
    const source = networkPositions.get(relationship.fromDid);
    const target = networkPositions.get(relationship.toDid);
    const elements = networkEdgeElements.get(relationship.id);
    if (!source || !target || !elements) continue;
    updateNetworkEdge(relationship, source, target, elements);
  }
}

/** Berechnet den Anteil der Strecke bis zum Rand einer 180×60-Pixel-Accountkarte. @param {number} deltaX Horizontale Strecke zur Nachbarkarte. @param {number} deltaY Vertikale Strecke zur Nachbarkarte. @returns {number} Faktor zwischen Kartenmittelpunkt und Kartengrenze. */
function getNodeBoundaryOffset(deltaX, deltaY) {
  let horizontalOffset = Number.POSITIVE_INFINITY;
  let verticalOffset = Number.POSITIVE_INFINITY;
  if (deltaX !== 0) horizontalOffset = 90 / Math.abs(deltaX);
  if (deltaY !== 0) verticalOffset = 30 / Math.abs(deltaY);
  return Math.min(horizontalOffset, verticalOffset);
}

/** Rendert einen auswählbaren Account-Knoten an seiner berechneten Weltkoordinate. @param {object} account Gespeicherte Account-Metadaten. @param {{x:number,y:number}} position Position des Knotens. @param {string} centerDid DID des aktuellen Mittelpunkts. @param {object} options Optionale Markierung als Kernmitglied oder Bubble-Kopie. @returns {void} */
function renderNetworkNode(account, position, centerDid, options = {}) {
  const node = cloneNetworkTemplate("threadline-network-node-template");
  const label = getNetworkAccountLabel(account);
  node.dataset.did = account.did;
  if (options.isReplica) {
    node.dataset.replica = "true";
    node.dataset.bubbleId = options.bubbleId;
  }
  node.dataset.x = String(position.x);
  node.dataset.y = String(position.y);
  if (options.isCommonCore) node.classList.add("is-common-core");
  node.setAttribute("aria-label", `${label}, als Fokus auswählen und ziehen`);
  node.setAttribute("aria-pressed", String(account.did === centerDid));
  node.style.left = `${position.x}px`;
  node.style.top = `${position.y}px`;
  node.querySelector("[data-name]").textContent = label;
  let handle = account.did;
  if (account.handle) handle = `@${account.handle}`;
  node.querySelector("[data-handle]").textContent = handle;
  node.querySelector("[data-initials]").textContent = getAccountInitials(account);
  const membershipBadge = node.querySelector("[data-membership-badge]");
  if (options.isCommonCore && membershipBadge) {
    membershipBadge.hidden = false;
    membershipBadge.textContent = "Gemeinsamer Kern";
    node.setAttribute("aria-label", `${label}, gemeinsamer Kern aller ausgewählten Bubbles`);
  }
  if (account.avatar) showNetworkAvatar(node, account.avatar);
  node.addEventListener("pointerenter", handleNetworkAccountPreviewEnter);
  node.addEventListener("pointerleave", handleNetworkAccountPreviewLeave);
  node.addEventListener("focus", handleNetworkAccountPreviewEnter);
  node.addEventListener("blur", handleNetworkAccountPreviewLeave);
  networkNodes.appendChild(node);
  if (!options.isReplica) networkNodeElements.set(account.did, node);
}

/** Plant eine verzögerte Notizvorschau für die betretene Account-Karte. @param {PointerEvent|FocusEvent} event Pointer- oder Fokusereignis der Karte. @returns {void} */
function handleNetworkAccountPreviewEnter(event) {
  if ("pointerType" in event && event.pointerType === "touch") return;
  clearTimeout(networkAccountPreviewTimer);
  clearTimeout(networkAccountPreviewCloseTimer);
  const node = event.currentTarget;
  if (networkAccountPreview && networkAccountPreview.dataset.did === node.dataset.did) {
    hoveredNetworkAccount = node;
    return;
  }
  if (networkAccountPreview && networkAccountPreview.dataset.did !== node.dataset.did) closeNetworkAccountPreview();
  hoveredNetworkAccount = node;
  networkAccountPreviewTimer = window.setTimeout(() => {
    if (hoveredNetworkAccount !== node) return;
    showNetworkAccountPreview(node);
  }, NETWORK_ACCOUNT_PREVIEW_DELAY);
}

/** Plant das Schließen der Notizvorschau, sofern der Pointer nicht in die Vorschau wechselt. @param {PointerEvent|FocusEvent} event Pointer- oder Fokusereignis der Karte. @returns {void} */
function handleNetworkAccountPreviewLeave(event) {
  const relatedTarget = event.relatedTarget;
  if (networkAccountPreview && relatedTarget instanceof Node && networkAccountPreview.contains(relatedTarget)) return;
  hoveredNetworkAccount = null;
  clearTimeout(networkAccountPreviewTimer);
  scheduleNetworkAccountPreviewClose();
}

/** Rendert die lokale Notiz zum Account und platziert das Popup neben der Account-Karte. @param {HTMLElement} node Account-Karte unter dem Pointer oder Fokus. @returns {void} */
function showNetworkAccountPreview(node) {
  if (networkAccountPreview) networkAccountPreview.remove();
  const account = graphAccounts.find((entry) => entry.did === node.dataset.did);
  if (!account) return;
  const preview = cloneNetworkTemplate("threadline-network-account-preview-template");
  preview.dataset.did = account.did;
  const avatar = preview.querySelector("[data-preview-avatar]");
  const initials = preview.querySelector("[data-preview-initials]");
  const label = getNetworkAccountLabel(account);
  preview.querySelector("[data-preview-name]").textContent = label;
  let handle = account.did;
  if (account.handle) handle = `@${account.handle}`;
  preview.querySelector("[data-preview-handle]").textContent = handle;
  let note = account.note;
  if (!note) note = "Keine Notiz gespeichert.";
  preview.querySelector("[data-preview-note]").textContent = note;
  initials.textContent = getAccountInitials(account);
  if (account.avatar) {
    avatar.src = account.avatar;
    avatar.hidden = false;
    initials.hidden = true;
    avatar.addEventListener("error", handleNetworkPreviewAvatarError, { once: true });
  }
  preview.addEventListener("pointerenter", handleNetworkAccountPreviewEnterPopup);
  preview.addEventListener("pointerleave", handleNetworkAccountPreviewLeavePopup);
  preview.addEventListener("pointerdown", handleNetworkAccountPreviewPointerDown);
  document.body.appendChild(preview);
  networkAccountPreview = preview;
  positionNetworkAccountPreview(node, preview);
}

/** Zeigt bei einem nicht ladbaren Popup-Avatar wieder den Initialen-Platzhalter. @param {Event} event Fehlerereignis des Vorschau-Avatars. @returns {void} */
function handleNetworkPreviewAvatarError(event) {
  const image = event.currentTarget;
  image.hidden = true;
  const initials = image.parentElement.querySelector("[data-preview-initials]");
  if (initials) initials.hidden = false;
}

/** Positioniert die Vorschau im sichtbaren Fensterbereich neben der Account-Karte. @param {HTMLElement} node Account-Karte. @param {HTMLElement} preview Vorschau-Popup. @returns {void} */
function positionNetworkAccountPreview(node, preview) {
  const bounds = node.getBoundingClientRect();
  const margin = 12;
  let left = bounds.left;
  let top = bounds.bottom + 8;
  if (left + preview.offsetWidth > window.innerWidth - margin) left = bounds.right - preview.offsetWidth;
  if (top + preview.offsetHeight > window.innerHeight - margin) top = bounds.top - preview.offsetHeight - 8;
  left = Math.max(margin, Math.min(left, window.innerWidth - preview.offsetWidth - margin));
  top = Math.max(margin, Math.min(top, window.innerHeight - preview.offsetHeight - margin));
  preview.style.left = `${left}px`;
  preview.style.top = `${top}px`;
}

/** Hält die Notizvorschau geöffnet, solange der Pointer über ihr steht. Keine Parameter. @returns {void} */
function handleNetworkAccountPreviewEnterPopup() {
  clearTimeout(networkAccountPreviewCloseTimer);
}

/** Plant das Schließen der Notizvorschau nach dem Verlassen des Popups. @param {PointerEvent} event Pointer-Ereignis des Popups. @returns {void} */
function handleNetworkAccountPreviewLeavePopup(event) {
  const relatedTarget = event.relatedTarget;
  if (hoveredNetworkAccount && relatedTarget instanceof Node && hoveredNetworkAccount.contains(relatedTarget)) return;
  scheduleNetworkAccountPreviewClose();
}

/** Verhindert, dass ein Klick auf das nicht interaktive Popup das Netzwerk verschiebt. @param {PointerEvent} event Pointer-Ereignis im Popup. @returns {void} */
function handleNetworkAccountPreviewPointerDown(event) {
  event.stopPropagation();
}

/** Plant das Schließen der Notizvorschau mit kurzer Übergangszeit zwischen Karte und Popup. Keine Parameter. @returns {void} */
function scheduleNetworkAccountPreviewClose() {
  clearTimeout(networkAccountPreviewCloseTimer);
  networkAccountPreviewCloseTimer = window.setTimeout(closeNetworkAccountPreview, 180);
}

/** Schließt das Account-Popup und verwirft ausstehende Verzögerungstimer. Keine Parameter. @returns {void} */
function closeNetworkAccountPreview() {
  clearTimeout(networkAccountPreviewTimer);
  clearTimeout(networkAccountPreviewCloseTimer);
  if (networkAccountPreview) networkAccountPreview.remove();
  networkAccountPreview = null;
  hoveredNetworkAccount = null;
}

/** Platziert einen bestehenden Account-Knoten an seiner gespeicherten Weltkoordinate. @param {string} did DID des Accounts. @returns {void} */
function updateNetworkNodePosition(did) {
  const node = networkNodeElements.get(did);
  const position = networkPositions.get(did);
  if (!node || !position) return;
  node.style.left = `${position.x}px`;
  node.style.top = `${position.y}px`;
  node.dataset.x = String(position.x);
  node.dataset.y = String(position.y);
}

/** Zeigt ein geladenes Profilbild im passenden Account-Knoten statt der Initialen. @param {HTMLElement} node Account-Knoten. @param {string} avatarUrl Sichere HTTPS-Adresse des Profilbildes. @returns {void} */
function showNetworkAvatar(node, avatarUrl) {
  const image = node.querySelector("[data-avatar]");
  const initials = node.querySelector("[data-initials]");
  image.src = avatarUrl;
  image.hidden = false;
  initials.hidden = true;
  image.addEventListener("error", handleNetworkAvatarError, { once: true });
}

/** Stellt bei einem nicht ladbaren Bild die Initialen des Accounts wieder her. @param {Event} event Fehlerereignis des Profilbildes. @returns {void} */
function handleNetworkAvatarError(event) {
  const image = event.currentTarget;
  image.hidden = true;
  const initials = image.parentElement.querySelector("[data-initials]");
  if (initials) initials.hidden = false;
}

/** Lädt öffentliche Avatarbilder mit begrenzter Parallelität, ohne den ersten Diagrammaufbau aufzuhalten. @param {Array<object>} accounts Accounts im Netzwerk. @returns {Promise<void>} Abschluss der Avatar-Abfragen. */
async function loadNetworkAvatars(accounts) {
  const pendingAccounts = accounts.slice();
  const workerCount = Math.min(4, pendingAccounts.length);
  const workers = [];
  for (let index = 0; index < workerCount; index++) {
    workers.push(loadNextNetworkAvatar(pendingAccounts));
  }
  await Promise.all(workers);
}

/** Lädt nacheinander Avatare aus der gemeinsamen Warteschlange. @param {Array<object>} pendingAccounts Noch nicht bearbeitete Accounts. @returns {Promise<void>} Abschluss der zugewiesenen Profilabfragen. */
async function loadNextNetworkAvatar(pendingAccounts) {
  while (pendingAccounts.length > 0) {
    const account = pendingAccounts.shift();
    if (account.avatar) continue;
    try {
      const profile = await ThreadlineAccountClient.getPublicProfile(account.did);
      if (!profile.avatar) continue;
      account.avatar = profile.avatar;
      for (const node of networkNodes.querySelectorAll(".threadline-network-node")) {
        if (node.dataset.did === account.did) showNetworkAvatar(node, profile.avatar);
      }
    } catch {
      continue;
    }
  }
}

/** Bildet einen kurzen Avatar-Platzhalter aus Anzeigename oder Handle. @param {object} account Gespeicherte Account-Metadaten. @returns {string} Ein oder zwei Anfangsbuchstaben. */
function getAccountInitials(account) {
  let source = account.displayName;
  if (!source) source = account.handle;
  if (!source) source = account.did;
  const words = source.replace(/^@/, "").split(/[\s._-]+/).filter(Boolean);
  let initials = "";
  for (const word of words.slice(0, 2)) initials += word.charAt(0).toUpperCase();
  if (initials) return initials;
  return "?";
}

/** Füllt die Mittelpunkt-Auswahl und zeigt Netzwerk oder Leerzustand an. @param {Array<object>} accounts Accounts im Netzwerk. @param {Array<object>} relationships Gespeicherte Verbindungen. @returns {void} */
function renderNetworkPage(accounts, relationships, preferredCenterDid) {
  graphAccounts = accounts;
  centerSelect.replaceChildren();
  for (const account of accounts) {
    const option = document.createElement("option");
    option.value = account.did;
    option.textContent = getNetworkAccountLabel(account);
    centerSelect.appendChild(option);
  }
  const hasAccounts = accounts.length > 0;
  emptyMessage.hidden = hasAccounts;
  networkPage.querySelector("[data-network-scroll]").hidden = !hasAccounts;
  centerSelect.disabled = !hasAccounts;
  if (!hasAccounts) {
    networkStatus.textContent = "Noch keine Accounts im Netzwerk.";
    return;
  }

  let centerDid = preferredCenterDid;
  let hasCurrentCenter = false;
  for (const account of accounts) {
    if (account.did === centerDid) hasCurrentCenter = true;
  }
  if (!hasCurrentCenter) centerDid = getSuggestedCenterDid(accounts, relationships);
  centerSelect.value = centerDid;
  networkLayout.centerDid = centerDid;
  let statusText = `${accounts.length} Accounts · ${relationships.length} Beziehungen`;
  if (activeBubbles.length > 0) statusText = `${activeBubbles.length} Bubbles · ${statusText}`;
  networkStatus.textContent = statusText;
  renderNetworkGraph(accounts, relationships, centerDid);
  void loadNetworkAvatars(accounts);
  requestAnimationFrame(restoreNetworkView);
}

/** Wählt einen Account als Fokus und scrollt ihn in die Mitte der sichtbaren Fläche. @param {string} did DID des Fokus-Accounts. @param {boolean} save Ob die Fokusänderung gespeichert werden soll. @returns {void} */
function focusNetworkAccount(did, save) {
  const node = networkNodeElements.get(did);
  if (!node) return;
  centerSelect.value = did;
  networkLayout.centerDid = did;
  updateNetworkFocus(did);
  const viewportBounds = networkViewport.getBoundingClientRect();
  const nodeBounds = node.getBoundingClientRect();
  const nodeCenterX = nodeBounds.left + nodeBounds.width / 2;
  const nodeCenterY = nodeBounds.top + nodeBounds.height / 2;
  const viewportCenterX = viewportBounds.left + networkViewport.clientWidth / 2;
  const viewportCenterY = viewportBounds.top + networkViewport.clientHeight / 2;
  networkViewport.scrollTo({
    left: networkViewport.scrollLeft + nodeCenterX - viewportCenterX,
    top: networkViewport.scrollTop + nodeCenterY - viewportCenterY,
    behavior: "smooth",
  });
  if (save) scheduleNetworkLayoutSave();
}

/** Ordnet alle Accounts radial um den gewählten Fokus an und zentriert ihn im Diagrammfeld. @param {string} did DID des neuen Mittelpunkts. @returns {void} */
function arrangeNetworkAroundAccount(did) {
  if (!networkNodeElements.has(did)) return;
  networkLayout.positions = {};
  for (const bubble of activeBubbles) {
    delete networkLayout.bubblePositions[bubble.id];
    delete networkLayout.membershipPositions[bubble.id];
  }
  networkLayout.centerDid = did;
  renderNetworkGraph(graphAccounts, graphRelationships, did, true);
  requestAnimationFrame(() => {
    focusNetworkAccount(did, false);
    scheduleNetworkLayoutSave();
  });
}

/** Stellt gespeicherten Zoom und Bildausschnitt wieder her oder fokussiert den vorgeschlagenen Account. Keine Parameter. @returns {void} */
function restoreNetworkView() {
  if (networkLayout.hasSavedView) {
    networkViewport.scrollLeft = networkLayout.scrollLeft;
    networkViewport.scrollTop = networkLayout.scrollTop;
    return;
  }
  focusNetworkAccount(centerSelect.value, false);
}

/** Übernimmt die Auswahl eines Fokus-Accounts aus dem Auswahlfeld. Keine Parameter. @returns {void} */
function handleNetworkCenterChange() {
  focusNetworkAccount(centerSelect.value, true);
}

/** Fokussiert einen Account bei Tastaturaktivierung seiner Diagramm-Schaltfläche. @param {MouseEvent} event Klickereignis eines Knotens. @returns {void} */
function handleNetworkNodeClick(event) {
  if (event.detail !== 0) return;
  const node = event.target.closest(".threadline-network-node");
  if (!node) return;
  focusNetworkAccount(node.dataset.did, true);
}

/** Startet das Ziehen eines Account-Knotens oder das Verschieben der freien Diagrammfläche. @param {PointerEvent} event Zeigerereignis im Diagrammfenster. @returns {void} */
function handleNetworkPointerDown(event) {
  if (event.button !== 0 || !event.isPrimary) return;
  if (!(event.target instanceof Element)) return;
  closeNetworkAccountPreview();
  const bubbleZone = event.target.closest(".threadline-network-bubble-zone");
  if (bubbleZone) {
    const bubbleId = bubbleZone.dataset.bubbleId;
    const position = networkLayout.bubblePositions[bubbleId];
    const memberStarts = new Map();
    for (const memberDid of getPrimaryBubbleMembers(bubbleId)) {
      const memberPosition = networkPositions.get(memberDid);
      if (memberPosition) memberStarts.set(memberDid, { x: memberPosition.x, y: memberPosition.y });
    }
    const replicaStarts = Array.from(networkNodes.querySelectorAll(`.threadline-network-node[data-replica="true"][data-bubble-id="${CSS.escape(bubbleId)}"]`), (replica) => ({
      node: replica,
      x: Number(replica.dataset.x),
      y: Number(replica.dataset.y),
    }));
    event.preventDefault();
    dragState = { kind: "bubble", bubbleId, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startPosition: { x: position.x, y: position.y }, memberStarts, replicaStarts, moved: false };
    bubbleZone.setPointerCapture(event.pointerId);
    networkPage.classList.add("is-dragging");
    return;
  }
  const node = event.target.closest(".threadline-network-node");
  if (node) {
    const did = node.dataset.did;
    if (node.dataset.replica === "true") {
      event.preventDefault();
      dragState = {
        kind: "replica",
        did,
        node,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startPosition: { x: Number(node.dataset.x), y: Number(node.dataset.y) },
        moved: false,
      };
      node.setPointerCapture(event.pointerId);
      networkPage.classList.add("is-dragging");
      return;
    }
    const position = networkPositions.get(did);
    if (!position) return;
    event.preventDefault();
    dragState = {
      kind: "node",
      did,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startPosition: { x: position.x, y: position.y },
      moved: false,
    };
    node.setPointerCapture(event.pointerId);
  } else {
    dragState = {
      kind: "pan",
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: networkViewport.scrollLeft,
      startScrollTop: networkViewport.scrollTop,
      moved: false,
    };
    networkViewport.setPointerCapture(event.pointerId);
  }
  networkPage.classList.add("is-dragging");
}

/** Verschiebt einen Account und seine Beziehungslinien oder schwenkt die Diagrammfläche. @param {PointerEvent} event Bewegungsereignis des aktiven Zeigers. @returns {void} */
function handleNetworkPointerMove(event) {
  if (!dragState || event.pointerId !== dragState.pointerId) return;
  const deltaX = event.clientX - dragState.startX;
  const deltaY = event.clientY - dragState.startY;
  if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) dragState.moved = true;
  if (!dragState.moved) return;
  event.preventDefault();
  if (dragState.kind === "node") {
    let position = expandNetworkForPosition({
      x: dragState.startPosition.x + deltaX / networkZoom,
      y: dragState.startPosition.y + deltaY / networkZoom,
    });
    const primaryBubbleId = getAccountPrimaryBubbleId(dragState.did);
    if (primaryBubbleId) position = constrainAccountPositionToBubble(position, primaryBubbleId);
    networkPositions.set(dragState.did, position);
    updateNetworkNodePosition(dragState.did);
    updateNetworkEdges();
  } else if (dragState.kind === "replica") {
    let position = expandNetworkForPosition({
      x: dragState.startPosition.x + deltaX / networkZoom,
      y: dragState.startPosition.y + deltaY / networkZoom,
    });
    position = constrainAccountPositionToBubble(position, dragState.node.dataset.bubbleId);
    dragState.node.style.left = `${position.x}px`;
    dragState.node.style.top = `${position.y}px`;
    dragState.node.dataset.x = String(position.x);
    dragState.node.dataset.y = String(position.y);
  } else if (dragState.kind === "bubble") {
    const position = expandNetworkForBubblePosition({
      x: dragState.startPosition.x + deltaX / networkZoom,
      y: dragState.startPosition.y + deltaY / networkZoom,
    }, dragState.bubbleId);
    networkLayout.bubblePositions[dragState.bubbleId] = position;
    for (const [did, startPosition] of dragState.memberStarts) {
      const nextPosition = { x: startPosition.x + deltaX / networkZoom, y: startPosition.y + deltaY / networkZoom };
      networkPositions.set(did, nextPosition);
      updateNetworkNodePosition(did);
    }
    for (const replica of dragState.replicaStarts) {
      const nextPosition = { x: replica.x + deltaX / networkZoom, y: replica.y + deltaY / networkZoom };
      replica.node.style.left = `${nextPosition.x}px`;
      replica.node.style.top = `${nextPosition.y}px`;
      replica.node.dataset.x = String(nextPosition.x);
      replica.node.dataset.y = String(nextPosition.y);
    }
    updateBubbleZonePosition(dragState.bubbleId);
    updateNetworkEdges();
  } else {
    networkViewport.scrollLeft = dragState.startScrollLeft - deltaX;
    networkViewport.scrollTop = dragState.startScrollTop - deltaY;
  }
}

/** Beendet eine Ziehbewegung und speichert eine geänderte Position oder Ansicht. @param {PointerEvent} event Loslass- oder Abbruchereignis. @param {boolean} focusOnClick Ob ein nicht gezogenes Konto fokussiert wird. @returns {void} */
function finishNetworkPointer(event, focusOnClick) {
  if (!dragState || event.pointerId !== dragState.pointerId) return;
  const finishedDrag = dragState;
  dragState = null;
  networkPage.classList.remove("is-dragging");
  if (finishedDrag.kind === "node") {
    if (finishedDrag.moved) scheduleNetworkLayoutSave();
    else if (focusOnClick) focusNetworkAccount(finishedDrag.did, true);
  } else if (finishedDrag.kind === "replica") {
    if (finishedDrag.moved) scheduleNetworkLayoutSave();
    else if (focusOnClick) focusNetworkAccount(finishedDrag.did, true);
  } else if (finishedDrag.kind === "bubble") {
    if (finishedDrag.moved) scheduleNetworkLayoutSave();
    else if (focusOnClick) focusNetworkAccount(centerSelect.value, true);
  } else if (finishedDrag.moved) {
    scheduleNetworkLayoutSave();
  }
}

/** Beendet eine Zeigerbewegung nach regulärem Loslassen. @param {PointerEvent} event Loslassereignis. @returns {void} */
function handleNetworkPointerUp(event) {
  finishNetworkPointer(event, true);
}

/** Beendet eine Zeigerbewegung nach einem vom Browser abgebrochenen Pointer. @param {PointerEvent} event Abbruchereignis. @returns {void} */
function handleNetworkPointerCancel(event) {
  finishNetworkPointer(event, false);
}

/** Setzt den Zoom um den Mauszeiger oder die Fenstermitte und bewahrt den angezeigten Bezugspunkt. @param {number} nextZoom Gewünschte Zoomstufe. @param {number|null} clientX Horizontale Bildschirmposition des Zoomankers. @param {number|null} clientY Vertikale Bildschirmposition des Zoomankers. @returns {void} */
function setNetworkZoom(nextZoom, clientX, clientY) {
  const next = Math.max(0.1, Math.min(2, nextZoom));
  if (next === networkZoom) return;
  const viewportBounds = networkViewport.getBoundingClientRect();
  let anchorX = networkViewport.clientWidth / 2;
  let anchorY = networkViewport.clientHeight / 2;
  if (typeof clientX === "number") anchorX = clientX - viewportBounds.left;
  if (typeof clientY === "number") anchorY = clientY - viewportBounds.top;
  const horizontalPadding = networkViewport.clientWidth / 2;
  const verticalPadding = networkViewport.clientHeight / 2;
  const graphX = (networkViewport.scrollLeft + anchorX - horizontalPadding) / networkZoom;
  const graphY = (networkViewport.scrollTop + anchorY - verticalPadding) / networkZoom;
  networkZoom = next;
  networkLayout.zoom = networkZoom;
  updateNetworkWorldSize();
  networkViewport.scrollLeft = graphX * networkZoom + horizontalPadding - anchorX;
  networkViewport.scrollTop = graphY * networkZoom + verticalPadding - anchorY;
  scheduleNetworkLayoutSave();
}

/** Passt die Diagrammfläche bei Fensteränderungen an und hält den gewählten Account mittig. @returns {void} */
function handleNetworkViewportResize() {
  updateNetworkWorldSize();
  focusNetworkAccount(centerSelect.value, false);
}

/** Verarbeitet Zoomknöpfe, Neuordnung und Fokussierung der Netzwerkansicht. @param {MouseEvent} event Klickereignis eines Ansichtsbuttons. @returns {void} */
function handleNetworkViewControlClick(event) {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.hasAttribute("data-zoom-in")) setNetworkZoom(networkZoom + 0.1, null, null);
  else if (button.hasAttribute("data-zoom-out")) setNetworkZoom(networkZoom - 0.1, null, null);
  else if (button.hasAttribute("data-reset-layout")) resetNetworkAccountLayout();
  else if (button.hasAttribute("data-fit-view")) fitNetworkViewToViewport();
  else if (button.hasAttribute("data-focus-center")) arrangeNetworkAroundAccount(centerSelect.value);
}

/** Verwirft Karten- und Bubble-Positionen der aktuellen Ansicht, berechnet passende Kreise neu und ordnet die Accounts darin an. Keine Parameter. @returns {void} */
function resetNetworkAccountLayout() {
  if (graphAccounts.length === 0) return;
  networkLayout.positions = {};
  networkLayout.membershipPositions = {};
  for (const bubble of activeBubbles) delete networkLayout.bubblePositions[bubble.id];
  networkLayout.hasSavedView = false;
  networkLayout.scrollLeft = 0;
  networkLayout.scrollTop = 0;
  const centerDid = centerSelect.value;
  networkLayout.centerDid = centerDid;
  renderNetworkGraph(graphAccounts, graphRelationships, centerDid);
  fitNetworkViewToViewport();
}

/** Passt Zoom und Ausschnitt so an, dass alle sichtbaren Bubble-Kreise, Accounts und Beziehungstexte ins Diagrammfenster passen. Keine Parameter. @returns {void} */
function fitNetworkViewToViewport() {
  let minimumX = Number.POSITIVE_INFINITY;
  let maximumX = Number.NEGATIVE_INFINITY;
  let minimumY = Number.POSITIVE_INFINITY;
  let maximumY = Number.NEGATIVE_INFINITY;
  for (const position of networkPositions.values()) {
    minimumX = Math.min(minimumX, position.x - 90);
    maximumX = Math.max(maximumX, position.x + 90);
    minimumY = Math.min(minimumY, position.y - 30);
    maximumY = Math.max(maximumY, position.y + 30);
  }
  for (const node of networkNodes.querySelectorAll(".threadline-network-node")) {
    const nodeX = Number(node.dataset.x);
    const nodeY = Number(node.dataset.y);
    if (!Number.isFinite(nodeX) || !Number.isFinite(nodeY)) continue;
    minimumX = Math.min(minimumX, nodeX - 90);
    maximumX = Math.max(maximumX, nodeX + 90);
    minimumY = Math.min(minimumY, nodeY - 30);
    maximumY = Math.max(maximumY, nodeY + 30);
  }
  for (const bubble of activeBubbles) {
    const position = networkLayout.bubblePositions[bubble.id];
    const zone = bubbleZoneElements.get(bubble.id);
    if (!position || !zone) continue;
    const radius = Number(zone.dataset.diameter) / 2;
    minimumX = Math.min(minimumX, position.x - radius);
    maximumX = Math.max(maximumX, position.x + radius);
    minimumY = Math.min(minimumY, position.y - radius);
    maximumY = Math.max(maximumY, position.y + radius);
  }
  for (const label of edgeLabels.children) {
    const labelX = Number.parseFloat(label.style.left);
    const labelY = Number.parseFloat(label.style.top);
    if (!Number.isFinite(labelX) || !Number.isFinite(labelY)) continue;
    minimumX = Math.min(minimumX, labelX - label.offsetWidth / 2);
    maximumX = Math.max(maximumX, labelX + label.offsetWidth / 2);
    minimumY = Math.min(minimumY, labelY - label.offsetHeight / 2);
    maximumY = Math.max(maximumY, labelY + label.offsetHeight / 2);
  }
  if (!Number.isFinite(minimumX) || !Number.isFinite(minimumY)) return;
  const contentWidth = Math.max(1, maximumX - minimumX);
  const contentHeight = Math.max(1, maximumY - minimumY);
  const availableWidth = Math.max(1, networkViewport.clientWidth - 80);
  const availableHeight = Math.max(1, networkViewport.clientHeight - 80);
  const fitZoom = Math.min(2, availableWidth / contentWidth, availableHeight / contentHeight);
  networkZoom = Math.max(0.1, fitZoom);
  networkLayout.zoom = networkZoom;
  updateNetworkWorldSize();
  const contentCenterX = (minimumX + maximumX) / 2;
  const contentCenterY = (minimumY + maximumY) / 2;
  networkViewport.scrollTo({
    left: Math.max(0, contentCenterX * networkZoom),
    top: Math.max(0, contentCenterY * networkZoom),
    behavior: "smooth",
  });
  scheduleNetworkLayoutSave();
}

/** Verarbeitet Strg-Mausrad als Zoomgeste, sonst bleibt das normale Scrollen verfügbar. @param {WheelEvent} event Mausradereignis über der Diagrammfläche. @returns {void} */
function handleNetworkWheel(event) {
  if (!event.ctrlKey) return;
  event.preventDefault();
  let zoomDelta = -0.1;
  if (event.deltaY > 0) zoomDelta = 0.1;
  setNetworkZoom(networkZoom + zoomDelta, event.clientX, event.clientY);
}

/** Speichert Positionen, Fokus, Zoom und Scrollausschnitt mit kurzer Verzögerung lokal. Keine Parameter. @returns {void} */
function scheduleNetworkLayoutSave() {
  clearTimeout(layoutSaveTimer);
  layoutSaveTimer = setTimeout(persistNetworkLayout, 250);
}

/** Schreibt die aktuelle Netzwerkansicht über den lokalen Account-Speicher. Keine Parameter. @returns {Promise<void>} Abschluss des Speicherns. */
async function persistNetworkLayout() {
  const positions = {};
  for (const [did, position] of networkPositions) positions[did] = { x: position.x, y: position.y };
  stashCurrentMembershipPositions();
  if (!networkLayout.viewPositions) networkLayout.viewPositions = {};
  networkLayout.viewPositions[getNetworkViewKey(activeBubbles, activeViewIncludesExternal)] = positions;
  networkLayout = {
    positions,
    membershipPositions: networkLayout.membershipPositions,
    viewPositions: networkLayout.viewPositions,
    bubblePositions: networkLayout.bubblePositions,
    selectedBubbleIds: activeBubbles.map((bubble) => bubble.id),
    showExternalAccounts: showExternalToggle.checked,
    showAllOverlaps: showAllOverlapsToggle.checked,
    showEdgeLabels: showEdgeLabelsToggle.checked,
    showEdgeArrows: showEdgeArrowsToggle.checked,
    zoom: networkZoom,
    centerDid: centerSelect.value,
    scrollLeft: networkViewport.scrollLeft,
    scrollTop: networkViewport.scrollTop,
    hasSavedView: true,
  };
  try {
    networkLayout = await ThreadlineAccountClient.saveNetworkLayout(networkLayout);
  } catch {
    console.debug("Threadline Account-Netzwerk: Ansicht konnte nicht gespeichert werden.");
  }
}

/** Lädt Accounts und Beziehungen aus der lokalen Erweiterungsablage. Keine Parameter. @returns {Promise<void>} Abschluss des Seitenaufbaus. */
async function loadNetwork() {
  try {
    const results = await Promise.all([
      ThreadlineAccountClient.getAll(),
      ThreadlineAccountClient.getNetworkLayout(),
    ]);
    networkData = results[0];
    networkLayout = results[1];
    if (typeof networkLayout.showEdgeLabels !== "boolean") networkLayout.showEdgeLabels = true;
    if (typeof networkLayout.showEdgeArrows !== "boolean") networkLayout.showEdgeArrows = true;
    if (typeof networkLayout.showAllOverlaps !== "boolean") networkLayout.showAllOverlaps = false;
    showAllOverlapsToggle.checked = networkLayout.showAllOverlaps;
    if (!networkLayout.membershipPositions) networkLayout.membershipPositions = {};
    showEdgeLabelsToggle.checked = networkLayout.showEdgeLabels;
    showEdgeArrowsToggle.checked = networkLayout.showEdgeArrows;
    edgeLabels.hidden = !networkLayout.showEdgeLabels;
    edgeSvg.hidden = !networkLayout.showEdgeArrows;
    edgeSvg.classList.toggle("is-hidden", !networkLayout.showEdgeArrows);
    networkZoom = networkLayout.zoom;
    if (!Array.isArray(networkData.bubbles)) networkData.bubbles = [];
    if (!networkLayout.bubblePositions) networkLayout.bubblePositions = {};
    if (!networkLayout.viewPositions) networkLayout.viewPositions = {};
    renderBubbleOptions();
    renderSelectedBubbleView(false);
  } catch {
    networkStatus.textContent = "Das Netzwerk konnte nicht geladen werden.";
    emptyMessage.hidden = false;
    emptyMessage.textContent = "Bitte öffne die Erweiterungsseite erneut. Die Account-Daten konnten nicht gelesen werden.";
  }
}

/** Verbindet Auswahl, Knoten-Klicks und initiales Laden. Keine Parameter. @returns {void} */
function initializeNetwork() {
  centerSelect.addEventListener("change", handleNetworkCenterChange);
  bubbleOptions.addEventListener("change", handleBubbleSelectionChange);
  showExternalToggle.addEventListener("change", handleBubbleSelectionChange);
  showAllOverlapsToggle.addEventListener("change", handleAllOverlapVisibilityChange);
  showEdgeLabelsToggle.addEventListener("change", handleEdgeLabelVisibilityChange);
  showEdgeArrowsToggle.addEventListener("change", handleEdgeArrowVisibilityChange);
  networkNodes.addEventListener("click", handleNetworkNodeClick);
  networkPage.querySelector("[data-zoom-in]").addEventListener("click", handleNetworkViewControlClick);
  networkPage.querySelector("[data-zoom-out]").addEventListener("click", handleNetworkViewControlClick);
  networkPage.querySelector("[data-reset-layout]").addEventListener("click", handleNetworkViewControlClick);
  networkPage.querySelector("[data-fit-view]").addEventListener("click", handleNetworkViewControlClick);
  networkPage.querySelector("[data-focus-center]").addEventListener("click", handleNetworkViewControlClick);
  networkViewport.addEventListener("pointerdown", handleNetworkPointerDown);
  networkViewport.addEventListener("pointermove", handleNetworkPointerMove);
  networkViewport.addEventListener("pointerup", handleNetworkPointerUp);
  networkViewport.addEventListener("pointercancel", handleNetworkPointerCancel);
  networkViewport.addEventListener("wheel", handleNetworkWheel, { passive: false });
  networkViewport.addEventListener("scroll", scheduleNetworkLayoutSave, { passive: true });
  window.addEventListener("resize", handleNetworkViewportResize);
  void loadNetwork();
}

initializeNetwork();
