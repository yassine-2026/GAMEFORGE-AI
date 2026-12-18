# Troubleshooting

## 1. Ollama Daemon Not Detected
- Ensure Ollama is installed (`winget install --id Ollama.Ollama -e`) and running on `http://127.0.0.1:11434`.
- Verify from PowerShell: `Invoke-RestMethod http://127.0.0.1:11434/api/version`.
- GAMEFORGE AI strictly blocks non-localhost endpoints to preserve local-only AI execution.

## 2. Out of VRAM / RAM When Running Unreal Engine 5 & AI Together
- GAMEFORGE AI automatically unloads the active Ollama model (`keep_alive: 0` / `ollama stop`) before invoking `UnrealBuildTool.exe`.
- On PCs with less than 12 GB RAM or 6 GB VRAM, the studio selects the **LIMITED** profile (`qwen2.5:3b` & `qwen2.5-coder:3b` Q4_K_M).

## 3. Unreal Engine 5 Not Found
- Install UE 5.4+ through the official **Epic Games Launcher** (sign-in and license acceptance required).
- GAMEFORGE AI scans `C:\ProgramData\Epic\UnrealEngineLauncher\LauncherInstalled.dat` plus `C:\`, `D:\`, and `E:\` automatically.

## 4. `UnrealBuildTool` Compilation Fails on Windows
- Confirm **Visual Studio 2022** is installed with the **Game development with C++** workload and Windows 10/11 SDK.
- Inspect the generated project's `qa/qa_report.json` and `logs/` directory for exact compiler diagnostics.

## 5. GitHub Actions Windows Build Fails
- Check that `windows-studio/src-tauri/icons/icon.ico` and PNG icons exist and are non-empty.
- Confirm `npm run lint`, `npm test`, and `python -m unittest discover -s python/tests -v` pass locally before pushing.
- Remember that `ue5-self-hosted-test.yml` only runs on your own self-hosted Windows runner with UE5 installed.
