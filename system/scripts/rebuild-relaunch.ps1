<#
.SYNOPSIS
Checks, rebuilds, packages and visibly relaunches this repository's Windows fBox.
.DESCRIPTION
Refreshes generated docs, normally closes only this repository's app processes, replaces root fbox.exe
and restarts it. A mutex rejects overlapping F5 requests. Failures are logged and return a nonzero exit;
if packaging fails after closing the old app, the previous root executable is reopened.
.PARAMETER AppProcessId
Optional process ID of the fBox/Electron instance requesting the rebuild, for normal closure.
.EXAMPLE
powershell -NoProfile -File system/scripts/rebuild-relaunch.ps1
#>
param([int]$AppProcessId = 0)
$ErrorActionPreference = 'Stop'
$repoDir = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../..'))
$systemDir = Join-Path $repoDir 'system'
$desktopDir = Join-Path $systemDir 'apps/desktop'
$rootExe = Join-Path $repoDir 'fbox.exe'
$mutex = [Threading.Mutex]::new($false, 'Local\fBoxRepositoryRebuild')
$owned = $false
$closedApp = $false
$launched = $false
$transcribing = $false

<# Runs a Node CLI in the current directory; throws on failure so an invalid build is never installed.
   Arguments is an array passed verbatim without shell interpolation. #>
function Invoke-Node([string[]]$Arguments) {
    & $nodeExe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Node command failed ($LASTEXITCODE): $($Arguments -join ' ')" }
}

<# Closes this repository's portable/unpacked app and optional requesting instance, allowing autosave.
   Identifies portable children by ancestry. Throws rather than force-killing a window that cannot close. #>
function Close-RepositoryApp {
    $processes = @(Get-CimInstance Win32_Process)
    $unpackedExe = Join-Path $systemDir 'distribution/artifacts/win-unpacked/fbox.exe'
    $ids = [Collections.Generic.HashSet[int]]::new()
    foreach ($item in $processes) {
        if ($item.ExecutablePath -eq $rootExe -or $item.ExecutablePath -eq $unpackedExe -or
            ($AppProcessId -gt 0 -and $item.ProcessId -eq $AppProcessId -and $item.Name -in @('fbox.exe','electron.exe'))) {
            [void]$ids.Add([int]$item.ProcessId)
        }
    }
    do {
        $added = $false
        foreach ($item in $processes) {
            if ($ids.Contains([int]$item.ParentProcessId) -and $item.Name -in @('fbox.exe','electron.exe')) {
                if ($ids.Add([int]$item.ProcessId)) { $added = $true }
            }
        }
    } while ($added)
    foreach ($appId in $ids) {
        $target = Get-Process -Id $appId -ErrorAction SilentlyContinue
        if ($target -and $target.MainWindowHandle -ne 0) {
            if (-not $target.CloseMainWindow()) { throw "Unable to close fBox process $appId normally." }
            if (-not $target.WaitForExit(15000)) { throw "fBox is still saving or waiting to close (process $appId)." }
        }
    }
    foreach ($appId in $ids) {
        $target = Get-Process -Id $appId -ErrorAction SilentlyContinue
        if ($target -and -not $target.WaitForExit(15000)) { throw "fBox process $appId is still running; build stopped without forcing it closed." }
    }
}

try {
    try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { throw 'A fBox rebuild is already running.' }
    $nodeExe = (Get-Command node.exe -ErrorAction Stop).Source
    New-Item -ItemType Directory -Force -Path (Join-Path $systemDir 'tests/results') | Out-Null
    Start-Transcript -Path (Join-Path $systemDir 'tests/results/rebuild-relaunch.log') -Force | Out-Null
    $transcribing = $true
    Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    Set-Location $systemDir
    Invoke-Node -Arguments @('node_modules/typescript/bin/tsc','--noEmit','-p','tsconfig.json')
    Invoke-Node -Arguments @('scripts/changelog.mjs','check','--strict')
    Invoke-Node -Arguments @('scripts/gen-resources.mjs')
    Set-Location $desktopDir
    Invoke-Node -Arguments @('node_modules/electron-vite/bin/electron-vite.js','build')
    Set-Location $systemDir
    Invoke-Node -Arguments @('scripts/gen-tool-reference.mjs')
    Invoke-Node -Arguments @('scripts/gen-resources.mjs')
    Close-RepositoryApp
    $closedApp = $true
    Set-Location $desktopDir
    Invoke-Node -Arguments @('node_modules/electron-builder/out/cli/cli.js','--win','portable','--x64','--config','electron-builder.yml','--config.compression=store')
    Set-Location $systemDir
    Invoke-Node -Arguments @('scripts/place-exe.mjs')
    Start-Process -FilePath $rootExe -WorkingDirectory $repoDir -WindowStyle Normal
    $launched = $true
    Write-Output 'fBox rebuilt, documentation refreshed, root executable updated and application relaunched.'
} catch {
    Write-Output "REBUILD FAILED: $($_.Exception.Message)"
    if ($closedApp -and -not $launched -and (Test-Path -LiteralPath $rootExe)) {
        Start-Process -FilePath $rootExe -WorkingDirectory $repoDir -WindowStyle Normal
    }
    exit 1
} finally {
    if ($transcribing) { Stop-Transcript | Out-Null }
    if ($owned) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
