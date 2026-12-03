"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const storePath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/account-store.js");
const storeSource = fs.readFileSync(storePath, "utf8");
const bubblesPagePath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/bubbles.html");
const bubblesScriptPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/bubbles.js");
const networkScriptPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/network.js");
const networkHtmlPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/network.html");
const networkCssPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/network.css");
const accountUiPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/account-ui.js");
const accountTemplatesPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/account-templates.html");
const accountStylesPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/styles.css");
const backgroundPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/background.js");
const settingsPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/settings.js");
const bubblesPage = fs.readFileSync(bubblesPagePath, "utf8");
const bubblesScript = fs.readFileSync(bubblesScriptPath, "utf8");
const networkScript = fs.readFileSync(networkScriptPath, "utf8");
const networkHtml = fs.readFileSync(networkHtmlPath, "utf8");
const networkCss = fs.readFileSync(networkCssPath, "utf8");
const accountUi = fs.readFileSync(accountUiPath, "utf8");
const accountTemplates = fs.readFileSync(accountTemplatesPath, "utf8");
const accountStyles = fs.readFileSync(accountStylesPath, "utf8");
const backgroundScript = fs.readFileSync(backgroundPath, "utf8");
const settingsScript = fs.readFileSync(settingsPath, "utf8");
const storage = new Map();
const chrome = {
  storage: {
    local: {
      async get(key) { return { [key]: storage.get(key) }; },
      async set(values) { for (const [key, value] of Object.entries(values)) storage.set(key, value); },
    },
  },
};
const store = vm.runInNewContext(`${storeSource}\nThreadlineAccountStore`, { chrome });
const accountOne = "did:plc:accountone";
const accountTwo = "did:plc:accounttwo";

/** Prüft Bubble-Mitgliedschaften, Bereinigung, Ansichtspositionen und JSON-Import. @returns {Promise<void>} Abschluss der Speicherprüfungen. */
async function checkBubbles() {
  assert.match(bubblesPage, /id="threadline-bubbles-page-template"/);
  assert.match(bubblesPage, /id="threadline-bubble-card-template"/);
  assert.match(bubblesScript, /searchPublicProfiles/);
  assert.match(bubblesScript, /addProfileToBubble/);
  assert.match(bubblesScript, /dataTransfer\.setData/);
  assert.match(bubblesScript, /removeBubbleMember/);
  assert.match(networkScript, /closest\("\.threadline-network-bubble-zone"\)/);
  assert.match(networkScript, /bubbleZone\.setPointerCapture/);
  assert.match(networkCss, /\.threadline-network-bubble-zone\s*\{[^}]*pointer-events: auto/s);
  assert.match(accountUi, /function isPostAuthorAvatar/);
  assert.match(accountUi, /function addBubbleAvatarAction/);
  assert.match(accountUi, /function openBubbleDialog/);
  assert.match(accountUi, /handleBubbleManagementNavigation/);
  assert.match(accountUi, /threadline-open-sociogram-page/);
  assert.match(backgroundScript, /const SOCIOGRAM_PAGES = \["accounts\.html", "bubbles\.html", "network\.html"\]/);
  assert.match(backgroundScript, /function handleSociogramNavigationMessage/);
  assert.match(backgroundScript, /threadline-open-sociogram-page/);
  assert.match(settingsScript, /threadline-open-sociogram-page/);
  assert.match(accountUi, /ThreadlineAccountClient\.saveBubble\(updatedBubble, \[activeProfile\]\)/);
  assert.match(accountTemplates, /id="threadline-account-bubble-template"/);
  assert.match(accountTemplates, /id="threadline-account-bubble-icon-template"/);
  assert.match(networkScript, /function centerBubbleGraphOnAccount/);
  assert.match(networkScript, /function getBubbleExternalPositions/);
  assert.match(networkScript, /for \(const bubble of networkData\.bubbles \|\| \[\]\)/);
  assert.match(networkScript, /function getRadialAccountPositions/);
  assert.match(networkScript, /function getBubbleEdgeDistanceInDirection/);
  assert.match(networkScript, /accountEdgeDistance \+ 24/);
  assert.match(networkScript, /Object\.keys\(networkData\.accounts \|\| \{\}\)/);
  assert.match(networkScript, /function getBubbleExternalRadius/);
  assert.match(networkScript, /external-v3/);
  assert.match(networkScript, /directAccounts, centerX, centerY, 440/);
  assert.match(networkScript, /for \(const bubble of activeBubbles\) delete networkLayout\.bubblePositions\[bubble\.id\]/);
  assert.match(networkScript, /fitNetworkViewToViewport\(\)/);
  assert.match(networkScript, /renderNetworkGraph\(graphAccounts, graphRelationships, did, true\)/);
  assert.match(networkScript, /getNetworkViewKey\(activeBubbles, activeViewIncludesExternal\)/);
  assert.match(networkScript, /function fitNetworkViewToViewport/);
  assert.match(networkScript, /function resetNetworkAccountLayout/);
  assert.match(networkScript, /\[data-reset-layout\]/);
  assert.match(networkHtml, /data-reset-layout/);
  assert.match(networkScript, /\[data-fit-view\]/);
  assert.match(networkScript, /Math\.max\(0\.1, Math\.min\(2, nextZoom\)\)/);
  assert.match(networkCss, /\.threadline-network\s*\{[^}]*width: 100%/s);
  assert.match(networkCss, /\.threadline-network-controls\s*\{[^}]*position: sticky/s);
  assert.match(networkCss, /html,\s*body\s*\{[^}]*overflow: hidden/s);
  assert.match(networkCss, /\.threadline-network-scroll\s*\{[^}]*min-height: 0/s);
  assert.match(networkCss, /\.threadline-network-world\s*\{[^}]*min-width: 0;[^}]*min-height: 0/s);
  assert.match(networkCss, /\.threadline-network-scroll\s*\{[^}]*flex: 1 1 0/s);
  assert.match(accountStyles, /\.threadline-account-bubble-icon\s*\{/);

  const graphFixture = {
    bubbles: [
      { id: "cologne", memberDids: [accountOne] },
      { id: "bonn", memberDids: [accountTwo, "did:plc:accountthree"] },
    ],
    accounts: { "did:plc:phosie": { did: "did:plc:phosie", handle: "phosie.example", displayName: "Phosie" } },
    relationships: [
      { id: "selected-to-outside", fromDid: accountOne, toDid: "did:plc:outside", label: "connected" },
      { id: "bonn-members", fromDid: accountTwo, toDid: "did:plc:accountthree", label: "friends" },
      { id: "outside-chain", fromDid: "did:plc:outside", toDid: "did:plc:phosie", label: "external chain" },
    ],
  };
  const graphFunctionStart = networkScript.indexOf("function buildBubbleGraph(");
  const graphFunctionEnd = networkScript.indexOf("\n}\n", graphFunctionStart) + 2;
  const buildBubbleGraph = vm.runInNewContext(`(${networkScript.slice(graphFunctionStart, graphFunctionEnd)})`, { networkData: graphFixture });
  const selectedOnly = buildBubbleGraph([graphFixture.bubbles[0]], false);
  assert.deepEqual(Array.from(selectedOnly.accounts, (account) => account.did), [accountOne]);
  assert.deepEqual(Array.from(selectedOnly.relationships, (relationship) => relationship.id), []);
  const withOutside = buildBubbleGraph([graphFixture.bubbles[0]], true);
  assert.deepEqual(new Set(Array.from(withOutside.accounts, (account) => account.did)), new Set([accountOne, accountTwo, "did:plc:accountthree", "did:plc:outside", "did:plc:phosie"]));
  assert.deepEqual(new Set(Array.from(withOutside.relationships, (relationship) => relationship.id)), new Set(["selected-to-outside", "bonn-members", "outside-chain"]));

  const initial = await store.handleRequest({ type: "threadline-accounts-get" });
  assert.deepEqual(Array.from(initial.bubbles), []);
  assert.equal(initial.schemaVersion, 2);

  const saved = await store.handleRequest({
    type: "threadline-accounts-save-bubble",
    bubble: { id: "friends", name: "  Freundeskreis  ", memberDids: [accountOne, accountOne, "invalid"] },
    profiles: [{ did: accountOne, handle: "one.example", displayName: "One" }],
  });
  assert.equal(saved.bubbles[0].name, "Freundeskreis");
  assert.deepEqual(Array.from(saved.bubbles[0].memberDids), [accountOne]);

  const withNote = await store.handleRequest({ type: "threadline-accounts-save-note", did: accountOne, note: "Private Notiz" });
  const renamed = await store.handleRequest({
    type: "threadline-accounts-save-bubble",
    bubble: { id: "friends", name: "Freunde", memberDids: [accountOne, accountTwo] },
    profiles: [{ did: accountOne, handle: "one.updated", displayName: "One Updated" }, { did: accountTwo, handle: "two.example", displayName: "Two" }],
  });
  assert.equal(renamed.accounts[accountOne].note, "Private Notiz");
  assert.equal(renamed.accounts[accountOne].displayName, "One Updated");
  assert.deepEqual(Array.from(renamed.bubbles[0].memberDids), [accountOne, accountTwo]);

  const layout = await store.handleRequest({
    type: "threadline-network-layout-save",
    layout: {
      positions: { [accountOne]: { x: 120, y: 240 } },
      viewPositions: { "bubbles:friends": { [accountOne]: { x: 300, y: 400 } } },
      bubblePositions: { friends: { x: 500, y: 600 } },
      selectedBubbleIds: ["friends", "invalid id"],
      showExternalAccounts: true,
    },
  });
  assert.deepEqual(Array.from(layout.selectedBubbleIds), ["friends"]);
  assert.deepEqual({ ...layout.bubblePositions.friends }, { x: 500, y: 600 });

  const imported = await store.handleRequest({
    type: "threadline-accounts-import",
    data: {
      accounts: {},
      relationships: [],
      bubbles: [{ id: "colleagues", name: "Kollegium", memberDids: [accountTwo] }],
      networkLayout: { bubblePositions: { colleagues: { x: 700, y: 800 } }, selectedBubbleIds: ["colleagues"] },
    },
  });
  assert.deepEqual(Array.from(imported.bubbles.map((bubble) => bubble.id)).sort(), ["colleagues", "friends"]);
  const importedLayout = await store.handleRequest({ type: "threadline-network-layout-get" });
  assert.deepEqual(Array.from(importedLayout.selectedBubbleIds), ["colleagues"]);
  assert.deepEqual({ ...importedLayout.bubblePositions.colleagues }, { x: 700, y: 800 });

  const demoAvatarDid = "did:plc:demoavatar";
  const unsafeAvatarDid = "did:plc:unsafeavatar";
  const demoAvatarSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><circle cx="48" cy="48" r="48" fill="#4678c8"/><text x="48" y="56" text-anchor="middle" font-family="Arial,sans-serif" font-size="32" font-weight="700" fill="#ffffff">NM</text></svg>';
  const demoImport = await store.handleRequest({
    type: "threadline-accounts-import",
    data: {
      accounts: {
        [demoAvatarDid]: { did: demoAvatarDid, handle: "nora.example", displayName: "Nora", demoAvatarSvg },
        [unsafeAvatarDid]: { did: unsafeAvatarDid, handle: "bad.example", demoAvatarSvg: '<svg onload="alert(1)"></svg>' },
      },
      relationships: [],
      bubbles: [],
    },
  });
  assert.match(demoImport.accounts[demoAvatarDid].avatar, /^data:image\/svg\+xml;charset=utf-8,/);
  assert.equal(demoImport.accounts[demoAvatarDid].demoAvatarSvg, demoAvatarSvg);
  assert.equal(demoImport.accounts[unsafeAvatarDid].avatar, undefined);
  const noteWithDemoAvatar = await store.handleRequest({ type: "threadline-accounts-save-note", did: demoAvatarDid, note: "bleibt erhalten" });
  assert.equal(noteWithDemoAvatar.accounts[demoAvatarDid].demoAvatarSvg, demoAvatarSvg);
  const bubbleWithDemoAvatar = await store.handleRequest({
    type: "threadline-accounts-save-bubble",
    bubble: { id: "colleagues", name: "Demo", memberDids: [demoAvatarDid] },
    profiles: [{ did: demoAvatarDid, handle: "nora.example", displayName: "Nora" }],
  });
  assert.equal(bubbleWithDemoAvatar.accounts[demoAvatarDid].demoAvatarSvg, demoAvatarSvg);

  const removed = await store.handleRequest({ type: "threadline-accounts-remove-bubble", id: "friends" });
  assert.deepEqual(Array.from(removed.bubbles.map((bubble) => bubble.id)), ["colleagues"]);
  assert.equal(removed.accounts[accountOne].note, "Private Notiz");
  const removedLastBubble = await store.handleRequest({ type: "threadline-accounts-remove-bubble", id: "colleagues" });
  assert.equal(removedLastBubble.accounts[accountTwo].displayName, "Two");
  const cleanedLayout = await store.handleRequest({ type: "threadline-network-layout-get" });
  assert.deepEqual(Array.from(cleanedLayout.selectedBubbleIds), []);
  assert.equal(cleanedLayout.bubblePositions.colleagues, undefined);
  console.log("PASS: Bubble-Mitgliedschaften, Profilnotizen, Ansichtslayout und Import/Export-Speicherformat.");
}

checkBubbles().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
