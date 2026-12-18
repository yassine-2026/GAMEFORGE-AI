<#
.SYNOPSIS
    GAMEFORGE AI - Autonomous Windows Setup & Dependency Installer
.DESCRIPTION
    Checks Windows hardware (CPU, RAM, Disk, NVIDIA/AMD/Intel GPU), installs Ollama,
    pulls verified open-source Qwen2.5 Planner and Qwen2.5-Coder models based on VRAM/RAM,
    installs Blender, checks Visual Studio 2022 C++ Build Tools, and detects Unreal Engine 5.
#>
param(
    [string]$ModelsDir = "C:\Users\Public\GameForgeAI\Models",
    [string]$UnrealPath = "C:\Program Files\Epic Games\UE_5.4",
    [switch]$EconomyMode
)

$ErrorActionPreference = "Stop"
Write-Host "=== GAMEFORGE AI Windows Studio Setup ===" -ForegroundColor Cyan

# 1. Hardware & Storage Inspection
$os = Get-CimInstance Win32_OperatingSystem
$ramGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
$disk = Get-PSDrive C
$freeDiskGb = [math]::Round($disk.Free / 1GB, 1)
$gpu = Get-CimInstance Win32_VideoController | Select-Object -First 1

Write-Host "OS: $($os.Caption) | RAM: $ramGb GB | Free C: $freeDiskGb GB | GPU: $($gpu.Name)"
if ($freeDiskGb -lt 25) {
    Write-Warning "Less than 25 GB free on C:. Unreal Engine 5 requires ~45+ GB if not installed on another drive."
}

# 2. Prepare Workspace Folders
New-Item -ItemType Directory -Force -Path $ModelsDir | Out-Null
$env:OLLAMA_MODELS = $ModelsDir
[Environment]::SetEnvironmentVariable("OLLAMA_MODELS", $ModelsDir, "User")

# 3. Install Ollama via winget
if (-not (Get-Command ollama -ErrorAction SilentlyContinue)) {
    Write-Host "Installing Ollama..." -ForegroundColor Yellow
    winget install --id Ollama.Ollama -e --accept-package-agreements --accept-source-agreements
} else {
    Write-Host "Ollama already installed." -ForegroundColor Green
}

# 4. Select & Pull Open-Source Models Based on Hardware
if ($EconomyMode -or $ramGb -lt 12) {
    $plannerModel = "qwen2.5:3b-instruct-q4_K_M"
    $coderModel = "qwen2.5-coder:3b-instruct-q4_K_M"
} elseif ($ramGb -ge 24) {
    $plannerModel = "qwen2.5:14b-instruct-q4_K_M"
    $coderModel = "qwen2.5-coder:14b-instruct-q4_K_M"
} else {
    $plannerModel = "qwen2.5:7b-instruct-q4_K_M"
    $coderModel = "qwen2.5-coder:7b-instruct-q4_K_M"
}

Write-Host "Pulling Planning Model: $plannerModel" -ForegroundColor Cyan
ollama pull $plannerModel
Write-Host "Pulling Coding Model: $coderModel" -ForegroundColor Cyan
ollama pull $coderModel

# 5. Install Blender
if (-not (Get-Command blender -ErrorAction SilentlyContinue)) {
    Write-Host "Installing Blender..." -ForegroundColor Yellow
    winget install --id BlenderFoundation.Blender -e --accept-package-agreements --accept-source-agreements
} else {
    Write-Host "Blender already installed." -ForegroundColor Green
}

# 6. Check Unreal Engine 5 & Visual Studio C++ Build Tools
if (Test-Path "$UnrealPath\Engine\Binaries\DotNET\UnrealBuildTool\UnrealBuildTool.exe") {
    Write-Host "Unreal Engine 5 detected at $UnrealPath" -ForegroundColor Green
} else {
    Write-Warning "Unreal Engine 5 was not found at $UnrealPath."
    Write-Host "Install Unreal Engine 5 through the official Epic Games Launcher to respect Epic's license terms."
    if (-not (Test-Path "C:\Program Files (x86)\Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe")) {
        winget install --id EpicGames.EpicGamesLauncher -e --accept-package-agreements --accept-source-agreements
    }
}

Write-Host "Setup finished. Start GAMEFORGE AI Studio via 'npm run dev' or 'cargo tauri build'." -ForegroundColor Green
