"use strict";
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const contentPath = path.join(__dirname, "../bsky-edit-detector-extension/bsky-edit-detector-extension/content.js");
const content = fs.readFileSync(contentPath, "utf8");
const did = "did:plc:ye5jmhlzzrkagjupeczg6tfg";
const rkey = "3mzxyic7bd22m";
const uri = `at://${did}/app.bsky.feed.post/${rkey}`;
const sourceUrl = `https://bsky.app/profile/vonneudeck.com/post/${rkey}`;

async function inspectPost(readResponse) {
  const context = vm.createContext({
    URL, URLSearchParams, AbortSignal, console,
    BskyEditDetectorConnection: { reportRequest() {} },
    fetch: async (url) => ({ ok: true, status: 200, json: async () => readResponse(new URL(url)) }),
    did, rkey, sourceUrl,
  });
  const startup = content.indexOf("  const observer = new MutationObserver");
  assert.ok(startup >= 0);
  return vm.runInContext(`${content.slice(0, startup)}
    /** Führt CID-Erkennung und Diagrammaufbau mit einem API-Fixture aus. Keine Parameter. @returns {Promise<object>} Ergebnisdaten für die Assertions. */
    async function inspectFixture() {
      const parsed = { actor: "vonneudeck.com", rkey, sourceUrl };
      const info = await getPostEditInfo(parsed);
      const thread = await getPostThread(info.uri);
      const record = await xrpc("com.atproto.repo.getRecord", { repo: did, collection: "app.bsky.feed.post", rkey });
      return { info, diagram: threadDiagramSource(thread, record, info.uri) };
    }
    return inspectFixture();
  })();`, context);
}

function fixture(parent, threadCid = "current") {
  return (url) => {
    if (url.hostname === "plc.directory") return {};
    if (url.pathname.endsWith("/com.atproto.identity.resolveHandle")) return { did };
    if (url.pathname.endsWith("/com.atproto.repo.getRecord")) {
      return { uri, cid: "current", value: { $type: "app.bsky.feed.post", text: "Aktuelle Fassung" } };
    }
    assert.equal(url.pathname, "/xrpc/app.bsky.feed.getPostThread");
    assert.equal(url.searchParams.get("uri"), uri);
    return {
      thread: {
        post: { uri, cid: threadCid, indexedAt: "2026-11-10T18:00:00Z", record: { text: "Text des Posts\nZweite Zeile" } },
        replies: [
          { post: { indexedAt: "2026-11-10T19:00:00Z", record: { text: "Spätere Antwort", reply: { parent } } } },
          { post: {
            author: { handle: "langer-account.beispiel.bsky.social" },
            indexedAt: "2026-11-10T17:00:00Z",
            record: { text: "Antwort mit <Test> & Text", reply: { parent } },
          } },
        ],
      },
    };
  };
}

async function check() {
  const changed = await inspectPost(fixture({ uri, cid: "previous" }));
  assert.equal(changed.info.isEdited, true);
  assert.match(changed.diagram, /version1\["Referenzierte Fassung<br\/>CID previous<br\/>Zeitpunkt unbekannt"\]/);
  assert.match(changed.diagram, /version1 -\.->\|referenziert von\| reply2/);
  assert.match(changed.diagram, /current --> reply2/);
  assert.match(changed.diagram, /current --> reply1/);
  assert.match(changed.diagram, /Aktuelle Fassung<br\/>CID current/);
  assert.match(changed.diagram, /Antwort<br\/>@langer-account\.beispiel\.bsky\.social/);
  assert.match(changed.diagram, /Antwort mit  Test  & Text/);
  assert.match(content, /function getThreadDataDialogTemplate\(\)/);
  assert.match(content, /function getThreadDataRowTemplate\(\)/);
  assert.doesNotMatch(content, /\.innerHTML/);
  const unchanged = await inspectPost(fixture({ uri, cid: "current" }));
  assert.equal(unchanged.info.isEdited, false);
  assert.doesNotMatch(unchanged.diagram, /Referenzierte Fassung/);
  assert.match(unchanged.diagram, /Bezug auf CID current/);
  const differentUri = await inspectPost(fixture({ uri: uri + "other", cid: "previous" }));
  assert.equal(differentUri.info.isEdited, false);
  assert.doesNotMatch(differentUri.diagram, /Bezug auf CID/);
  const outdatedThread = await inspectPost(fixture({ uri, cid: "previous" }, "outdated-thread"));
  assert.equal(outdatedThread.info.isEdited, false);
  if (process.argv.includes("--live")) {
    const { info, diagram } = await inspectPost((url) => JSON.parse(
      execFileSync("curl.exe", ["-fsS", "--max-time", "10", url.href], { encoding: "utf8" })
    ));
    assert.equal(info.isEdited, true);
    assert.equal((diagram.match(/Bezug auf CID bafyreiaxp6vbmgwai/g) || []).length, 2);
    assert.match(diagram, /current --> reply1[\s\S]*current --> reply2/);
    assert.match(diagram, /Ist er dann zuhause geblieben/);
    assert.match(diagram, /Erich Mühsam war das, nicht Brecht/);
    console.log(`PASS: Live-Post ${sourceUrl} erhält das Badge „bearbeitet“ und zeigt zwei abweichende CID-Referenzen.`);
  }
  console.log("PASS: CID-Vergleich prüft die Post-URI und die aktuelle Record-Fassung.");
}

check().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
