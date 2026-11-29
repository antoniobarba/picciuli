<#
.SYNOPSIS
Build the standalone Windows desktop app with one command, from a clean checkout.

.DESCRIPTION
Creates (or reuses) a Python build environment, installs the local packages
and PyInstaller, installs the web app's dependencies, runs build.py and zips
the result. Needs Python 3.11+ and Node 20.19+ or 22 (with npm).

The result is apps\desktop\dist\Picciuli (Picciuli.exe with -OneFile) and
apps\desktop\dist\Picciuli-<version>-windows-<arch>.zip.

.PARAMETER OneFile
Build a single executable, which starts more slowly.

.PARAMETER SkipWeb
Reuse the web app already built, without npm.

.PARAMETER Python
Interpreter that creates the build environment. Defaults to $env:PYTHON, then
the "py -3" launcher, then python.

.PARAMETER BuildVenv
Build environment, reused between runs (default apps\desktop\.build-venv).

.EXAMPLE
powershell -ExecutionPolicy Bypass -File apps\desktop\build-windows.ps1
#>
[CmdletBinding()]
param(
    [switch]$OneFile,
    [switch]$SkipWeb,
    [string]$Python = $env:PYTHON,
    [string]$BuildVenv
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$desktopDir = $PSScriptRoot
$repoRoot = (Resolve-Path (Join-Path $desktopDir '..\..')).Path
if (-not $BuildVenv) { $BuildVenv = Join-Path $desktopDir '.build-venv' }

function Invoke-Native {
    param([string]$File, [string[]]$Arguments)
    & $File @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "'$File $($Arguments -join ' ')' failed with exit code $LASTEXITCODE"
    }
}

if (-not $Python) {
    if (Get-Command py -ErrorAction SilentlyContinue) {
        $Python = (& py -3 -c 'import sys; print(sys.executable)' | Select-Object -Last 1)
    }
    else {
        $Python = 'python'
    }
}
if (-not (Get-Command $Python -ErrorAction SilentlyContinue)) {
    throw "Python not found: install Python 3.11+ or pass -Python"
}
& $Python -c 'import sys; sys.exit(sys.version_info < (3, 11))'
if ($LASTEXITCODE -ne 0) {
    throw "Python 3.11 or later is needed ($Python)"
}
if (-not $SkipWeb -and -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    throw 'npm not found: install Node.js 20.19+ or 22'
}

Write-Host "==> Python build environment: $BuildVenv"
$venvPython = Join-Path $BuildVenv 'Scripts\python.exe'
if (-not (Test-Path $venvPython)) {
    Invoke-Native $Python @('-m', 'venv', $BuildVenv)
}
Invoke-Native $venvPython @('-m', 'pip', 'install', '--quiet', '--upgrade', 'pip')
# The three packages are installed together so that pip takes picciuli and
# picciuli-api from the checkout rather than looking for them on PyPI.
Invoke-Native $venvPython @(
    '-m', 'pip', 'install', '--quiet',
    (Join-Path $repoRoot 'packages\picciuli'),
    (Join-Path $repoRoot 'apps\api'),
    ((Join-Path $repoRoot 'apps\desktop') + '[build]')
)

if (-not $SkipWeb) {
    Write-Host '==> Web app dependencies'
    Push-Location (Join-Path $repoRoot 'apps\web')
    try {
        Invoke-Native 'npm' @('ci', '--no-audit', '--no-fund')
    }
    finally {
        Pop-Location
    }
}

Write-Host '==> Building'
$buildArgs = @((Join-Path $desktopDir 'build.py'))
if ($OneFile) { $buildArgs += '--onefile' }
if ($SkipWeb) { $buildArgs += '--skip-web' }
Push-Location $repoRoot
try {
    Invoke-Native $venvPython $buildArgs
}
finally {
    Pop-Location
}

$version = (& $venvPython -c 'from importlib.metadata import version; print(version(''picciuli-desktop''))' | Select-Object -Last 1)
$dist = Join-Path $desktopDir 'dist'
$built = if ($OneFile) { Join-Path $dist 'Picciuli.exe' } else { Join-Path $dist 'Picciuli' }
if (-not (Test-Path $built)) { throw "the build is missing: $built" }
$arch = $env:PROCESSOR_ARCHITECTURE.ToLowerInvariant()
$archive = Join-Path $dist "Picciuli-$version-windows-$arch.zip"
Write-Host "==> Packing $archive"
Compress-Archive -Path $built -DestinationPath $archive -Force

Write-Host ''
Write-Host "Done: $built"
Write-Host "      $archive"
Write-Host 'The window uses the WebView2 runtime, included in Windows 10 and 11.'
