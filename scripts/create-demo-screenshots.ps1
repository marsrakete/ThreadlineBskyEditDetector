[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$projectPath = Split-Path -Parent $PSScriptRoot
$extensionPath = Join-Path $projectPath "bsky-edit-detector-extension\bsky-edit-detector-extension"
$screenshotPath = Join-Path $projectPath "screenshots"
$demoId = [guid]::NewGuid().ToString("N")
$demoProfilePath = Join-Path ([System.IO.Path]::GetTempPath()) "threadline-demo-edge-$demoId"
$temporaryPaths = [System.Collections.Generic.List[string]]::new()

<#
Erzeugt einen abstrakten SVG-Avatar für ein fiktives Demo-Profil.
Erwartet Initialen und eine sichere Hex-Farbe.
Gibt eine URL-kodierte SVG-Datenadresse zurück.
#>
function New-DemoAvatarDataUri {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Initials,
    [Parameter(Mandatory = $true)]
    [string]$Color
  )

  $svg = "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 96 96'><rect width='96' height='96' rx='48' fill='$Color'/><circle cx='72' cy='22' r='19' fill='#ffffff' fill-opacity='.18'/><path d='M13 85c5-18 17-27 35-27s30 9 35 27' fill='#ffffff' fill-opacity='.24'/><text x='48' y='51' text-anchor='middle' dominant-baseline='central' font-family='Arial,sans-serif' font-size='29' font-weight='700' fill='#ffffff'>$Initials</text></svg>"
  return "data:image/svg+xml,$([uri]::EscapeDataString($svg))"
}

$demoAccounts = @(
  [pscustomobject]@{ id = "did:plc:demo00000000000000000001"; handle = "nora-morgen.example"; displayName = "Nora Morgen"; note = "Hat immer einen guten Buchtipp und einen freien Platz am Fenster."; initials = "NM"; color = "#4678c8" },
  [pscustomobject]@{ id = "did:plc:demo00000000000000000002"; handle = "mika-linde.example"; displayName = "Mika Linde"; note = "Sammelt Ideen für kleine Nachbarschaftsprojekte."; initials = "ML"; color = "#7b62c7" },
  [pscustomobject]@{ id = "did:plc:demo00000000000000000003"; handle = "ava-sturm.example"; displayName = "Ava Sturm"; note = "Macht Musik und kennt die ruhigen Parks."; initials = "AS"; color = "#d66e8a" },
  [pscustomobject]@{ id = "did:plc:demo00000000000000000004"; handle = "jona-fink.example"; displayName = "Jona Fink"; note = "Bringt Menschen aus verschiedenen Ecken zusammen."; initials = "JF"; color = "#d58b39" },
  [pscustomobject]@{ id = "did:plc:demo00000000000000000005"; handle = "lio-regen.example"; displayName = "Lio Regen"; note = "Ist am liebsten draußen, auch wenn es nieselt."; initials = "LR"; color = "#398b79" },
  [pscustomobject]@{ id = "did:plc:demo00000000000000000006"; handle = "tessa-klee.example"; displayName = "Tessa Klee"; note = "Teilt gern Fotos von allem, was gerade wächst."; initials = "TK"; color = "#b85c52" },
  [pscustomobject]@{ id = "did:plc:demo00000000000000000007"; handle = "sami-wolke.example"; displayName = "Sami Wolke"; note = "Hat Ableger für alle, die ein bisschen Grün brauchen."; initials = "SW"; color = "#508fbd" },
  [pscustomobject]@{ id = "did:plc:demo00000000000000000008"; handle = "edda-stern.example"; displayName = "Edda Stern"; note = "Entdeckt gern neue Cafés und kleine Bühnen."; initials = "ES"; color = "#a56aa8" }
)

$accounts = @{}
foreach ($profile in $demoAccounts) {
  $accounts[$profile.id] = [pscustomobject]@{
    did = $profile.id
    handle = $profile.handle
    displayName = $profile.displayName
    note = $profile.note
    avatar = New-DemoAvatarDataUri -Initials $profile.initials -Color $profile.color
    updatedAt = "2026-12-03T12:00:00.000Z"
  }
}

$relationships = @(
  [pscustomobject]@{ id = "$($demoAccounts[0].id)->$($demoAccounts[1].id)"; fromDid = $demoAccounts[0].id; toDid = $demoAccounts[1].id; label = "tauscht Buchtipps"; updatedAt = "2026-12-03T12:00:00.000Z" },
  [pscustomobject]@{ id = "$($demoAccounts[1].id)->$($demoAccounts[0].id)"; fromDid = $demoAccounts[1].id; toDid = $demoAccounts[0].id; label = "kennt vom Lesekreis"; updatedAt = "2026-12-03T12:00:00.000Z" },
  [pscustomobject]@{ id = "$($demoAccounts[2].id)->$($demoAccounts[1].id)"; fromDid = $demoAccounts[2].id; toDid = $demoAccounts[1].id; label = "macht Musik mit"; updatedAt = "2026-12-03T12:00:00.000Z" },
  [pscustomobject]@{ id = "$($demoAccounts[3].id)->$($demoAccounts[0].id)"; fromDid = $demoAccounts[3].id; toDid = $demoAccounts[0].id; label = "aus dem Buchclub"; updatedAt = "2026-12-03T12:00:00.000Z" },
  [pscustomobject]@{ id = "$($demoAccounts[4].id)->$($demoAccounts[5].id)"; fromDid = $demoAccounts[4].id; toDid = $demoAccounts[5].id; label = "geht gern wandern"; updatedAt = "2026-12-03T12:00:00.000Z" },
  [pscustomobject]@{ id = "$($demoAccounts[5].id)->$($demoAccounts[1].id)"; fromDid = $demoAccounts[5].id; toDid = $demoAccounts[1].id; label = "fotografiert zusammen"; updatedAt = "2026-12-03T12:00:00.000Z" },
  [pscustomobject]@{ id = "$($demoAccounts[6].id)->$($demoAccounts[0].id)"; fromDid = $demoAccounts[6].id; toDid = $demoAccounts[0].id; label = "tauscht Pflanzentipps"; updatedAt = "2026-12-03T12:00:00.000Z" },
  [pscustomobject]@{ id = "$($demoAccounts[7].id)->$($demoAccounts[4].id)"; fromDid = $demoAccounts[7].id; toDid = $demoAccounts[4].id; label = "vom Kulturabend"; updatedAt = "2026-12-03T12:00:00.000Z" }
)

$bubbles = @(
  [pscustomobject]@{ id = "wort-wolke"; name = "Wort & Wolke"; memberDids = @($demoAccounts[0].id, $demoAccounts[1].id, $demoAccounts[2].id, $demoAccounts[3].id) },
  [pscustomobject]@{ id = "wald-wandel"; name = "Wald & Wandel"; memberDids = @($demoAccounts[0].id, $demoAccounts[1].id, $demoAccounts[4].id, $demoAccounts[5].id) }
)

$demoData = [pscustomobject]@{
  accounts = $accounts
  relationships = $relationships
  bubbles = $bubbles
  layout = [pscustomobject]@{
    positions = @{}
    viewPositions = @{}
    bubblePositions = @{}
    selectedBubbleIds = @("wort-wolke", "wald-wandel")
    showExternalAccounts = $true
    showEdgeLabels = $true
    showEdgeArrows = $true
    zoom = 1
    centerDid = $demoAccounts[0].id
    scrollLeft = 0
    scrollTop = 0
    hasSavedView = $false
  }
}

<#
Erstellt Demo-Client-Code für die unveränderten Erweiterungsseiten.
Erwartet keine Parameter.
Gibt JavaScript als Zeichenkette zurück.
#>
function New-DemoClientScript {
  $dataScript = @'
"use strict";
window.threadlineDemoData = __THREADLINE_DEMO_DATA__;
'@
  $clientScript = @'
"use strict";
const demoData = window.threadlineDemoData;

/** Gibt eine kopierte Demo-Datenbank zurück, damit Seitencode die Fixture nicht verändert. @returns {Promise<object>} Fiktive Accounts, Beziehungen und Bubbles. */
async function getDemoData() {
  return JSON.parse(JSON.stringify(demoData));
}

/** Gibt ein synthetisches Profil aus der lokalen Demo-Fixture zurück. @param {string} actor DID oder Handle. @returns {Promise<object>} Fiktives öffentliches Profil. */
async function getDemoProfile(actor) {
  for (const profile of Object.values(demoData.accounts)) {
    if (profile.did === actor || profile.handle === actor) return profile;
  }
  throw new Error("Unbekanntes Demo-Profil.");
}

const ThreadlineAccountClient = {
  getAll: getDemoData,
  async getNetworkLayout() { return JSON.parse(JSON.stringify(demoData.layout)); },
  async getPublicProfile(actor) { return getDemoProfile(actor); },
  async saveNetworkLayout(layout) { return layout; },
};

/** Kennzeichnet den Screenshot mit einem sichtbaren Hinweis auf die fiktiven Daten. @returns {void} */
function addDemoBadge() {
  const header = document.querySelector("main > header > div");
  if (!header) return;
  const badge = document.createElement("span");
  badge.className = "threadline-demo-badge";
  badge.textContent = "DEMO · Fiktive Accounts";
  header.appendChild(badge);
  const style = document.createElement("style");
  style.textContent = ".threadline-demo-badge{display:inline-flex;align-items:center;width:max-content;margin-top:10px;padding:5px 10px;border:1px solid #e4c66a;border-radius:999px;background:#fff8dc;color:#67520b;font:600 12px/1.2 system-ui,sans-serif}";
  document.head.appendChild(style);
  const cards = document.querySelectorAll(".threadline-bubble-card");
  for (const card of cards) card.open = true;
}

document.addEventListener("DOMContentLoaded", addDemoBadge);
'@
  return [pscustomobject]@{ Data = $dataScript; Client = $clientScript }
}

<#
Erstellt eine temporäre Kopie einer Erweiterungsseite mit dem lokalen Demo-Client.
Erwartet HTML-Quellpfad, temporären Zielpfad und Pfade der Demo-Skripte.
Gibt den Pfad der vorbereiteten Seite zurück.
#>
function New-DemoPreviewPage {
  param(
    [Parameter(Mandatory = $true)]
    [string]$SourcePath,
    [Parameter(Mandatory = $true)]
    [string]$DestinationPath,
    [Parameter(Mandatory = $true)]
    [string]$DataScriptPath,
    [Parameter(Mandatory = $true)]
    [string]$ClientScriptPath
  )

  $html = Get-Content -Raw -Encoding UTF8 -LiteralPath $SourcePath
  $replacement = "<script src='$(Split-Path -Leaf $DataScriptPath)'></script>" + [Environment]::NewLine + "  <script src='$(Split-Path -Leaf $ClientScriptPath)'></script>"
  $html = $html.Replace('<script src="account-client.js"></script>', $replacement)
  Set-Content -LiteralPath $DestinationPath -Value $html -Encoding UTF8
  return $DestinationPath
}

<#
Öffnet eine lokale Demo-Seite in Edge Headless und speichert einen Screenshot.
Erwartet Browserpfad, Dateipfad der lokalen Seite, Screenshotpfad und isoliertes Profil.
Gibt den erzeugten Screenshotpfad zurück oder bricht bei einem fehlenden Screenshot ab.
#>
function Invoke-DemoScreenshot {
  param(
    [Parameter(Mandatory = $true)]
    [string]$BrowserPath,
    [Parameter(Mandatory = $true)]
    [string]$PagePath,
    [Parameter(Mandatory = $true)]
    [string]$ScreenshotFilePath,
    [Parameter(Mandatory = $true)]
    [string]$ProfilePath
  )

  $pageUrl = ([System.Uri]$PagePath).AbsoluteUri
  $arguments = @(
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--user-data-dir=$ProfilePath",
    "--window-size=1600,1100",
    "--virtual-time-budget=2500",
    "--screenshot=$ScreenshotFilePath",
    $pageUrl
  )
  $process = Start-Process -FilePath $BrowserPath -ArgumentList $arguments -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0) {
    throw "Edge-Screenshot fehlgeschlagen: $PagePath (Exit $($process.ExitCode))."
  }
  if (!(Test-Path -LiteralPath $ScreenshotFilePath)) {
    throw "Screenshot wurde nicht erstellt: $ScreenshotFilePath"
  }
  return $ScreenshotFilePath
}

$browserPath = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (!(Test-Path -LiteralPath $browserPath)) {
  throw "Microsoft Edge wurde nicht gefunden: $browserPath"
}

New-Item -ItemType Directory -Force -Path $screenshotPath | Out-Null
$demoScripts = New-DemoClientScript
$demoDataJson = $demoData | ConvertTo-Json -Depth 12 -Compress
$dataScriptPath = Join-Path $extensionPath "demo-data-$demoId.js"
$clientScriptPath = Join-Path $extensionPath "demo-client-$demoId.js"
$networkPagePath = Join-Path $extensionPath "demo-network-$demoId.html"
$bubblesPagePath = Join-Path $extensionPath "demo-bubbles-$demoId.html"
$networkScreenshot = Join-Path $screenshotPath "soziogramm-demo.png"
$bubblesScreenshot = Join-Path $screenshotPath "bubbles-verwalten-demo.png"
$temporaryPaths.AddRange([string[]]@($dataScriptPath, $clientScriptPath, $networkPagePath, $bubblesPagePath))

try {
  $dataScript = $demoScripts.Data.Replace("__THREADLINE_DEMO_DATA__", $demoDataJson)
  Set-Content -LiteralPath $dataScriptPath -Value $dataScript -Encoding UTF8
  Set-Content -LiteralPath $clientScriptPath -Value $demoScripts.Client -Encoding UTF8
  New-DemoPreviewPage -SourcePath (Join-Path $extensionPath "network.html") -DestinationPath $networkPagePath -DataScriptPath $dataScriptPath -ClientScriptPath $clientScriptPath | Out-Null
  New-DemoPreviewPage -SourcePath (Join-Path $extensionPath "bubbles.html") -DestinationPath $bubblesPagePath -DataScriptPath $dataScriptPath -ClientScriptPath $clientScriptPath | Out-Null
  Invoke-DemoScreenshot -BrowserPath $browserPath -PagePath $networkPagePath -ScreenshotFilePath $networkScreenshot -ProfilePath $demoProfilePath | Out-Null
  Invoke-DemoScreenshot -BrowserPath $browserPath -PagePath $bubblesPagePath -ScreenshotFilePath $bubblesScreenshot -ProfilePath $demoProfilePath | Out-Null
  Get-Item -LiteralPath $networkScreenshot, $bubblesScreenshot | Select-Object Name, Length
} finally {
  foreach ($temporaryPath in $temporaryPaths) {
    if (Test-Path -LiteralPath $temporaryPath) {
      Remove-Item -LiteralPath $temporaryPath -Force
    }
  }
  $temporaryRoot = [System.IO.Path]::GetFullPath([System.IO.Path]::GetTempPath()).TrimEnd([System.IO.Path]::DirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
  $resolvedProfilePath = [System.IO.Path]::GetFullPath($demoProfilePath)
  if ($resolvedProfilePath.StartsWith($temporaryRoot, [System.StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $resolvedProfilePath)) {
    Remove-Item -LiteralPath $resolvedProfilePath -Recurse -Force
  }
}
