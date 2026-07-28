# Registers (or removes) the Nima background alert watcher as a Scheduled Task.
#
#   .\tools\install-alert-watcher.ps1              -> install, checks every 5 minutes
#   .\tools\install-alert-watcher.ps1 -Minutes 15  -> custom interval
#   .\tools\install-alert-watcher.ps1 -Uninstall   -> remove it
#
# Uses schtasks.exe rather than Register-ScheduledTask: the latter needs elevation
# to write into the root task folder, schtasks does not. Runs as the current user,
# and the action goes through a VBS wrapper so no console window ever appears.

param(
    [int]$Minutes = 5,
    [switch]$Uninstall
)

$ErrorActionPreference = 'Stop'
$taskName = 'Nima Price Alerts'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$vbs = Join-Path $root 'tools\alert-watcher.vbs'

if ($Uninstall) {
    $out = & schtasks.exe /Delete /TN $taskName /F 2>&1
    if ($LASTEXITCODE -eq 0) {
        Write-Host "Removed scheduled task '$taskName'." -ForegroundColor Green
    } else {
        Write-Host "Task '$taskName' was not installed ($out)." -ForegroundColor Yellow
    }
    return
}

if (-not (Test-Path -LiteralPath $vbs)) { throw "alert-watcher.vbs not found at $vbs" }
if ($Minutes -lt 1) { $Minutes = 1 }
if ($Minutes -gt 60) { $Minutes = 60 }

# Single-quote the inner path: the project folder can contain spaces, and nested
# double quotes inside /TR are what breaks most attempts at this.
$action = "wscript.exe '$vbs'"

$out = & schtasks.exe /Create /SC MINUTE /MO $Minutes /TN $taskName /TR $action /F 2>&1
if ($LASTEXITCODE -ne 0) { throw "schtasks failed: $out" }

Write-Host "Installed '$taskName' - checks every $Minutes minute(s), hidden, no console window." -ForegroundColor Green
Write-Host "Log: data\alert-watcher.log" -ForegroundColor DarkGray
Write-Host "Remove it any time with: .\tools\install-alert-watcher.ps1 -Uninstall" -ForegroundColor DarkGray
