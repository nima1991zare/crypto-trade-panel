# Nima launcher (runs fully hidden - started by launch-nima.vbs).
#
# 1. cleans up any server left over from a previous run
# 2. starts Vite by invoking node directly (no cmd.exe, no npm shim, so there is
#    no console window to hide in the first place) and records its PID
# 3. waits for the port, then opens the Chromium app window
# 4. when that window closes, kills the server
#
# Belt and braces: the dev server also runs a heartbeat watchdog (see
# vite.config.js). If this script is ever killed without cleaning up, the server
# notices that the app stopped pinging and shuts itself down.

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location -LiteralPath $root

$port = 5173
$url = "http://localhost:$port"
$profileDir = Join-Path $root '.nima-profile'
$icon = Join-Path $root 'public\favicon.ico'
$pidFile = Join-Path $root 'data\.server.pid'
$logFile = Join-Path $root 'data\server.log'

function Write-Log([string]$msg) {
    try {
        $line = "{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
        Add-Content -LiteralPath $logFile -Value $line -ErrorAction SilentlyContinue
    } catch { }
}

function Test-Server {
    try {
        Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2 | Out-Null
        return $true
    } catch {
        return $false
    }
}

# All WMI queries go through here with a hard timeout. If the WMI service is
# hung (it happens - the whole machine's WMI can freeze until a reboot), a bare
# Get-CimInstance blocks forever and the launcher dies silently in its hidden
# window. A background job lets us give up and carry on degraded instead.
function Get-CimWithTimeout([string]$filter, [int]$timeoutSec = 10) {
    $job = Start-Job -ScriptBlock {
        param($f)
        Get-CimInstance Win32_Process -Filter $f -ErrorAction SilentlyContinue |
            Select-Object ProcessId, Name, CommandLine
    } -ArgumentList $filter
    if (Wait-Job $job -Timeout $timeoutSec) {
        $result = Receive-Job $job -ErrorAction SilentlyContinue
        Remove-Job $job -Force -ErrorAction SilentlyContinue
        return $result
    }
    Remove-Job $job -Force -ErrorAction SilentlyContinue
    Write-Log "WMI query timed out after ${timeoutSec}s - continuing without it"
    return @()
}

function Stop-Tree([int]$processId) {
    try {
        Get-CimWithTimeout "ParentProcessId=$processId" |
            ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
    } catch { }
}

# Chrome processes that belong to *our* app profile. Used both to avoid opening
# a second window and to know when the real window is gone: when Chrome hands a
# request off to an already-running instance the new process exits immediately,
# so Process.WaitForExit() is not trustworthy on its own.
function Get-AppWindows {
    $needle = '--user-data-dir=' + $profileDir
    Get-CimWithTimeout "Name='chrome.exe' OR Name='msedge.exe' OR Name='brave.exe'" |
        Where-Object { $_.CommandLine -and $_.CommandLine.Contains($needle) }
}

function Wait-AppClosed {
    # Poll until every browser process using our profile is gone.
    while ($true) {
        Start-Sleep -Seconds 5
        $open = @(Get-AppWindows)
        if ($open.Count -eq 0) { return }
    }
}

# Any node process running THIS project's vite - catches servers left behind by
# an earlier launcher generation or a crashed run.
function Get-OrphanServers {
    Get-CimWithTimeout "Name='node.exe'" |
        Where-Object { $_.CommandLine -and $_.CommandLine -like '*vite*' -and $_.CommandLine -like "*$root*" }
}

function Find-Browser {
    $candidates = @(
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
        "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
        "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\BraveSoftware\Brave-Browser\Application\brave.exe"
    )
    foreach ($c in $candidates) { if (Test-Path -LiteralPath $c) { return $c } }
    return $null
}

New-Item -ItemType Directory -Path (Join-Path $root 'data') -Force | Out-Null
Write-Log 'launcher starting'

# ------------------------------------------- already open? just focus and leave
# Double-clicking the shortcut twice should not spawn a second window or, worse,
# arm a second launcher that later tears the server down.
$alreadyOpen = @(Get-AppWindows)
if ($alreadyOpen.Count -gt 0 -and (Test-Server)) {
    Write-Log 'app already open - focusing the existing window'
    try {
        $shell = New-Object -ComObject WScript.Shell
        $proc = Get-Process -Id $alreadyOpen[0].ProcessId -ErrorAction SilentlyContinue
        if ($proc -and $proc.MainWindowTitle) { [void]$shell.AppActivate($proc.Id) }
    } catch { }
    exit 0
}

# ------------------------------------------------- clean up any stale server
# Only when the port is actually dead: if a server is answering we reuse it and
# never touch it (that might be your own `npm run dev`).
if (-not (Test-Server)) {
    $stale = @()
    if (Test-Path -LiteralPath $pidFile) {
        $recorded = (Get-Content -LiteralPath $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($recorded -match '^\d+$') { $stale += [int]$recorded }
    }
    foreach ($o in Get-OrphanServers) { $stale += [int]$o.ProcessId }
    foreach ($id in ($stale | Sort-Object -Unique)) {
        if (Get-Process -Id $id -ErrorAction SilentlyContinue) {
            Write-Log "stopping stale server pid $id"
            Stop-Tree $id
        }
    }
    if ($stale.Count) { Start-Sleep -Milliseconds 800 }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
}

# ----------------------------------------------------- first-run dependencies
if (-not (Test-Path -LiteralPath (Join-Path $root 'node_modules'))) {
    Write-Log 'installing dependencies (first run)'
    # npm needs a shell, but it stays hidden and only happens once
    $install = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'npm install' `
        -WorkingDirectory $root -WindowStyle Hidden -PassThru -Wait
    if ($install.ExitCode -ne 0) {
        Write-Log 'npm install failed'
        [System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms') | Out-Null
        [System.Windows.Forms.MessageBox]::Show(
            "Nima could not install its dependencies. Open a terminal in the project folder and run: npm install",
            'Nima', 'OK', 'Error') | Out-Null
        exit 1
    }
}

if (-not (Test-Path -LiteralPath $icon)) {
    try { & (Join-Path $root 'tools\make-icons.ps1') | Out-Null } catch { }
}

# ------------------------------------------------------------- start the server
$startedByUs = $false
$server = $null

if (Test-Server) {
    Write-Log 'server already running - reusing it'
} else {
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    $viteBin = Join-Path $root 'node_modules\vite\bin\vite.js'
    if (-not $node -or -not (Test-Path -LiteralPath $viteBin)) {
        Write-Log 'node or vite not found'
        [System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms') | Out-Null
        [System.Windows.Forms.MessageBox]::Show(
            "Nima needs Node.js. Install it from nodejs.org, then run: npm install",
            'Nima', 'OK', 'Error') | Out-Null
        exit 1
    }

    # Tell the server it was launched by the app so it enables the shutdown
    # watchdog. Running `npm run dev` by hand never auto-closes.
    $env:NIMA_AUTOCLOSE = '1'

    # node.exe is a console app, so give it no window at all.
    # NOTE: PowerShell 5.1 joins -ArgumentList with spaces and does NOT quote the
    # parts, so the script path must be quoted by hand - this project's folder
    # ("Trade 2") contains a space.
    $server = Start-Process -FilePath $node `
        -ArgumentList "`"$viteBin`" --port $port --strictPort" `
        -WorkingDirectory $root -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $root 'data\server.out.log') `
        -RedirectStandardError (Join-Path $root 'data\server.err.log')
    $startedByUs = $true
    Set-Content -LiteralPath $pidFile -Value $server.Id
    Write-Log "server started pid $($server.Id)"

    $ready = $false
    for ($i = 0; $i -lt 120; $i++) {
        Start-Sleep -Milliseconds 500
        if ($server.HasExited) { break }
        if (Test-Server) { $ready = $true; break }
    }
    if (-not $ready) {
        Write-Log 'server never came up'
        if ($server -and -not $server.HasExited) { Stop-Tree $server.Id }
        Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
        [System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms') | Out-Null
        [System.Windows.Forms.MessageBox]::Show(
            "Nima's server did not start on $url. See data\server.log.",
            'Nima', 'OK', 'Error') | Out-Null
        exit 1
    }
}

# ------------------------------------------------------------ open the window
try {
    $browser = Find-Browser
    if ($browser) {
        $chromeArgs = @(
            "--app=$url",
            "--user-data-dir=$profileDir",
            '--no-first-run',
            '--no-default-browser-check',
            '--disable-features=Translate',
            '--window-size=1520,960'
        )
        Write-Log "opening app window with $browser"
        $window = Start-Process -FilePath $browser -ArgumentList $chromeArgs -PassThru
        $window.WaitForExit()
        # The launcher process may exit instantly if Chrome delegated to an
        # existing instance, so wait for the actual window to disappear.
        Wait-AppClosed
        Write-Log 'app window closed'
    } else {
        # No Chromium available: fall back to the default browser. We cannot
        # detect when that tab closes, so the server's own heartbeat watchdog
        # takes over shutdown duty.
        Write-Log 'no chromium found - using default browser'
        Start-Process $url
        exit 0
    }
} finally {
    if ($startedByUs -and $server -and -not $server.HasExited) {
        Write-Log "stopping server pid $($server.Id)"
        Stop-Tree $server.Id
    }
    Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
    Write-Log 'launcher done'
}
