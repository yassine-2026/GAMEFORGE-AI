# Building GAMEFORGE AI for Windows x64

## Option 1: Build via GitHub Actions (Recommended)
1. Create a new GitHub repository and push this entire project to `main` (do not commit `workspace/`, `node_modules/`, or AI model weights — `.gitignore` handles this automatically).
2. Open the repository's **Actions** tab.
3. Select **Build Windows Installer** (`.github/workflows/windows-build.yml`).
   - It runs automatically on pushes/PRs to `main`/`master`, or manually via **Run workflow**.
4. The workflow executes on `windows-latest`:
   - Installs Node.js 22, Rust stable (`x86_64-pc-windows-msvc`), and Python 3.11.
   - Runs TypeScript typecheck (`npm run lint`), unit tests (`npm test`), and Vite production build (`npm run build`).
   - Runs Python validation tests (`python -m unittest discover -s python/tests -v`).
   - Runs Rust unit tests (`cargo test --manifest-path windows-studio/src-tauri/Cargo.toml`).
   - Validates `tauri.conf.json` and app icons.
   - Builds **NSIS (`.exe`)** and **MSI (`.msi`)** installers using Tauri v2.
   - Verifies installer file sizes and generates `SHA256SUMS.txt`.
5. When the job finishes, open the run summary and download **`GAMEFORGE-AI-Windows-x64-Installers`**.

## Option 2: Publish a Tagged GitHub Release
Push a version tag matching `v*`:
```bash
git tag v1.0.0
git push origin v1.0.0
```
This triggers `.github/workflows/release.yml`, which verifies and publishes the installers and `SHA256SUMS.txt` directly to the repository's **Releases** page.

## Option 3: Build Locally on Windows
Prerequisites:
- Node.js 22+
- Rust (`rustup` with `x86_64-pc-windows-msvc`)
- Visual Studio 2022 C++ Build Tools & Windows SDK
- WebView2 Runtime (preinstalled on Windows 11)

Commands:
```powershell
npm install
npm run build
cd windows-studio
npx @tauri-apps/cli@2 build --target x86_64-pc-windows-msvc --bundles nsis,msi
```
Generated installers appear inside:
- `windows-studio\src-tauri\target\x86_64-pc-windows-msvc\release\bundle\nsis\`
- `windows-studio\src-tauri\target\x86_64-pc-windows-msvc\release\bundle\msi\`
