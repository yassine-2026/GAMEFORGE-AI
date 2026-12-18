# Testing & Verification

## 1. TypeScript Typecheck & Unit Tests
```bash
npm run lint
npm test
npm run build
```
Covers:
- 20-stage installer persistence
- Verified local open-source Ollama model registry (zero cloud APIs)
- Hardware profile model selection (`LIMITED` / `STANDARD` / `ADVANCED`)
- Multilingual prompt parsing (Arabic, English, French) and single-clarification rule
- Multi-genre & 3D environment feature generation (`GDD.md`, `TDD.md`, Blender `bpy` scripts)
- Full 17-step autonomous pipeline generation & `pipeline_state.json`
- `AutoQAEngine` defect detection + `ErrorRepairEngine` bounded repair with backup rollback
- `ProjectManager` path traversal protection
- Structural/UHT verification of `ue5-test-project/GameForgeTest3D`

## 2. Python Automation & Config Tests
```bash
python3 -m unittest discover -s python/tests -v
```
Validates:
- `ue5-test-project/GameForgeTest3D` `.uproject`, configs, `Build.cs`/`Target.cs`, and Python script AST syntax
- `windows-studio/src-tauri/tauri.conf.json` structure and referenced icon binaries
- Deterministic procedural terrain heightfield generation

## 3. Rust Native Backend Tests (Requires Rust/Cargo)
```bash
cargo test --manifest-path windows-studio/src-tauri/Cargo.toml
```
Validates path traversal rejection, project identifier validation, model & `winget` allowlists, localhost-only Ollama enforcement, hardware profile classification, and Epic `LauncherInstalled.dat` parsing.

## 4. Unreal Engine 5 Verification (`GameForgeTest3D`)
GitHub-hosted runners do **not** include Unreal Engine 5. Run `.github/workflows/ue5-self-hosted-test.yml` on a self-hosted Windows runner with UE 5.4+ and VS 2022 C++ Build Tools installed, or locally:
```powershell
UnrealBuildTool.exe GameForgeTest3DEditor Win64 Development -Project="C:\path\to\GameForgeTest3D.uproject" -WaitMutex
UnrealEditor-Cmd.exe "C:\path\to\GameForgeTest3D.uproject" -ExecutePythonScript="Content/Python/setup_test_level.py" -unattended -nopause -NullRHI
UnrealEditor-Cmd.exe "C:\path\to\GameForgeTest3D.uproject" -ExecCmds="Automation RunTests GameForgeTest3D; Quit" -unattended -nopause -NullRHI
```
