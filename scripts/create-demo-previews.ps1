Add-Type -AssemblyName System.Drawing

$outputDirectory = Join-Path (Split-Path -Parent $PSScriptRoot) "screenshots"
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null

<# Zeichnet ein abgerundetes Rechteck. Erwartet Zeichenfläche, Pinsel, Rechteck und Radius. Gibt nichts zurück. #>
function Draw-RoundedBox {
  param([System.Drawing.Graphics]$Graphics, [System.Drawing.Brush]$Brush, [System.Drawing.Pen]$Pen, [System.Drawing.RectangleF]$Bounds, [single]$Radius)
  $path = [System.Drawing.Drawing2D.GraphicsPath]::new()
  $diameter = $Radius * 2
  $path.AddArc($Bounds.X, $Bounds.Y, $diameter, $diameter, 180, 90)
  $path.AddArc($Bounds.Right - $diameter, $Bounds.Y, $diameter, $diameter, 270, 90)
  $path.AddArc($Bounds.Right - $diameter, $Bounds.Bottom - $diameter, $diameter, $diameter, 0, 90)
  $path.AddArc($Bounds.X, $Bounds.Bottom - $diameter, $diameter, $diameter, 90, 90)
  $path.CloseFigure()
  $Graphics.FillPath($Brush, $path)
  if ($Pen) { $Graphics.DrawPath($Pen, $path) }
  $path.Dispose()
}

<# Zeichnet ein fiktives Profil als Karte. Erwartet Zeichenfläche, Kartenposition und Profildaten. Gibt nichts zurück. #>
function Draw-AccountCard {
  param([System.Drawing.Graphics]$Graphics, [single]$X, [single]$Y, [string]$Name, [string]$Handle, [string]$Initials, [string]$Color, [bool]$Selected = $false)
  $border = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(190, 202, 216), 1.4)
  $fill = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
  if ($Selected) { $border.Dispose(); $border = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(35, 115, 210), 2.5) }
  Draw-RoundedBox $Graphics $fill $border ([System.Drawing.RectangleF]::new($X, $Y, 220, 76)) 14
  $avatarBrush = [System.Drawing.SolidBrush]::new([System.Drawing.ColorTranslator]::FromHtml($Color))
  $Graphics.FillEllipse($avatarBrush, $X + 13, $Y + 13, 50, 50)
  $avatarFont = [System.Drawing.Font]::new("Segoe UI", 15, [System.Drawing.FontStyle]::Bold)
  $whiteBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)
  $Graphics.DrawString($Initials, $avatarFont, $whiteBrush, $X + 18, $Y + 25)
  $nameFont = [System.Drawing.Font]::new("Segoe UI", 11, [System.Drawing.FontStyle]::Bold)
  $handleFont = [System.Drawing.Font]::new("Segoe UI", 9, [System.Drawing.FontStyle]::Regular)
  $textBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(25, 38, 58))
  $mutedBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(82, 99, 121))
  $Graphics.DrawString($Name, $nameFont, $textBrush, $X + 75, $Y + 17)
  $Graphics.DrawString("@$Handle", $handleFont, $mutedBrush, $X + 75, $Y + 41)
  foreach ($resource in @($border, $fill, $avatarBrush, $avatarFont, $whiteBrush, $nameFont, $handleFont, $textBrush, $mutedBrush)) { $resource.Dispose() }
}

<# Zeichnet eine beschriftete Demo-Ansicht im gemeinsamen Stil. Erwartet Dateiname und Ansichtsart. Gibt den erzeugten PNG-Pfad zurück. #>
function New-DemoPreview {
  param([string]$FileName, [ValidateSet("network", "bubbles")][string]$View)
  $bitmap = [System.Drawing.Bitmap]::new(1600, 1000)
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  $graphics.Clear([System.Drawing.Color]::FromArgb(248, 250, 253))
  $navy = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(24, 43, 69))
  $muted = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(91, 108, 130))
  $blue = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(43, 124, 220), 2)
  $purple = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(177, 105, 224), 2)
  $headerFont = [System.Drawing.Font]::new("Segoe UI", 24, [System.Drawing.FontStyle]::Bold)
  $normalFont = [System.Drawing.Font]::new("Segoe UI", 11, [System.Drawing.FontStyle]::Regular)
  $smallFont = [System.Drawing.Font]::new("Segoe UI", 10, [System.Drawing.FontStyle]::Regular)
  $graphics.DrawString("Threadline Social Tools", $headerFont, $navy, 42, 30)
  $graphics.DrawString("DEMO | vollstaendig fiktive Accounts und Beziehungen", $normalFont, $muted, 44, 75)
  Draw-RoundedBox $graphics ([System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)) ([System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(218, 225, 234), 1)) ([System.Drawing.RectangleF]::new(35, 120, 1530, 74)) 16
  if ($View -eq "network") {
    $graphics.DrawString("Bubbles | Netzwerk", [System.Drawing.Font]::new("Segoe UI", 16, [System.Drawing.FontStyle]::Bold), $navy, 60, 137)
    $graphics.DrawString("2 Bubbles  |  8 Accounts  |  8 Beziehungen", $normalFont, $muted, 60, 165)
    $bubbleBlue = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(28, 38, 80, 145))
    $bubblePurple = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(25, 157, 90, 200))
    $graphics.FillEllipse($bubbleBlue, 170, 270, 700, 600); $graphics.DrawEllipse($blue, 170, 270, 700, 600)
    $graphics.FillEllipse($bubblePurple, 650, 270, 700, 600); $graphics.DrawEllipse($purple, 650, 270, 700, 600)
    $graphics.DrawString("Wort & Wolke", [System.Drawing.Font]::new("Segoe UI", 12, [System.Drawing.FontStyle]::Bold), $navy, 395, 285)
    $graphics.DrawString("Wald & Wandel", [System.Drawing.Font]::new("Segoe UI", 12, [System.Drawing.FontStyle]::Bold), $navy, 875, 285)
    $edgePen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(120, 45, 93, 150), 2)
    $graphics.DrawLine($edgePen, 790, 420, 775, 585)
    $graphics.DrawLine($edgePen, 790, 420, 455, 500)
    $graphics.DrawLine($edgePen, 790, 420, 455, 710)
    $graphics.DrawLine($edgePen, 775, 585, 1000, 480)
    $graphics.DrawLine($edgePen, 775, 585, 1110, 640)
    $graphics.DrawLine($edgePen, 1000, 480, 1110, 640)
    $cards = @(
      @(665,375,"Nora Morgen","nora-morgen.example","NM","#4678c8",$false),
      @(665,600,"Mika Linde","mika-linde.example","ML","#7b62c7",$false),
      @(390,500,"Ava Sturm","ava-sturm.example","AS","#d66e8a",$false),
      @(350,700,"Jona Fink","jona-fink.example","JF","#d58b39",$false),
      @(890,455,"Lio Regen","lio-regen.example","LR","#398b79",$false),
      @(1000,610,"Tessa Klee","tessa-klee.example","TK","#b85c52",$false),
      @(1240,420,"Sami Wolke","sami-wolke.example","SW","#508fbd",$false),
      @(1200,735,"Edda Stern","edda-stern.example","ES","#a56aa8",$false)
    )
    foreach ($card in $cards) { Draw-AccountCard $graphics $card[0] $card[1] $card[2] $card[3] $card[4] $card[5] $card[6] }
    $graphics.DrawString("gemeinsame Mitglieder", $smallFont, $muted, 740, 890)
  } else {
    $graphics.DrawString("Bubbles verwalten", [System.Drawing.Font]::new("Segoe UI", 16, [System.Drawing.FontStyle]::Bold), $navy, 60, 137)
    $graphics.DrawString("Eine Gruppe oeffnen, Mitglieder ansehen und Accounts hinzufuegen", $normalFont, $muted, 60, 165)
    Draw-RoundedBox $graphics ([System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)) $blue ([System.Drawing.RectangleF]::new(180, 250, 1240, 650)) 20
    $graphics.DrawString("Wort & Wolke", [System.Drawing.Font]::new("Segoe UI", 19, [System.Drawing.FontStyle]::Bold), $navy, 220, 280)
    $graphics.DrawString("4 Mitglieder", $normalFont, $muted, 405, 288)
    $graphics.DrawString("Mitglieder", [System.Drawing.Font]::new("Segoe UI", 13, [System.Drawing.FontStyle]::Bold), $navy, 220, 350)
    Draw-AccountCard $graphics 220 395 "Nora Morgen" "nora-morgen.example" "NM" "#4678c8" $true
    Draw-AccountCard $graphics 465 395 "Mika Linde" "mika-linde.example" "ML" "#7b62c7" $true
    Draw-AccountCard $graphics 710 395 "Ava Sturm" "ava-sturm.example" "AS" "#d66e8a" $false
    Draw-AccountCard $graphics 955 395 "Jona Fink" "jona-fink.example" "JF" "#d58b39" $false
    $graphics.DrawLine([System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(224, 230, 238), 1), 220, 510, 1380, 510)
    $graphics.DrawString("Account hinzufügen", [System.Drawing.Font]::new("Segoe UI", 13, [System.Drawing.FontStyle]::Bold), $navy, 220, 540)
    Draw-RoundedBox $graphics ([System.Drawing.SolidBrush]::new([System.Drawing.Color]::White)) ([System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(190, 202, 216), 1)) ([System.Drawing.RectangleF]::new(220, 585, 620, 54)) 12
    $graphics.DrawString("Name oder Handle suchen", $normalFont, $muted, 240, 602)
    Draw-AccountCard $graphics 220 680 "Lio Regen" "lio-regen.example" "LR" "#398b79" $false
    Draw-AccountCard $graphics 465 680 "Tessa Klee" "tessa-klee.example" "TK" "#b85c52" $false
    Draw-AccountCard $graphics 710 680 "Sami Wolke" "sami-wolke.example" "SW" "#508fbd" $false
  }
  $destination = Join-Path $outputDirectory $FileName
  $bitmap.Save($destination, [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose(); $bitmap.Dispose()
  $destination
}

New-DemoPreview "soziogramm-demo.png" "network"
New-DemoPreview "bubbles-verwalten-demo.png" "bubbles"
