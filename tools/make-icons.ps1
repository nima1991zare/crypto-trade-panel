# Generates the Nima app icon (blue neumorphic slab + white "N") at every size
# Windows needs, then packs a real multi-resolution .ico for the desktop shortcut.
# Uses System.Drawing only - no external tools, no npm packages.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$public = Join-Path $root 'public'
if (-not (Test-Path -LiteralPath $public)) { New-Item -ItemType Directory -Path $public | Out-Null }

function New-NimaBitmap([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'
    $g.InterpolationMode = 'HighQualityBicubic'
    $g.TextRenderingHint = 'AntiAliasGridFit'
    $g.Clear([System.Drawing.Color]::Transparent)

    $pad = [Math]::Max(1, [int]($size * 0.03))
    $radius = [int]($size * 0.24)
    $rect = New-Object System.Drawing.Rectangle($pad, $pad, ($size - 2 * $pad), ($size - 2 * $pad))

    # rounded-rectangle path
    $path = New-Object System.Drawing.Drawing2D.GraphicsPath
    $d = $radius * 2
    $path.AddArc($rect.X, $rect.Y, $d, $d, 180, 90)
    $path.AddArc($rect.Right - $d, $rect.Y, $d, $d, 270, 90)
    $path.AddArc($rect.Right - $d, $rect.Bottom - $d, $d, $d, 0, 90)
    $path.AddArc($rect.X, $rect.Bottom - $d, $d, $d, 90, 90)
    $path.CloseFigure()

    # slab: dark navy diagonal gradient (the neumorphic base)
    $c1 = [System.Drawing.Color]::FromArgb(255, 32, 52, 86)
    $c2 = [System.Drawing.Color]::FromArgb(255, 12, 20, 36)
    $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c2, 45)
    $g.FillPath($brush, $path)

    # cool rim light on the top-left edge
    $rimPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(110, 96, 165, 250), [Math]::Max(1, $size * 0.022))
    $g.DrawPath($rimPen, $path)

    # the N glyph, drawn as strokes so it stays crisp at 16px
    $inset = $size * 0.30
    $top = $size * 0.29
    $bottom = $size * 0.71
    $left = $inset
    $right = $size - $inset
    $stroke = [Math]::Max(1.6, $size * 0.115)

    $penShadow = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(150, 6, 12, 24), $stroke)
    $penShadow.StartCap = 'Round'; $penShadow.EndCap = 'Round'; $penShadow.LineJoin = 'Round'
    $pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 96, 165, 250), $stroke)
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'

    $offset = [Math]::Max(1, $size * 0.022)
    $ptsShadow = @(
        (New-Object System.Drawing.PointF(($left + $offset), ($bottom + $offset))),
        (New-Object System.Drawing.PointF(($left + $offset), ($top + $offset))),
        (New-Object System.Drawing.PointF(($right + $offset), ($bottom + $offset))),
        (New-Object System.Drawing.PointF(($right + $offset), ($top + $offset)))
    )
    $pts = @(
        (New-Object System.Drawing.PointF($left, $bottom)),
        (New-Object System.Drawing.PointF($left, $top)),
        (New-Object System.Drawing.PointF($right, $bottom)),
        (New-Object System.Drawing.PointF($right, $top))
    )
    $g.DrawLines($penShadow, $ptsShadow)
    $g.DrawLines($pen, $pts)

    $g.Dispose()
    return $bmp
}

# ---------------------------------------------------------------- PNG exports
foreach ($s in @(192, 512)) {
    $bmp = New-NimaBitmap $s
    $out = Join-Path $public "icon-$s.png"
    $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    Write-Host "wrote $out"
}

# ------------------------------------------------------------- multi-size .ico
# ICO container with PNG-compressed entries (supported since Vista).
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$pngs = @()
foreach ($s in $sizes) {
    $bmp = New-NimaBitmap $s
    $ms = New-Object System.IO.MemoryStream
    $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
    $pngs += , @{ Size = $s; Bytes = $ms.ToArray() }
    $ms.Dispose()
    $bmp.Dispose()
}

$icoPath = Join-Path $public 'favicon.ico'
$fs = [System.IO.File]::Create($icoPath)
$bw = New-Object System.IO.BinaryWriter($fs)
try {
    $bw.Write([UInt16]0)                 # reserved
    $bw.Write([UInt16]1)                 # type: icon
    $bw.Write([UInt16]$pngs.Count)       # image count

    $offset = 6 + (16 * $pngs.Count)
    foreach ($p in $pngs) {
        $dim = if ($p.Size -ge 256) { 0 } else { $p.Size }
        $bw.Write([Byte]$dim)            # width
        $bw.Write([Byte]$dim)            # height
        $bw.Write([Byte]0)               # palette
        $bw.Write([Byte]0)               # reserved
        $bw.Write([UInt16]1)             # colour planes
        $bw.Write([UInt16]32)            # bits per pixel
        $bw.Write([UInt32]$p.Bytes.Length)
        $bw.Write([UInt32]$offset)
        $offset += $p.Bytes.Length
    }
    foreach ($p in $pngs) { $bw.Write($p.Bytes) }
} finally {
    $bw.Flush(); $bw.Dispose(); $fs.Dispose()
}
Write-Host "wrote $icoPath ($($pngs.Count) sizes)"
