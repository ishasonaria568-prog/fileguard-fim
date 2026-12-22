# FileGuard FIM - Windows 10/11 Installation Script
# Developed by Isha Sonaria

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host "=== FileGuard FIM Windows Installer ===" -ForegroundColor Cyan

# 1. Check Python compatibility
$pythonCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pythonCmd) {
    $pythonCmd = Get-Command py -ErrorAction SilentlyContinue
}
if (-not $pythonCmd) {
    Write-Error "Python 3.12+ is required but was not found in PATH."
    exit 1
}

$pyVersion = & $pythonCmd.Source -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"
Write-Host "Detected Python version: $pyVersion"
$major, $minor = $pyVersion.Split('.')
if ([int]$major -lt 3 -or ([int]$major -eq 3 -and [int]$minor -lt 11)) {
    Write-Error "Python 3.11 or newer is required (recommended: 3.12 or 3.13)."
    exit 1
}

# 2. Create virtual environment
$venvDir = Join-Path $ProjectRoot "venv"
if (-not (Test-Path $venvDir)) {
    Write-Host "Creating virtual environment at $venvDir..."
    & $pythonCmd.Source -m venv $venvDir
}

$venvPython = Join-Path $venvDir "Scripts\python.exe"
$venvPip = Join-Path $venvDir "Scripts\pip.exe"

# 3. Install dependencies
Write-Host "Upgrading pip and installing requirements..."
& $venvPython -m pip install --upgrade pip
& $venvPip install -r (Join-Path $ProjectRoot "requirements.txt")

# 4. Initialize database & verify installation
New-Item -ItemType Directory -Force -Path (Join-Path $ProjectRoot "data") | Out-Null
New-Item -ItemType Directory -Force -Path (Join-Path $ProjectRoot "logs") | Out-Null

Write-Host "Initializing SQLite schema..."
& $venvPython -c "from pathlib import Path; from services.startup import bootstrap_application; ctx = bootstrap_application(Path('.'), Path('config.json'), auto_start_monitor=False); ctx.shutdown(); print('Database initialized successfully.')"

Write-Host "=== Installation Complete ===" -ForegroundColor Green
Write-Host "Start FileGuard FIM with: .\scripts\start_windows.ps1"
