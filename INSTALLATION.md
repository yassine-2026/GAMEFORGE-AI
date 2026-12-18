# Installation Guide (Windows 10 / 11 x64)

## System Requirements
| Profile | RAM | GPU / VRAM | Disk Free | Local Ollama Models |
| :--- | :--- | :--- | :--- | :--- |
| **LIMITED** (Economy) | 8–12 GB | Integrated or 2–4 GB VRAM | 60+ GB | `qwen2.5:3b` / `qwen2.5-coder:3b` (Q4_K_M) |
| **STANDARD** | 12–24 GB | 6–8 GB VRAM | 75+ GB | `qwen2.5:7b` / `qwen2.5-coder:7b` (Q4_K_M) |
| **ADVANCED** (Workstation) | 24+ GB | 10+ GB VRAM | 90+ GB | `qwen2.5:14b` / `qwen2.5-coder:14b` (Q4_K_M) |

> **Important**: Unreal Engine 5 itself requires ~45+ GB of disk space and Visual Studio 2022 C++ Build Tools for native Win64 compilation.

## Steps
1. Download the latest Windows x64 installer (`GAMEFORGE AI_*_x64-setup.exe` or `.msi`) from GitHub Actions Artifacts or GitHub Releases.
2. Verify the download integrity against `SHA256SUMS.txt`:
   ```powershell
   Get-FileHash .\GAMEFORGE*.exe -Algorithm SHA256
   ```
3. Run the installer and launch **GAMEFORGE AI**.
4. On the first screen, click **`تنزيل`** (Download).
   - Hardware (CPU, RAM, GPU, VRAM, CUDA, disk) is inspected automatically.
   - Missing local tools (`Ollama`, `Blender`) are installed via `winget` when available.
   - Verified open-source `qwen2.5` and `qwen2.5-coder` models matching your hardware profile are downloaded locally via Ollama.
   - Unreal Engine 5 is detected dynamically across `LauncherInstalled.dat` and standard drives (`C:\`, `D:\`, `E:\`). If not installed, sign in and install UE 5.4+ through the official **Epic Games Launcher** to respect Epic's license terms.
5. Once all critical local tools are verified, GAMEFORGE AI transitions automatically to the game creation prompt screen.

## Optional CLI Setup Script
Advanced users can also run the standalone PowerShell bootstrapper:
```powershell
powershell -ExecutionPolicy Bypass -File .\windows-studio\scripts\install-gameforge.ps1
```
