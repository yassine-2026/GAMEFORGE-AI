# GAMEFORGE AI — Windows Installation & Build Instructions

## System Requirements (Windows 10 / 11 x64)
- **OS**: Windows 10 21H2+ or Windows 11 (64-bit)
- **RAM**: 16 GB minimum (32 GB recommended for Unreal Engine 5 + 14B models; 8 GB supported via Economy Mode 3B Q4_K_M)
- **GPU**: NVIDIA RTX (CUDA), AMD Radeon, or Intel Arc (6 GB+ VRAM recommended)
- **Storage**: 60+ GB free NVMe SSD space (Unreal Engine 5 ~45 GB + Open-Source Models ~4–18 GB)

## Option 1: Automated Windows Setup Script
Run PowerShell in the extracted `GAMEFORGE-AI-Windows` folder:
```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\windows-studio\scripts\install-gameforge.ps1
```
Pass `-EconomyMode` on 8–12 GB RAM systems to pull `qwen2.5:3b-instruct-q4_K_M` and `qwen2.5-coder:3b-instruct-q4_K_M`.

## Option 2: Build the Native Windows Desktop Installer (.msi / .exe)
1. Install **Rust** (`https://rustup.rs/`), **Node.js 22+**, and **Visual Studio 2022 Build Tools** (Desktop development with C++ + Game development with C++).
2. Install dependencies and build the Tauri Windows bundle:
   ```powershell
   npm install
   npx @tauri-apps/cli build --config windows-studio/src-tauri/tauri.conf.json
   ```
3. The generated `.msi` and `.exe` NSIS installers will be output under `windows-studio/src-tauri/target/release/bundle/`.

## Unreal Engine 5 Licensing Note
GAMEFORGE AI detects and invokes your legally installed copy of Unreal Engine 5 from the official Epic Games Launcher (`https://www.unrealengine.com/`). It never redistributes Epic Games proprietary binaries inside the studio installer.
