# GAMEFORGE AI — Operations & Testing Guide

## 1. Running the Studio Control Plane
- Development server: `npm run dev` (serves the backend + React Studio on `http://localhost:3000`).
- Production server: `npm run build` followed by `npm start`.

## 2. Local AI Models (100% Offline, Zero Cloud APIs)
- **Planning & Multilingual Understanding (Arabic / English)**: `qwen2.5:7b-instruct-q4_K_M` (or `14b` / `3b` in Economy Mode).
- **C++ / UE5 / Python Code & Repair**: `qwen2.5-coder:7b-instruct-q4_K_M` (or `14b` / `3b` in Economy Mode).
- **Single-Model Memory Swapping**: `AIModelManager` automatically sends `keep_alive: 0` to unload the active model from VRAM/RAM before switching roles.

## 3. Running Unit Tests
```bash
npx --yes tsx --test src/core/gameforge.test.ts
```

## 4. Generating, Compiling & Packaging a Real UE5 Game on Windows
1. Enter your game description in Arabic or English on the Studio creation screen and click **إنشاء اللعبة / Create Game**.
2. Review `game_specification.json` and resolve any conflict/gap clarifications if prompted.
3. GAMEFORGE AI writes `.uproject`, `Build.cs`, `Target.cs`, `DefaultEngine.ini`, C++ gameplay classes, `AFunctionalTest` runtime tests, UE5 `setup_world.py`, and Blender `bpy` scripts to `workspace/projects/<project_slug>/`.
4. On Windows with UE5 installed:
   - `BuildManager` invokes `UnrealBuildTool.exe` to compile the C++ game module.
   - `AssetPipeline` runs `blender --background --python ...` to export `.fbx` meshes.
   - `UnrealEditor-Cmd.exe` runs `Content/Python/setup_world.py` and `AFunctionalTest` automation tests.
   - `ExportManager` executes `RunUAT.bat BuildCookRun -platform=Win64` to produce a standalone `.exe` build.
