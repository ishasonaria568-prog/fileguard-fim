# FileGuard FIM - Windows Startup Script
$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

$venvPython = Join-Path $ProjectRoot "venv\Scripts\python.exe"
if (-not (Test-Path $venvPython)) {
    Write-Error "Virtual environment not found. Run .\scripts\install_windows.ps1 first."
    exit 1
}

Write-Host "Starting FileGuard FIM on http://127.0.0.1:5000 ..." -ForegroundColor Cyan
& $venvPython (Join-Path $ProjectRoot "app.py")
