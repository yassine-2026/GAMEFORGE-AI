# GAMEFORGE AI

Autonomous local AI game development studio for **Windows x64** built with **Tauri v2**, **Rust**, **React/TypeScript**, **Ollama**, **Blender**, and **Unreal Engine 5**.

GAMEFORGE AI keeps the experience intentionally minimal in two screens:
1. **First Launch (`تنزيل` / Download)**: Inspects your Windows PC (CPU, RAM, GPU, VRAM, CUDA, disk), selects the right hardware profile (`LIMITED` / `STANDARD` / `ADVANCED`), configures local open-source Ollama models, detects/installs Blender, and detects your official Unreal Engine 5 installation via Epic Games Launcher.
2. **Game Creation (`إنشاء اللعبة` / Create Game)**: Enter a natural-language description in Arabic, English, French, or another supported language, and GAMEFORGE AI generates a complete, structured Unreal Engine 5 3D project (`.uproject`, C++ subsystems, `Build.cs`/`Target.cs`, `Default*.ini`, procedural Blender `bpy` scripts, UE5 Editor Python level builder, `GDD.md`, `TDD.md`, and `AFunctionalTest` suite), validates it with `AutoQAEngine`, applies safe bounded `AUTO FIX` patches with backups, and compiles/packages when UE5 is installed locally.

## Key Principles
- **100% Local AI**: Zero cloud LLM APIs. Uses verified open-source `qwen2.5` & `qwen2.5-coder` models via local Ollama (`http://127.0.0.1:11434`).
- **Honest Verification**: Never fabricates build or gameplay success when external tools (Unreal Engine 5, Blender, Ollama, or MSVC) are absent.
- **Respects Epic Games Licensing**: Never redistributes proprietary UE5 binaries; detects official installations or directs you to the official Epic Games Launcher.
- **GitHub Actions Ready**: Builds real Windows x64 NSIS (`.exe`) and MSI (`.msi`) installers via `.github/workflows/windows-build.yml`.

## Repository Layout
- `src/` — React 19 + TypeScript UI and pure TypeScript generation/QA/repair engines (`src/core/runtimeClient.ts` bridges seamlessly between Tauri v2 desktop IPC and Express dev mode).
- `windows-studio/src-tauri/` — Native Tauri v2 Rust backend (hardware detection, dynamic UE5 discovery, allowlisted `winget`/`ollama` execution, hardened path confinement, native ZIP export, and Rust unit tests).
- `python/` — Standalone Python validation and procedural terrain heightfield tools + `unittest` suite.
- `ue5-test-project/GameForgeTest3D/` — Mandatory minimal playable 3D Unreal Engine 5 verification project.
- `.github/workflows/` — Windows installer CI (`windows-build.yml`), release publishing (`release.yml`), and self-hosted Windows UE5 test workflow (`ue5-self-hosted-test.yml`).

## Documentation
- [INSTALLATION.md](./INSTALLATION.md) — End-user Windows installation & first launch
- [BUILD_WINDOWS.md](./BUILD_WINDOWS.md) — Building the Windows x64 installer locally or via GitHub Actions
- [TESTING.md](./TESTING.md) — Running TypeScript, Python, Rust, and UE5 verification suites
- [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — Common setup, GPU/VRAM, Ollama, and UE5 issues
