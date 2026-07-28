# Puts a "Nima" shortcut on the Desktop (and in the Start menu) that launches the
# panel in its own borderless app window with the blue N icon.
#
# The shortcut targets wscript.exe running launch-nima.vbs: that combination
# starts everything with NO console window at all - not even a flash.
# Re-run this any time to recreate the shortcuts.

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$icon = Join-Path $root 'public\favicon.ico'
$vbs = Join-Path $root 'launch-nima.vbs'
$wscript = Join-Path $env:WINDIR 'System32\wscript.exe'

if (-not (Test-Path -LiteralPath $icon)) {
    Write-Host 'Icon missing - generating it first...' -ForegroundColor Yellow
    & (Join-Path $root 'tools\make-icons.ps1')
}
if (-not (Test-Path -LiteralPath $vbs)) { throw "launch-nima.vbs not found at $vbs" }
if (-not (Test-Path -LiteralPath $wscript)) { throw "wscript.exe not found at $wscript" }

$shell = New-Object -ComObject WScript.Shell

function New-NimaShortcut([string]$path) {
    $sc = $shell.CreateShortcut($path)
    $sc.TargetPath = $wscript
    $sc.Arguments = """$vbs"""
    $sc.WorkingDirectory = $root
    $sc.IconLocation = "$icon,0"
    $sc.Description = 'Nima - crypto trading analysis panel'
    $sc.WindowStyle = 1
    $sc.Save()
    Write-Host "Shortcut created: $path" -ForegroundColor Green
}

New-NimaShortcut (Join-Path ([Environment]::GetFolderPath('Desktop')) 'Nima.lnk')
New-NimaShortcut (Join-Path ([Environment]::GetFolderPath('Programs')) 'Nima.lnk')
