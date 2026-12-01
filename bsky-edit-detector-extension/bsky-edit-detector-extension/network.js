"use strict";

const networkTemplate = document.querySelector("#threadline-network-page-template");
document.body.appendChild(networkTemplate.content.cloneNode(true));

const networkPage = document.querySelector(".threadline-network");
const centerSelect = networkPage.querySelector("[data-center]");
const networkStatus = networkPage.querySelector("[data-status]");
const emptyMessage = networkPage.querySelector("[data-empty]");
const networkViewport = networkPage.querySelector("[data-network-scroll]");
const networkWorld = networkPage.querySelector("[data-network-world]");
const networkCanvas = networkPage.querySelector("[data-network-canvas]");
const edgeSvg = networkPage.querySelector("[data-edges]");
const edgeLines = networkPage.querySelector("[data-edge-lines]");
const edgeLabels = networkPage.querySelector("[data-edge-labels]");
const networkNodes = networkPage.querySelector("[data-nodes]");
const zoomLevel = networkPage.querySelector("[data-zoom-level]");
let networkData = { accounts: {}, relationships: [] };
let graphAccounts = [];
let networkLayout = { positions: {}, zoom: 1, centerDid: "", scrollLeft: 0, scrollTop: 0, hasSavedView: false };
let networkPositions = new Map();
let networkNodeElements = new Map();
let networkEdgeElements = new Map();
let graphSize = { width: 900, height: 620 };
let networkZoom = 1;
let dragState = null;
let layoutSaveTimer = null;
const NETWORK_EXPANSION_MARGIN = 180;
const NETWORK_EXPANSION_STEP = 500;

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

/** Zeichnet alle Accounts und gerichteten Beziehungen ausgehend vom gewählten Mittelpunkt. @param {Array<object>} accounts Accounts im Netzwerk. @param {Array<object>} relationships Gespeicherte Verbindungen. @param {string} centerDid DID des Mittelpunkts. @returns {void} */
function renderNetworkGraph(accounts, relationships, centerDid) {
  edgeLines.replaceChildren();
  edgeLabels.replaceChildren();
  networkNodes.replaceChildren();
  networkPositions = new Map();
  networkNodeElements = new Map();
  networkEdgeElements = new Map();
  let centerAccount = null;
  const outerAccounts = [];
  for (const account of accounts) {
    if (account.did === centerDid) centerAccount = account;
    else outerAccounts.push(account);
  }
  if (!centerAccount) return;

  const radius = Math.max(220, (outerAccounts.length * 205) / (Math.PI * 2));
  const width = Math.max(900, radius * 2 + 240);
  const height = Math.max(620, radius * 2 + 240);
  const centerX = width / 2;
  const centerY = height / 2;
  graphSize = { width, height };

  networkPositions.set(centerDid, { x: centerX, y: centerY });
  for (let index = 0; index < outerAccounts.length; index++) {
    const angle = -Math.PI / 2 + (Math.PI * 2 * index) / outerAccounts.length;
    const account = outerAccounts[index];
    networkPositions.set(account.did, {
      x: centerX + Math.cos(angle) * radius,
      y: centerY + Math.sin(angle) * radius,
    });
  }

  for (const account of accounts) {
    const savedPosition = networkLayout.positions[account.did];
    if (!savedPosition) continue;
    networkPositions.set(account.did, { x: Number(savedPosition.x), y: Number(savedPosition.y) });
  }

  fitGraphToSavedPositions();
  updateNetworkGraphDimensions();
  for (const relationship of relationships) {
    const source = networkPositions.get(relationship.fromDid);
    const target = networkPositions.get(relationship.toDid);
    if (!source || !target) continue;
    renderNetworkEdge(relationship, source, target);
  }

  for (const account of accounts) {
    const position = networkPositions.get(account.did);
    renderNetworkNode(account, position, centerDid);
  }
  updateNetworkFocus(centerDid);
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
  const leftExpansion = getExpansionDistance(-minimumX);
  const topExpansion = getExpansionDistance(-minimumY);
  const rightExpansion = getExpansionDistance(maximumX - graphSize.width);
  const bottomExpansion = getExpansionDistance(maximumY - graphSize.height);
  if (!leftExpansion && !topExpansion && !rightExpansion && !bottomExpansion) return;
  for (const position of networkPositions.values()) {
    position.x += leftExpansion;
    position.y += topExpansion;
  }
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
  if (dragState && dragState.kind === "node") {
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
  for (const relationship of networkData.relationships) {
    if (relationship.fromDid === did) relatedDids.add(relationship.toDid);
    if (relationship.toDid === did) relatedDids.add(relationship.fromDid);
    const elements = networkEdgeElements.get(relationship.id);
    if (!elements) continue;
    const isFocused = relationship.fromDid === did || relationship.toDid === did;
    elements.line.classList.toggle("is-focused", isFocused);
    elements.label.classList.toggle("is-focused", isFocused);
  }
  for (const [accountDid, node] of networkNodeElements) {
    node.setAttribute("aria-pressed", String(accountDid === did));
    node.classList.toggle("is-related", relatedDids.has(accountDid));
  }
}

/** Fügt eine gerichtete Linie mit Beziehungstext zum SVG-Netzwerk hinzu. @param {object} relationship Gespeicherte Beziehung mit label. @param {{x:number,y:number}} source Position des Ausgangs-Accounts. @param {{x:number,y:number}} target Position des Ziel-Accounts. @returns {void} */
function renderNetworkEdge(relationship, source, target) {
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  edgeLines.appendChild(line);

  const label = cloneNetworkTemplate("threadline-network-edge-label-template");
  const labelText = label.querySelector("[data-label]");
  if (labelText) labelText.textContent = relationship.label;
  else label.textContent = relationship.label;
  edgeLabels.appendChild(label);
  const elements = { line, label };
  networkEdgeElements.set(relationship.id, elements);
  updateNetworkEdge(relationship, source, target, elements);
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
  for (const relationship of networkData.relationships) {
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

/** Rendert einen auswählbaren Account-Knoten am berechneten Diagrammpunkt. @param {object} account Gespeicherte Account-Metadaten. @param {{x:number,y:number}} position Position des Knotens. @param {string} centerDid DID des aktuellen Mittelpunkts. @returns {void} */
function renderNetworkNode(account, position, centerDid) {
  const node = cloneNetworkTemplate("threadline-network-node-template");
  const label = getNetworkAccountLabel(account);
  node.dataset.did = account.did;
  node.setAttribute("aria-label", `${label}, als Fokus auswählen und ziehen`);
  node.setAttribute("aria-pressed", String(account.did === centerDid));
  node.style.left = `${position.x}px`;
  node.style.top = `${position.y}px`;
  node.querySelector("[data-name]").textContent = label;
  let handle = account.did;
  if (account.handle) handle = `@${account.handle}`;
  node.querySelector("[data-handle]").textContent = handle;
  node.querySelector("[data-initials]").textContent = getAccountInitials(account);
  if (account.avatar) showNetworkAvatar(node, account.avatar);
  networkNodes.appendChild(node);
  networkNodeElements.set(account.did, node);
}

/** Platziert einen bestehenden Account-Knoten an seiner gespeicherten Weltkoordinate. @param {string} did DID des Accounts. @returns {void} */
function updateNetworkNodePosition(did) {
  const node = networkNodeElements.get(did);
  const position = networkPositions.get(did);
  if (!node || !position) return;
  node.style.left = `${position.x}px`;
  node.style.top = `${position.y}px`;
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
  const hasRelationships = relationships.length > 0;
  emptyMessage.hidden = hasRelationships;
  networkPage.querySelector("[data-network-scroll]").hidden = !hasRelationships;
  centerSelect.disabled = !hasRelationships;
  if (!hasRelationships) {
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
  networkStatus.textContent = `${accounts.length} Accounts · ${relationships.length} Beziehungen`;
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
  networkLayout.centerDid = did;
  renderNetworkGraph(graphAccounts, networkData.relationships, did);
  focusNetworkAccount(did, true);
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
  const node = event.target.closest(".threadline-network-node");
  if (node) {
    const did = node.dataset.did;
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
    const position = expandNetworkForPosition({
      x: dragState.startPosition.x + deltaX / networkZoom,
      y: dragState.startPosition.y + deltaY / networkZoom,
    });
    networkPositions.set(dragState.did, position);
    updateNetworkNodePosition(dragState.did);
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
  const next = Math.max(0.5, Math.min(2, nextZoom));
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

/** Verarbeitet Zoomknöpfe und die Aktion zum Fokussieren des gewählten Accounts. @param {MouseEvent} event Klickereignis eines Ansichtsbuttons. @returns {void} */
function handleNetworkViewControlClick(event) {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.hasAttribute("data-zoom-in")) setNetworkZoom(networkZoom + 0.1, null, null);
  else if (button.hasAttribute("data-zoom-out")) setNetworkZoom(networkZoom - 0.1, null, null);
  else if (button.hasAttribute("data-focus-center")) arrangeNetworkAroundAccount(centerSelect.value);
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
  networkLayout = {
    positions,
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
    networkZoom = networkLayout.zoom;
    const accounts = getConnectedAccounts(networkData);
    renderNetworkPage(accounts, networkData.relationships, networkLayout.centerDid);
  } catch {
    networkStatus.textContent = "Das Netzwerk konnte nicht geladen werden.";
    emptyMessage.hidden = false;
    emptyMessage.textContent = "Bitte öffne die Erweiterungsseite erneut. Die Account-Daten konnten nicht gelesen werden.";
  }
}

/** Verbindet Auswahl, Knoten-Klicks und initiales Laden. Keine Parameter. @returns {void} */
function initializeNetwork() {
  centerSelect.addEventListener("change", handleNetworkCenterChange);
  networkNodes.addEventListener("click", handleNetworkNodeClick);
  networkPage.querySelector("[data-zoom-in]").addEventListener("click", handleNetworkViewControlClick);
  networkPage.querySelector("[data-zoom-out]").addEventListener("click", handleNetworkViewControlClick);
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
