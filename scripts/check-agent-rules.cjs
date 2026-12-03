"use strict";

const fs = require("fs");
const path = require("path");

const sourceDirectory = path.join(__dirname, "..", "bsky-edit-detector-extension", "bsky-edit-detector-extension");
const sourceFiles = ["background.js", "connection.js", "content.js", "permission.js", "server-status.js", "settings.js", "account-store.js", "account-client.js", "account-ui.js", "accounts.js", "bubbles.js", "network.js"];

/** Liest eine JavaScript-Quelldatei der Erweiterung. @param {string} fileName Dateiname im Erweiterungsordner. @returns {string} Vollständiger Quelltext. */
function readSource(fileName) {
  return fs.readFileSync(path.join(sourceDirectory, fileName), "utf8");
}

/** Prüft, ob jede benannte Funktion unmittelbar eine JSDoc-Beschreibung besitzt. @param {string} fileName Dateiname zur Fehlermeldung. @param {string} source Quelltext der Datei. @returns {void} Wirft bei einer fehlenden Beschreibung. */
function checkFunctionDocumentation(fileName, source) {
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    if (!/^\s*(?:async\s+)?function\s+\w+\s*\(/.test(lines[index])) continue;
    let previous = index - 1;
    while (previous >= 0 && lines[previous].trim() === "") previous--;
    if (previous < 0 || !lines[previous].includes("*/")) {
      throw new Error(`${fileName}:${index + 1} enthält eine undokumentierte Funktion.`);
    }
  }
}

/** Prüft auf klassische bedingte Ausdrücke mit Frage- und Doppelpunktzeichen. @param {string} fileName Dateiname zur Fehlermeldung. @param {string} source Quelltext der Datei. @returns {void} Wirft bei einem Ternary-Ausdruck. */
function checkTernaryExpressions(fileName, source) {
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (/\s\?\s*[^?:]+\s*:/.test(line)) {
      throw new Error(`${fileName}:${index + 1} enthält einen ternären Ausdruck.`);
    }
  }
}

/** Prüft, dass UI-Struktur nicht per innerHTML-Zeichenkette erzeugt wird. @param {string} fileName Dateiname zur Fehlermeldung. @param {string} source Quelltext der Datei. @returns {void} Wirft bei innerHTML-Verwendung. */
function checkTemplateRendering(fileName, source) {
  if (source.includes(".innerHTML")) {
    throw new Error(`${fileName} erzeugt DOM-Struktur per innerHTML statt per Template.`);
  }
}

/** Führt alle AGENTS.md-konformen Quelltextprüfungen aus. Keine Parameter. @returns {void} Schreibt bei Erfolg eine Bestätigung. */
function runChecks() {
  for (const fileName of sourceFiles) {
    const source = readSource(fileName);
    checkFunctionDocumentation(fileName, source);
    checkTernaryExpressions(fileName, source);
    checkTemplateRendering(fileName, source);
  }
  console.log("PASS: AGENTS.md-Regeln für Funktionen, Ternarys und Templates geprüft.");
}

runChecks();
