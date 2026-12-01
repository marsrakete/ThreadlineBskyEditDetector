# Threadline Bluesky Edit & PDS Status

Diese Browser-Erweiterung zeigt bearbeitete Bluesky-Posts von mu.social an und macht die aktuelle Bluesky-Verbindung einschließlich des verwendeten PDS sichtbar.

Projekt: <https://github.com/marsrakete/ThreadlineBskyEditDetector>

Datenschutzerklärung: [PRIVACY.md](PRIVACY.md)

## Installation in Chrome und Edge

1. Die ZIP-Datei herunterladen und entpacken.
2. `chrome://extensions` beziehungsweise `edge://extensions` öffnen.
3. Den Entwicklermodus aktivieren.
4. „Entpackte Erweiterung laden“ wählen.
5. Den entpackten Ordner `bsky-edit-detector-extension` auswählen.

Nach einem Update der Erweiterung muss sie auf der Erweiterungsseite neu geladen und der offene Bluesky-Tab aktualisiert werden.

## Was die Erweiterung macht

- Sie erkennt Bearbeitungen anhand von `originalText` und `updatedAt` oder wenn eine sichtbare direkte Antwort dieselbe Post-URI mit einer anderen CID referenziert. Sind die Bearbeitungsfelder vorhanden, lassen sich die ursprüngliche und die aktuelle Textfassung vergleichen.
- „Thread-Daten“ zeigt pro Post die aktuelle Record-CID und die Parent- und Root-Referenzen der öffentlich sichtbaren direkten Antworten. Ein Mermaid-Diagramm ordnet die Antworten den referenzierten Fassungen zu. Der Button ist standardmäßig sichtbar und lässt sich in den Erweiterungseinstellungen ausblenden.
- Unten rechts befindet sich die auf- und zuklappbare Anzeige „Threadline · Verbindung“. Sie zeigt den Netzwerkstatus des Browsers, das gewählte Konto, Handle und DID sowie den gespeicherten PDS und Anmeldedienst.
- Die Anzeige informiert über den letzten Abruf der öffentlichen Bluesky-API und über den allgemeinen Status von [status.bsky.app](https://status.bsky.app/).
- Sie prüft den gespeicherten PDS direkt über den festen Endpunkt `/xrpc/_health`. Angezeigt werden Erreichbarkeit, Antwortzeit, Serverversion und gegebenenfalls ein HTTP-, Netzwerk- oder Timeout-Fehler.
- Bei einem Post erkennt sie, ob dessen Autor den WSocial-PDS `pds.wsocial.network` nutzt. Ein WSocial-Handle wird ergänzend ausgewiesen.
- Hat ein WSocial-Konto für einen eigenen Originalpost Antworten eingeschränkt, erscheint ein auffälliger Hinweis mit dem erlaubten Antwortkreis oder „Antworten gesperrt“.
- Für das lokal eingeloggte Bluesky-Konto zeigt die Erweiterung, ob eine Antwort laut öffentlicher Threadgate-Regel möglich ist. Sie berücksichtigt Erwähnungen, Folgebeziehungen, öffentliche Antwortlisten und bekannte Blockierungen.
- Eine sichtbare, geöffnete Anzeige ruft Status- und PDS-Informationen höchstens einmal pro Minute erneut ab.
- Unter „Mehr Spaß“ lassen sich Mutual-Animationen einschalten, ein Thema wählen und die Symbolanzahl festlegen. Die Animationen erscheinen bei gegenseitigem Folgen.
- Neben Profil-Avataren gibt es Aktionen zum Anzeigen und Bearbeiten persönlicher Account-Notizen sowie zum Verknüpfen zweier Accounts mit einem frei formulierten Beziehungstext.
- Das Account-Verzeichnis zeigt gespeicherte Accounts zunächst kompakt mit Avatar und Hinweisen auf Notizen und Beziehungen. Beim Öffnen lassen sich Notizen und ein- oder ausgehende Beziehungen bearbeiten, neue Accounts suchen und verknüpfen sowie Einträge löschen. JSON-Export und -Import führen Einträge anhand der DID beziehungsweise Beziehungs-ID zusammen.
- Über „Netzwerk anzeigen“ im Erweiterungsmenü öffnet sich ein Soziogramm mit Avataren und beschrifteten Verbindungen. „Account zentrieren“ setzt den gewählten Account in die Mitte und ordnet die anderen Accounts darum an; seine direkten Beziehungen werden hervorgehoben. Accounts lassen sich verschieben, der Arbeitsbereich wächst beim Verschieben mit, und die Fläche kann geschwenkt und gezoomt werden. Anordnung und Ansicht werden lokal gespeichert.
- Account-Notizen und Beziehungen werden lokal in der Erweiterung gespeichert. Sie werden nicht automatisch synchronisiert; der JSON-Export kann zum Sichern oder Übertragen verwendet werden.

Die Erweiterung unterstützt Postseiten im Format `/profile/<Handle>/post/<Post-ID>` auf folgenden Weboberflächen:

- `bsky.app`
- `mu.social` und deren Subdomains
- `cope.works`
- `blacksky.app` und deren Subdomains
- `portal.eurosky.tech`
- `eurosky.social` und deren Subdomains

Die Postdaten werden über `public.api.bsky.app` abgerufen. Ein Post kann deshalb nur erkannt werden, wenn diese öffentliche API ihn bereitstellt.

Die WSocial-PDS wird aus dem öffentlichen DID-Dokument im PLC-Verzeichnis ermittelt. Antwortbeschränkungen werden nur für Originalposts erkannt, da ein Threadgate immer zum ersten Post eines Threads gehört.

## Grenzen der Statusanzeige

Eine erfolgreiche PDS-Prüfung bestätigt nur, dass der Health-Endpunkt erreichbar ist. Sie bestätigt weder eine gültige Anmeldung noch die vollständige Verfügbarkeit aller PDS-Funktionen.

`status.bsky.app` liefert einen allgemeinen Dienstestatus. Ein eigener PDS wird dort nur angezeigt, wenn er eindeutig einem Eintrag zugeordnet werden kann. Fehlt ein solcher Eintrag, steht dort „PDS nicht einzeln gelistet“; der allgemeine Status ist dann kein Nachweis für die Erreichbarkeit des eigenen PDS.

Die Konto- und PDS-Anzeige liest die vorhandenen lokalen Bluesky-Sitzungsdaten (`BSKY_STORAGE`). Dieses interne Speicherformat kann sich ändern. Die gefundenen Werte zeigen eine gespeicherte Sitzung, keine bestätigte aktive Anmeldung.

`eurosky.app` ist nicht enthalten, weil keine bestätigte Zuordnung zur Eurosky-Weboberfläche oder zu einem Eurosky-PDS vorliegt.

## Datenschutz und PDS-Berechtigungen

Die Erweiterung zeigt, überträgt und speichert keine Zugangstokens. Sie schreibt keine Bluesky-Sitzungsdaten. Abfragen an die öffentliche API, `status.bsky.app` und den Health-Endpunkt eines PDS enthalten keine Cookies, Tokens oder Kontodaten. Statusantworten werden nur vorübergehend im Arbeitsspeicher gehalten.

PDS unter `*.host.bsky.network`, `*.mu.social`, `*.blacksky.app` und `*.eurosky.social` können direkt geprüft werden. Für einen anderen öffentlichen HTTPS-PDS öffnet „PDS-Prüfung freigeben“ eine Browserseite, auf der genau dieser Server freigegeben werden kann. Diese Freigabe kann jederzeit in den Erweiterungseinstellungen entfernt werden.

## Build und Download

```powershell
powershell -ExecutionPolicy Bypass -File scripts/build-extension.ps1
```

Das Build-Skript prüft die Erweiterungs-Skripte und erzeugt anschließend ein installierbares ZIP unter `downloads/threadline-bsky-edit-detector-v<Version>.zip`. Die Version stammt aus der `manifest.json`.

Die ZIP-Dateien werden nicht in Git aufgenommen. Nach einem erfolgreichen Build ersetzt das Skript ein ZIP derselben Versionsnummer, löscht ältere Erweiterungs-ZIPs und behält neuere Versionen.
