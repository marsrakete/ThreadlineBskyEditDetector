[CmdletBinding()]
param()

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

<#
Liest die Manifest-Version der Erweiterung.
Erwartet den absoluten Pfad zu einer manifest.json.
Gibt die nicht leere Versionsnummer als Zeichenkette zurück.
#>
function Get-ExtensionVersion {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ManifestPath
  )

  $manifest = Get-Content -Raw -Encoding UTF8 -LiteralPath $ManifestPath | ConvertFrom-Json
  if ([string]::IsNullOrWhiteSpace($manifest.version)) {
    throw "Die manifest.json enthält keine Version."
  }
  return [string]$manifest.version
}

<#
Führt die projektweiten Prüfungen für die Erweiterung aus.
Erwartet den absoluten Projektpfad.
Gibt keinen Wert zurück und bricht beim ersten fehlgeschlagenen Prüfschritt ab.
#>
function Invoke-ExtensionChecks {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ProjectPath
  )

  $extensionPath = Join-Path $ProjectPath "bsky-edit-detector-extension\bsky-edit-detector-extension"
  $scriptPaths = @(
    (Join-Path $extensionPath "background.js"),
    (Join-Path $extensionPath "server-status.js"),
    (Join-Path $extensionPath "connection.js"),
    (Join-Path $extensionPath "content.js"),
    (Join-Path $extensionPath "permission.js"),
    (Join-Path $extensionPath "settings.js"),
    (Join-Path $extensionPath "account-store.js"),
    (Join-Path $extensionPath "account-client.js"),
    (Join-Path $extensionPath "account-ui.js"),
    (Join-Path $extensionPath "accounts.js"),
    (Join-Path $extensionPath "bubbles.js"),
    (Join-Path $extensionPath "network.js")
  )
  foreach ($scriptPath in $scriptPaths) {
    & node --check $scriptPath
    if ($LASTEXITCODE -ne 0) {
      throw "Syntaxprüfung fehlgeschlagen: $scriptPath"
    }
  }
  foreach ($checkPath in @("scripts\check-server-status.cjs", "scripts\check-pds-health.cjs", "scripts\check-content-runtime.cjs", "scripts\check-reply-cid.cjs", "scripts\check-bubbles.cjs", "scripts\check-agent-rules.cjs")) {
    & node (Join-Path $ProjectPath $checkPath)
    if ($LASTEXITCODE -ne 0) {
      throw "Prüfung fehlgeschlagen: $checkPath"
    }
  }
}

<#
Wandelt eine Erweiterungsversion in ein vergleichbares Versionsobjekt um.
Erwartet eine Versionsnummer mit zwei bis vier Zahlen, etwa 0.5.1.
Gibt ein System.Version-Objekt zurück oder bricht bei ungültiger Eingabe ab.
#>
function ConvertTo-ArchiveVersion {
  param(
    [Parameter(Mandatory = $true)]
    [string]$Version
  )

  if ($Version -notmatch "^\d+(\.\d+){1,3}$") {
    throw "Ungültige Erweiterungsversion: $Version"
  }
  return [version]$Version
}

<#
Erstellt das Versions-ZIP im Download-Ordner und aktualisiert das feste GitHub-Download-ZIP.
Erwartet Quellordner, Download-Ordner, stabilen Archivpfad und Versionsnummer. Nach einem erfolgreichen Build entfernt sie ältere ZIP-Versionen.
Gibt den absoluten Pfad des Versions-ZIPs zurück.
#>
function New-ExtensionArchive {
  param(
    [Parameter(Mandatory = $true)]
    [string]$ExtensionPath,
    [Parameter(Mandatory = $true)]
    [string]$DownloadPath,
    [Parameter(Mandatory = $true)]
    [string]$StableArchivePath,
    [Parameter(Mandatory = $true)]
    [string]$Version
  )

  New-Item -ItemType Directory -Force -Path $DownloadPath | Out-Null
  $archiveVersion = ConvertTo-ArchiveVersion -Version $Version
  $archivePath = Join-Path $DownloadPath "threadline-social-tools-v$Version.zip"
  $temporaryArchivePath = Join-Path ([System.IO.Path]::GetTempPath()) "threadline-social-tools-$([guid]::NewGuid()).zip"

  try {
    Compress-Archive -Path (Join-Path $ExtensionPath "*") -DestinationPath $temporaryArchivePath -CompressionLevel Optimal
    if (Test-Path -LiteralPath $archivePath) {
      Remove-Item -LiteralPath $archivePath -Force
    }
    Move-Item -LiteralPath $temporaryArchivePath -Destination $archivePath
    Copy-Item -LiteralPath $archivePath -Destination $StableArchivePath -Force
  } finally {
    if (Test-Path -LiteralPath $temporaryArchivePath) {
      Remove-Item -LiteralPath $temporaryArchivePath -Force
    }
  }

  foreach ($candidate in Get-ChildItem -LiteralPath $DownloadPath -File -Filter "threadline-social-tools-v*.zip") {
    if ($candidate.Name -notmatch "^threadline-social-tools-v(?<version>\d+(\.\d+){1,3})\.zip$") {
      continue
    }
    $candidateVersion = ConvertTo-ArchiveVersion -Version $Matches.version
    if ($candidateVersion -lt $archiveVersion) {
      Remove-Item -LiteralPath $candidate.FullName -Force
    }
  }
  return $archivePath
}

$projectPath = Split-Path -Parent $PSScriptRoot
$extensionPath = Join-Path $projectPath "bsky-edit-detector-extension\bsky-edit-detector-extension"
$manifestPath = Join-Path $extensionPath "manifest.json"
$downloadPath = Join-Path $projectPath "downloads"
$stableArchivePath = Join-Path $projectPath "threadline-social-tools.zip"

if (!(Test-Path -LiteralPath $manifestPath)) {
  throw "Erweiterungsmanifest nicht gefunden: $manifestPath"
}

Invoke-ExtensionChecks -ProjectPath $projectPath
$version = Get-ExtensionVersion -ManifestPath $manifestPath
$archivePath = New-ExtensionArchive -ExtensionPath $extensionPath -DownloadPath $downloadPath -StableArchivePath $stableArchivePath -Version $version
Write-Output "ZIP erstellt: $archivePath"
Write-Output "GitHub-Download aktualisiert: $stableArchivePath"
