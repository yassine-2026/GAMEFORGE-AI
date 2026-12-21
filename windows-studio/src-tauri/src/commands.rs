use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use sysinfo::{Disks, System};
use tauri::Emitter;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use crate::{
    asset_vault_root_dir, classify_hardware_profile, ensure_path_inside_project,
    ensure_vault_path_safe, find_packaged_win64_exe, gameforge_home_dir, infer_gpu_vendor,
    inspect_ue_root, job_state_file_path, parse_launcher_installed_dat, read_job_state_from_path,
    studio_paths_internal, validate_local_ollama_endpoint, validate_model_tag,
    validate_polyhaven_https_url, validate_project_name, validate_windows_cmd_arg,
    validate_winget_package, ActiveJobTracker, AssetVaultManifestRust, CommandExecutionOutput,
    ExportedAssetInfo, InstallStateRecord, JobStateStore, OllamaStatusSnapshot,
    PbrTextureSetRust, PolyHavenDownloadProgress, ProjectFileInput, StudioPaths,
    ToolchainSnapshot, UnrealInstallation, VaultAssetEntryRust, WindowsHardwareSnapshot,
    MAX_POLYHAVEN_DOWNLOAD_BYTES, OLLAMA_DEFAULT_ENDPOINT, POLY_HAVEN_USER_AGENT,
};

fn read_latest_ue_log(project_root: &Path) -> String {
    let logs_dir = project_root.join("Saved").join("Logs");
    let Ok(entries) = std::fs::read_dir(logs_dir) else {
        return String::new();
    };
    let mut latest: Option<(std::time::SystemTime, PathBuf)> = None;
    for entry in entries.flatten() {
        let p = entry.path();
        if p.extension().and_then(|e| e.to_str()).map(|e| e.eq_ignore_ascii_case("log")) != Some(true) {
            continue;
        }
        let Ok(mtime) = entry.metadata().and_then(|m| m.modified()) else {
            continue;
        };
        if latest.as_ref().map(|(t, _)| mtime > *t).unwrap_or(true) {
            latest = Some((mtime, p));
        }
    }
    latest
        .and_then(|(_, p)| std::fs::read_to_string(p).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub fn get_studio_paths() -> Result<StudioPaths, String> {
    let paths = studio_paths_internal();
    std::fs::create_dir_all(&paths.data_root).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&paths.projects_root).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&paths.models_root).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(gameforge_home_dir()).map_err(|e| e.to_string())?;
    let vault_root = asset_vault_root_dir();
    std::fs::create_dir_all(&vault_root).map_err(|e| e.to_string())?;
    for sub in [
        "vehicles",
        "environments",
        "props",
        "textures",
        "hdri",
        "audio",
        "cache",
        "generated",
    ] {
        std::fs::create_dir_all(vault_root.join(sub)).map_err(|e| e.to_string())?;
    }
    Ok(paths)
}

#[tauri::command]
pub fn detect_windows_hardware() -> WindowsHardwareSnapshot {
    let mut sys = System::new_all();
    sys.refresh_all();

    let disks = Disks::new_with_refreshed_list();
    let (disk_free_bytes, disk_total_bytes) = disks
        .iter()
        .max_by_key(|d| d.available_space())
        .map(|d| (d.available_space(), d.total_space()))
        .unwrap_or((0, 0));

    let mut gpu_info = "No dedicated GPU detected".to_string();
    let mut vram_gb = 0.0_f64;

    if let Ok(out) = Command::new("nvidia-smi")
        .args([
            "--query-gpu=name,memory.total",
            "--format=csv,noheader,nounits",
        ])
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(first) = text.lines().next() {
                let parts: Vec<&str> = first.split(',').map(|s| s.trim()).collect();
                if let Some(name) = parts.first() {
                    gpu_info = (*name).to_string();
                }
                if let Some(mem_mb) = parts.get(1).and_then(|s| s.parse::<f64>().ok()) {
                    vram_gb = ((mem_mb / 1024.0) * 10.0).round() / 10.0;
                }
            }
        }
    } else if cfg!(target_os = "windows") {
        if let Ok(out) = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-Command",
                "Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,AdapterRAM | ConvertTo-Json",
            ])
            .output()
        {
            if out.status.success() {
                if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&out.stdout) {
                    if let Some(name) = val.get("Name").and_then(|v| v.as_str()) {
                        gpu_info = name.to_string();
                    }
                    if let Some(bytes) = val.get("AdapterRAM").and_then(|v| v.as_f64()) {
                        vram_gb = ((bytes / (1024.0 * 1024.0 * 1024.0)) * 10.0).round() / 10.0;
                    }
                }
            }
        }
    }

    let gpu_vendor = infer_gpu_vendor(&gpu_info).to_string();
    let cuda_supported = gpu_vendor == "NVIDIA";
    let total_ram_gb =
        (((sys.total_memory() as f64) / 1024.0 / 1024.0 / 1024.0) * 10.0).round() / 10.0;
    let available_ram_gb =
        (((sys.available_memory() as f64) / 1024.0 / 1024.0 / 1024.0) * 10.0).round() / 10.0;
    let disk_free_gb = (((disk_free_bytes as f64) / 1024.0 / 1024.0 / 1024.0) * 10.0).round() / 10.0;
    let disk_total_gb =
        (((disk_total_bytes as f64) / 1024.0 / 1024.0 / 1024.0) * 10.0).round() / 10.0;
    let (tier, profile_label) = classify_hardware_profile(total_ram_gb, vram_gb);

    WindowsHardwareSnapshot {
        os_name: System::name().unwrap_or_else(|| std::env::consts::OS.to_string()),
        os_version: System::os_version().unwrap_or_else(|| "Unknown".to_string()),
        os_arch: std::env::consts::ARCH.to_string(),
        is_windows: cfg!(target_os = "windows"),
        cpu_brand: sys
            .cpus()
            .first()
            .map(|c| c.brand().to_string())
            .unwrap_or_else(|| "Unknown CPU".to_string()),
        cpu_cores: sys.cpus().len(),
        total_ram_gb,
        available_ram_gb,
        disk_free_gb,
        disk_total_gb,
        gpu_info,
        gpu_vendor,
        vram_gb,
        cuda_supported,
        tier,
        profile_label: profile_label.to_string(),
    }
}

#[tauri::command]
pub fn detect_unreal_engine(custom_path: Option<String>) -> Vec<UnrealInstallation> {
    let mut results: Vec<UnrealInstallation> = Vec::new();
    let mut seen_roots = std::collections::HashSet::new();

    let mut push_unique = |ver: String, root: PathBuf| {
        let key = root.to_string_lossy().to_lowercase();
        if seen_roots.insert(key) {
            if let Some(info) = inspect_ue_root(ver, root) {
                results.push(info);
            }
        }
    };

    if let Some(p) = custom_path.filter(|s| !s.trim().is_empty()) {
        push_unique("custom".to_string(), PathBuf::from(p));
    }

    // 1. Official Epic Games LauncherInstalled.dat
    let dat_path = PathBuf::from(r"C:\ProgramData\Epic\UnrealEngineLauncher\LauncherInstalled.dat");
    if let Ok(raw) = std::fs::read_to_string(dat_path) {
        for (ver, root) in parse_launcher_installed_dat(&raw) {
            push_unique(ver, root);
        }
    }

    // 2. Scan common drive roots for UE_5.x directories
    let candidate_parents = [
        r"C:\Program Files\Epic Games",
        r"D:\Program Files\Epic Games",
        r"D:\Epic Games",
        r"E:\Epic Games",
        "/opt/UnrealEngine",
    ];
    for parent in candidate_parents {
        let parent_path = Path::new(parent);
        if let Ok(entries) = std::fs::read_dir(parent_path) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if let Some(ver) = name.strip_prefix("UE_") {
                    if ver.starts_with("5.") {
                        push_unique(ver.to_string(), entry.path());
                    }
                }
            }
        }
    }

    results.sort_by(|a, b| b.version.cmp(&a.version));
    results
}

#[tauri::command]
pub fn detect_toolchain(custom_ue_path: Option<String>) -> ToolchainSnapshot {
    let unreal_installs = detect_unreal_engine(custom_ue_path);
    let preferred_unreal = unreal_installs
        .iter()
        .find(|u| u.is_complete)
        .cloned()
        .or_else(|| unreal_installs.first().cloned());

    // Blender detection
    let mut blender_path: Option<String> = None;
    let mut blender_version: Option<String> = None;
    let mut candidates: Vec<PathBuf> = vec![PathBuf::from("blender")];
    let bf_dir = Path::new(r"C:\Program Files\Blender Foundation");
    if let Ok(entries) = std::fs::read_dir(bf_dir) {
        for e in entries.flatten() {
            candidates.push(e.path().join("blender.exe"));
        }
    }
    for cand in candidates {
        if let Ok(out) = Command::new(&cand).arg("--version").output() {
            if out.status.success() {
                let line = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .next()
                    .unwrap_or("Blender")
                    .to_string();
                blender_path = Some(cand.to_string_lossy().to_string());
                blender_version = Some(line);
                break;
            }
        }
    }

    // C++ compiler detection (vswhere on Windows, g++ elsewhere)
    let mut cpp_compiler_found = false;
    let mut cpp_compiler_detail = "Visual Studio 2022 C++ Build Tools not detected.".to_string();
    if cfg!(target_os = "windows") {
        let vswhere =
            Path::new(r"C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe");
        if vswhere.exists() {
            if let Ok(out) = Command::new(vswhere)
                .args([
                    "-latest",
                    "-products",
                    "*",
                    "-requires",
                    "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
                    "-property",
                    "installationPath",
                ])
                .output()
            {
                let install = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if out.status.success() && !install.is_empty() {
                    cpp_compiler_found = true;
                    cpp_compiler_detail = format!("MSVC Build Tools detected at {}", install);
                }
            }
        }
    } else if let Ok(out) = Command::new("g++").arg("--version").output() {
        if out.status.success() {
            cpp_compiler_found = true;
            cpp_compiler_detail = String::from_utf8_lossy(&out.stdout)
                .lines()
                .next()
                .unwrap_or("g++")
                .to_string();
        }
    }

    let mut windows_sdk_found = false;
    let mut windows_sdk_version: Option<String> = None;
    if cfg!(target_os = "windows") {
        let sdk_dir = Path::new(r"C:\Program Files (x86)\Windows Kits\10\Include");
        if let Ok(entries) = std::fs::read_dir(sdk_dir) {
            let mut versions: Vec<String> = entries
                .flatten()
                .map(|e| e.file_name().to_string_lossy().to_string())
                .filter(|v| v.starts_with("10.0."))
                .collect();
            versions.sort();
            if let Some(latest) = versions.pop() {
                windows_sdk_found = true;
                windows_sdk_version = Some(latest);
            }
        }
    }

    let mut ollama_binary_found = false;
    let mut ollama_binary_version: Option<String> = None;
    let mut ollama_candidates: Vec<PathBuf> = vec![PathBuf::from("ollama")];
    if let Some(local_app) = dirs::data_local_dir() {
        ollama_candidates.push(local_app.join("Programs").join("Ollama").join("ollama.exe"));
    }
    for bin in ollama_candidates {
        if let Ok(out) = Command::new(&bin).arg("--version").output() {
            if out.status.success() {
                ollama_binary_found = true;
                ollama_binary_version = Some(
                    String::from_utf8_lossy(&out.stdout)
                        .lines()
                        .next()
                        .unwrap_or("ollama")
                        .trim()
                        .to_string(),
                );
                break;
            }
        }
    }

    let winget_available = Command::new("winget")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);
    let git_available = Command::new("git")
        .arg("--version")
        .output()
        .map(|o| o.status.success())
        .unwrap_or(false);

    ToolchainSnapshot {
        unreal_found: preferred_unreal
            .as_ref()
            .map(|u| u.is_complete)
            .unwrap_or(false),
        unreal_installs,
        preferred_unreal,
        blender_found: blender_path.is_some(),
        blender_path,
        blender_version,
        cpp_compiler_found,
        cpp_compiler_detail,
        windows_sdk_found,
        windows_sdk_version,
        ollama_binary_found,
        ollama_binary_version,
        winget_available,
        git_available,
    }
}

#[tauri::command]
pub async fn check_ollama_status(endpoint: Option<String>) -> Result<OllamaStatusSnapshot, String> {
    let ep =
        validate_local_ollama_endpoint(endpoint.as_deref().unwrap_or(OLLAMA_DEFAULT_ENDPOINT))?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(2500))
        .build()
        .map_err(|e| e.to_string())?;

    let ver_res = client.get(format!("{}/api/version", ep)).send().await;
    let Ok(resp) = ver_res else {
        return Ok(OllamaStatusSnapshot {
            installed: false,
            running: false,
            endpoint: ep,
            version: None,
            installed_models: vec![],
            active_loaded_model: None,
            error: Some("Ollama daemon unreachable on localhost.".to_string()),
        });
    };

    if !resp.status().is_success() {
        return Ok(OllamaStatusSnapshot {
            installed: false,
            running: false,
            endpoint: ep,
            version: None,
            installed_models: vec![],
            active_loaded_model: None,
            error: Some(format!("Ollama returned HTTP {}", resp.status())),
        });
    }

    let version = resp
        .json::<serde_json::Value>()
        .await
        .ok()
        .and_then(|v| v.get("version").and_then(|s| s.as_str()).map(String::from));

    let installed_models = match client.get(format!("{}/api/tags", ep)).send().await {
        Ok(r) if r.status().is_success() => r
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|v| v.get("models").and_then(|a| a.as_array()).cloned())
            .unwrap_or_default()
            .into_iter()
            .filter_map(|m| m.get("name").and_then(|s| s.as_str()).map(String::from))
            .collect(),
        _ => vec![],
    };

    let active_loaded_model = match client.get(format!("{}/api/ps", ep)).send().await {
        Ok(r) if r.status().is_success() => r
            .json::<serde_json::Value>()
            .await
            .ok()
            .and_then(|v| {
                v.get("models")
                    .and_then(|a| a.as_array())
                    .and_then(|arr| arr.first())
                    .cloned()
            })
            .and_then(|m| m.get("name").and_then(|s| s.as_str()).map(String::from)),
        _ => None,
    };

    Ok(OllamaStatusSnapshot {
        installed: true,
        running: true,
        endpoint: ep,
        version,
        installed_models,
        active_loaded_model,
        error: None,
    })
}

#[tauri::command]
pub async fn ollama_chat(
    endpoint: Option<String>,
    model_tag: String,
    system_prompt: String,
    user_prompt: String,
    format_json: bool,
) -> Result<String, String> {
    let ep =
        validate_local_ollama_endpoint(endpoint.as_deref().unwrap_or(OLLAMA_DEFAULT_ENDPOINT))?;
    let valid_model = validate_model_tag(&model_tag)?;

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;

    let mut payload = serde_json::json!({
        "model": valid_model,
        "stream": false,
        "keep_alive": "5m",
        "options": { "temperature": 0.2, "num_ctx": 8192 },
        "messages": [
            { "role": "system", "content": system_prompt },
            { "role": "user", "content": user_prompt }
        ]
    });
    if format_json {
        payload["format"] = serde_json::Value::String("json".to_string());
    }

    let resp = client
        .post(format!("{}/api/chat", ep))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("Local Ollama chat request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("Ollama HTTP {}", resp.status()));
    }

    let json = resp
        .json::<serde_json::Value>()
        .await
        .map_err(|e| e.to_string())?;
    Ok(json
        .get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_str())
        .unwrap_or("")
        .to_string())
}

#[tauri::command]
pub fn install_winget_package(package_id: String) -> Result<CommandExecutionOutput, String> {
    let allowed_id = validate_winget_package(&package_id)?;
    let output = Command::new("winget")
        .args([
            "install",
            "--id",
            allowed_id,
            "-e",
            "--accept-package-agreements",
            "--accept-source-agreements",
        ])
        .output()
        .map_err(|e| format!("Failed to invoke winget: {}", e))?;

    Ok(CommandExecutionOutput {
        success: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[tauri::command]
pub fn pull_ollama_model(model_tag: String) -> Result<CommandExecutionOutput, String> {
    let valid_tag = validate_model_tag(&model_tag)?;
    let output = Command::new("ollama")
        .args(["pull", &valid_tag])
        .output()
        .map_err(|e| format!("Failed to run ollama pull: {}", e))?;

    Ok(CommandExecutionOutput {
        success: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[tauri::command]
pub fn verify_ollama_model(model_tag: String) -> Result<CommandExecutionOutput, String> {
    let valid_tag = validate_model_tag(&model_tag)?;
    let output = Command::new("ollama")
        .args(["show", &valid_tag])
        .output()
        .map_err(|e| format!("Failed to verify Ollama model: {}", e))?;

    Ok(CommandExecutionOutput {
        success: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[tauri::command]
pub fn unload_ollama_model(model_tag: String) -> Result<CommandExecutionOutput, String> {
    let valid_tag = validate_model_tag(&model_tag)?;
    let output = Command::new("ollama")
        .args(["stop", &valid_tag])
        .output()
        .map_err(|e| format!("Failed to stop Ollama model: {}", e))?;

    Ok(CommandExecutionOutput {
        success: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[tauri::command]
pub fn load_install_state() -> Result<Option<InstallStateRecord>, String> {
    let paths = studio_paths_internal();
    let p = Path::new(&paths.install_state_path);
    if !p.exists() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(p).map_err(|e| e.to_string())?;
    let parsed = serde_json::from_str::<InstallStateRecord>(&raw).map_err(|e| e.to_string())?;
    Ok(Some(parsed))
}

#[tauri::command]
pub fn save_install_state(state: InstallStateRecord) -> Result<(), String> {
    let paths = studio_paths_internal();
    std::fs::create_dir_all(&paths.data_root).map_err(|e| e.to_string())?;
    let content = serde_json::to_string_pretty(&state).map_err(|e| e.to_string())?;
    std::fs::write(&paths.install_state_path, content).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_project_files(
    project_slug: String,
    files: Vec<ProjectFileInput>,
) -> Result<String, String> {
    let safe_slug = validate_project_name(&project_slug.replace('-', "_"))?.to_lowercase();
    let paths = studio_paths_internal();
    let project_root = PathBuf::from(&paths.projects_root).join(&safe_slug);
    std::fs::create_dir_all(&project_root).map_err(|e| e.to_string())?;

    for file in files {
        let dest = ensure_path_inside_project(&project_root, &file.relative_path)?;
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(dest, file.content.as_bytes()).map_err(|e| e.to_string())?;
    }

    Ok(project_root.to_string_lossy().to_string())
}

#[tauri::command]
pub fn create_project_zip_native(
    project_slug: String,
    project_name: String,
) -> Result<String, String> {
    let safe_slug = validate_project_name(&project_slug.replace('-', "_"))?.to_lowercase();
    let safe_name = validate_project_name(&project_name)?;
    let paths = studio_paths_internal();
    let project_root = PathBuf::from(&paths.projects_root).join(&safe_slug);
    if !project_root.is_dir() {
        return Err("Project directory does not exist.".to_string());
    }
    let exports_dir = project_root.join("Exports");
    std::fs::create_dir_all(&exports_dir).map_err(|e| e.to_string())?;
    let zip_path = exports_dir.join(format!("{}-UE5-Project.zip", safe_name));
    let zip_file = std::fs::File::create(&zip_path).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(zip_file);
    let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    fn add_dir(
        zip: &mut ZipWriter<std::fs::File>,
        root: &Path,
        current: &Path,
        prefix: &str,
        options: SimpleFileOptions,
    ) -> Result<(), String> {
        for entry in std::fs::read_dir(current).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if path.file_name().and_then(|n| n.to_str()) == Some("Exports") {
                continue;
            }
            if path.is_dir() {
                add_dir(zip, root, &path, prefix, options)?;
            } else {
                let rel = path
                    .strip_prefix(root)
                    .map_err(|e| e.to_string())?
                    .to_string_lossy()
                    .replace('\\', "/");
                zip.start_file(format!("{}/{}", prefix, rel), options)
                    .map_err(|e| e.to_string())?;
                let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
                zip.write_all(&bytes).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }

    add_dir(&mut zip, &project_root, &project_root, &safe_name, options)?;
    zip.finish().map_err(|e| e.to_string())?;
    Ok(zip_path.to_string_lossy().to_string())
}

#[tauri::command]
pub fn run_unreal_build(
    ubt_path: String,
    project_name: String,
    project_root: String,
) -> Result<CommandExecutionOutput, String> {
    let safe_name = validate_project_name(&project_name)?;
    let ubt = Path::new(&ubt_path);
    let ubt_file = ubt.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !ubt.is_file() || (ubt_file != "UnrealBuildTool.exe" && ubt_file != "UnrealBuildTool.dll") {
        return Err("Invalid UnrealBuildTool executable or DLL path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &format!("{}.uproject", safe_name))?;
    if !uproject.is_file() {
        return Err("Target .uproject file does not exist.".to_string());
    }

    let target = format!("{}Editor", safe_name);
    let proj_arg = format!("-Project={}", uproject.to_string_lossy());
    let output = if ubt_file == "UnrealBuildTool.dll" {
        Command::new("dotnet")
            .args([
                ubt.to_str().ok_or("Invalid UTF-8 UnrealBuildTool path")?,
                &target,
                "Win64",
                "Development",
                &proj_arg,
                "-WaitMutex",
            ])
            .output()
            .map_err(|e| format!("dotnet UnrealBuildTool execution error: {}", e))?
    } else {
        Command::new(ubt)
            .args([&target, "Win64", "Development", &proj_arg, "-WaitMutex"])
            .output()
            .map_err(|e| format!("UnrealBuildTool execution error: {}", e))?
    };

    Ok(CommandExecutionOutput {
        success: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[tauri::command]
pub fn package_win64_project(
    run_uat_path: String,
    project_name: String,
    project_root: String,
) -> Result<CommandExecutionOutput, String> {
    let safe_name = validate_project_name(&project_name)?;
    let uat = Path::new(&run_uat_path);
    if !uat.is_file() || uat.file_name().and_then(|n| n.to_str()) != Some("RunUAT.bat") {
        return Err("Invalid RunUAT.bat path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &format!("{}.uproject", safe_name))?;
    if !uproject.is_file() {
        return Err("Target .uproject file does not exist.".to_string());
    }
    let archive_dir = ensure_path_inside_project(root, "Packaged/Win64")?;
    std::fs::create_dir_all(&archive_dir).map_err(|e| e.to_string())?;

    let uat_str = validate_windows_cmd_arg(uat.to_str().ok_or("Invalid UTF-8 RunUAT.bat path")?)?;
    let proj_arg = validate_windows_cmd_arg(&format!("-project={}", uproject.to_string_lossy()))?;
    let arch_arg = validate_windows_cmd_arg(&format!("-archivedirectory={}", archive_dir.to_string_lossy()))?;

    let output = {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let batch_line = format!(
                "\"\"{}\" BuildCookRun \"{}\" -noP4 -platform=Win64 -clientconfig=Shipping -cook -build -stage -pak -archive \"{}\"\"",
                uat_str, proj_arg, arch_arg
            );
            Command::new("cmd.exe")
                .args(["/d", "/s", "/c"])
                .raw_arg(&batch_line)
                .output()
                .map_err(|e| format!("RunUAT via cmd.exe execution error: {}", e))?
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (&uat_str, &proj_arg, &arch_arg);
            return Err("Win64 RunUAT.bat packaging requires a Windows host.".to_string());
        }
    };

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let mut stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let packaged_exe = find_packaged_win64_exe(&archive_dir, &safe_name);
    let success = output.status.success() && packaged_exe.is_some();
    if output.status.success() && packaged_exe.is_none() {
        stderr.push_str("\nRunUAT exited 0 but no non-empty packaged Win64 .exe was verified inside Packaged/Win64.");
    }

    Ok(CommandExecutionOutput {
        success,
        exit_code: output.status.code().unwrap_or(-1),
        stdout,
        stderr,
    })
}

#[tauri::command]
pub fn run_blender_script(
    blender_path: String,
    project_root: String,
    script_rel_path: String,
    export_rel_dir: String,
) -> Result<CommandExecutionOutput, String> {
    let blender = Path::new(&blender_path);
    let fname = blender
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();
    if fname != "blender.exe" && fname != "blender" {
        return Err("Invalid Blender executable name.".to_string());
    }
    let root = Path::new(&project_root);
    let script = ensure_path_inside_project(root, &script_rel_path)?;
    if !script.is_file() {
        return Err(format!("Blender script not found: {}", script_rel_path));
    }
    let export_dir = ensure_path_inside_project(root, &export_rel_dir)?;
    std::fs::create_dir_all(&export_dir).map_err(|e| e.to_string())?;

    let output = Command::new(blender)
        .args([
            "--background",
            "--python-exit-code",
            "1",
            "--python",
            script.to_str().ok_or("Invalid UTF-8 script path")?,
            "--",
            "--out",
            export_dir.to_str().ok_or("Invalid UTF-8 export path")?,
        ])
        .output()
        .map_err(|e| format!("Blender execution error: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let lower = format!("{}\n{}", stdout, stderr).to_lowercase();
    let py_error = lower.contains("traceback (most recent call last):");

    Ok(CommandExecutionOutput {
        success: output.status.success() && !py_error,
        exit_code: output.status.code().unwrap_or(-1),
        stdout,
        stderr,
    })
}

#[tauri::command]
pub fn run_ue5_python_script(
    editor_cmd_path: String,
    project_root: String,
    uproject_name: String,
    script_rel_path: String,
) -> Result<CommandExecutionOutput, String> {
    let editor = Path::new(&editor_cmd_path);
    if !editor.is_file()
        || editor.file_name().and_then(|n| n.to_str()) != Some("UnrealEditor-Cmd.exe")
    {
        return Err("Invalid UnrealEditor-Cmd.exe path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &uproject_name)?;
    if !uproject.is_file() {
        return Err(format!("Target .uproject not found: {}", uproject_name));
    }
    let script = ensure_path_inside_project(root, &script_rel_path)?;
    if !script.is_file() {
        return Err(format!("UE5 Python script not found: {}", script_rel_path));
    }

    let py_arg = format!(
        "-ExecutePythonScript={}",
        script.to_str().ok_or("Invalid script path")?
    );
    let output = Command::new(editor)
        .args([
            uproject.to_str().ok_or("Invalid uproject path")?,
            &py_arg,
            "-unattended",
            "-nopause",
            "-NullRHI",
            "-Log",
        ])
        .output()
        .map_err(|e| format!("UnrealEditor-Cmd execution error: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let latest_log = read_latest_ue_log(root);
    let combined_lower = format!("{}\n{}\n{}", stdout, stderr, latest_log).to_lowercase();
    let python_error = combined_lower.contains("logpython: error:")
        || combined_lower.contains("traceback (most recent call last):");
    let success = output.status.success() && !python_error;

    Ok(CommandExecutionOutput {
        success,
        exit_code: output.status.code().unwrap_or(-1),
        stdout,
        stderr,
    })
}

#[tauri::command]
pub fn run_ue5_automation_tests(
    editor_cmd_path: String,
    project_root: String,
    project_name: String,
) -> Result<CommandExecutionOutput, String> {
    let safe_name = validate_project_name(&project_name)?;
    let editor = Path::new(&editor_cmd_path);
    if !editor.is_file()
        || editor.file_name().and_then(|n| n.to_str()) != Some("UnrealEditor-Cmd.exe")
    {
        return Err("Invalid UnrealEditor-Cmd.exe path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &format!("{}.uproject", safe_name))?;
    if !uproject.is_file() {
        return Err("Target .uproject file does not exist.".to_string());
    }
    let exec_cmd = format!("-ExecCmds=Automation RunTests {}; Quit", safe_name);
    let output = Command::new(editor)
        .args([
            uproject.to_str().ok_or("Invalid uproject path")?,
            &exec_cmd,
            "-unattended",
            "-nopause",
            "-NullRHI",
            "-Log",
        ])
        .output()
        .map_err(|e| format!("UnrealEditor-Cmd automation error: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let mut stderr = String::from_utf8_lossy(&output.stderr).to_string();
    let latest_log = read_latest_ue_log(root);
    let lower = format!("{}\n{}\n{}", stdout, stderr, latest_log).to_lowercase();
    let failed_marker = lower.contains("test failed") || lower.contains("result={fail}");
    let executed_evidence =
        lower.contains("test completed") || lower.contains("result={success}");
    if output.status.success() && !executed_evidence {
        stderr.push_str("\nNo positive UE5 automation test completion marker found in output/logs.");
    }

    Ok(CommandExecutionOutput {
        success: output.status.success() && !failed_marker && executed_evidence,
        exit_code: output.status.code().unwrap_or(-1),
        stdout,
        stderr,
    })
}

#[tauri::command]
pub fn verify_exported_assets(
    project_root: String,
    rel_dir: String,
) -> Result<Vec<ExportedAssetInfo>, String> {
    let root = Path::new(&project_root);
    let dir = ensure_path_inside_project(root, &rel_dir)?;
    if !dir.is_dir() {
        return Ok(Vec::new());
    }

    let mut imported_names = std::collections::HashSet::new();
    let manifest_path = dir.join("import_manifest.json");
    if let Ok(raw) = std::fs::read_to_string(&manifest_path) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(arr) = val.get("importedAssets").and_then(|v| v.as_array()) {
                for item in arr {
                    let ok = item
                        .get("imported")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(false);
                    if ok {
                        if let Some(fname) = item.get("file").and_then(|v| v.as_str()) {
                            imported_names.insert(fname.to_lowercase());
                        }
                    }
                }
            }
        }
    }

    let mut results = Vec::new();
    let canonical_root = std::fs::canonicalize(root).map_err(|e| e.to_string())?;
    for entry in std::fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let ext = p
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase();
        if ext != "fbx" && ext != "gltf" && ext != "glb" {
            continue;
        }
        let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
        let file_name = entry.file_name().to_string_lossy().to_string();
        let rel = p
            .strip_prefix(&canonical_root)
            .unwrap_or(&p)
            .to_string_lossy()
            .replace('\\', "/");
        results.push(ExportedAssetInfo {
            imported_into_ue5: imported_names.contains(&file_name.to_lowercase()),
            file_name,
            relative_path: rel,
            size_bytes,
            non_empty: size_bytes > 0,
        });
    }
    results.sort_by(|a, b| a.file_name.cmp(&b.file_name));
    Ok(results)
}

#[tauri::command]
pub fn launch_ue5_project(
    editor_path: String,
    project_root: String,
    uproject_name: String,
) -> Result<bool, String> {
    let editor = Path::new(&editor_path);
    if !editor.is_file() || editor.file_name().and_then(|n| n.to_str()) != Some("UnrealEditor.exe")
    {
        return Err("Invalid UnrealEditor.exe path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &uproject_name)?;
    if !uproject.is_file() {
        return Err(format!("Target .uproject not found: {}", uproject_name));
    }

    Command::new(editor)
        .arg(uproject)
        .spawn()
        .map_err(|e| format!("Failed to launch Unreal Editor: {}", e))?;
    Ok(true)
}

fn sha256_file_hex(path: &Path) -> Result<String, String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    hasher.update(&bytes);
    Ok(hex::encode(hasher.finalize()))
}

fn classify_vault_kind(ext: &str) -> Option<&'static str> {
    match ext {
        ".uasset" => Some("uasset"),
        ".fbx" | ".glb" | ".gltf" | ".obj" => Some("mesh"),
        ".hdr" | ".exr" => Some("hdri"),
        ".png" | ".jpg" | ".jpeg" | ".tga" => Some("texture"),
        ".wav" | ".ogg" | ".mp3" => Some("audio"),
        _ => None,
    }
}

fn infer_texture_role_rust(file_name: &str) -> &'static str {
    let lower = file_name.to_ascii_lowercase();
    if lower.contains("albedo") || lower.contains("basecolor") || lower.contains("_diff") || lower.contains("_col") {
        "albedo"
    } else if lower.contains("normal") || lower.contains("nor_gl") || lower.contains("nor_dx") {
        "normal"
    } else if lower.contains("roughness") || lower.contains("_rough") {
        "roughness"
    } else if lower.contains("metallic") || lower.contains("_metal") {
        "metallic"
    } else if lower.contains("_orm") || lower.contains("_arm") {
        "orm"
    } else {
        "unknown"
    }
}

fn strip_texture_suffix_rust(stem: &str) -> String {
    let suffixes = [
        "_Albedo",
        "_BaseColor",
        "_diff",
        "_col",
        "_Normal",
        "_nor_gl",
        "_nor_dx",
        "_Roughness",
        "_rough",
        "_Metallic",
        "_metal",
        "_ORM",
        "_arm",
    ];
    let lower = stem.to_ascii_lowercase();
    for s in suffixes {
        if let Some(pos) = lower.rfind(&s.to_ascii_lowercase()) {
            return stem[..pos].to_string();
        }
    }
    stem.to_string()
}

fn build_vault_manifest_sync() -> Result<AssetVaultManifestRust, String> {
    let vault_root = asset_vault_root_dir();
    std::fs::create_dir_all(&vault_root).map_err(|e| e.to_string())?;
    let subdirs = [
        "vehicles",
        "environments",
        "props",
        "textures",
        "hdri",
        "audio",
        "cache",
        "generated",
    ];
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    for sub in subdirs {
        std::fs::create_dir_all(vault_root.join(sub)).map_err(|e| e.to_string())?;
        counts.insert(sub.to_string(), 0);
    }

    let mut entries: Vec<VaultAssetEntryRust> = Vec::new();
    fn walk_vault(
        vault_root: &Path,
        category: &str,
        dir: &Path,
        entries: &mut Vec<VaultAssetEntryRust>,
        counts: &mut BTreeMap<String, usize>,
    ) -> Result<(), String> {
        if let Ok(meta) = std::fs::symlink_metadata(dir) {
            if meta.file_type().is_symlink() {
                return Ok(());
            }
        }
        let Ok(read_dir) = std::fs::read_dir(dir) else {
            return Ok(());
        };
        for item in read_dir.flatten() {
            let path = item.path();
            let Ok(meta) = std::fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                walk_vault(vault_root, category, &path, entries, counts)?;
                continue;
            }
            if !meta.is_file() || meta.len() == 0 {
                continue;
            }
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| format!(".{}", e.to_ascii_lowercase()))
                .unwrap_or_default();
            let Some(kind) = classify_vault_kind(&ext) else {
                continue;
            };
            let file_name = item.file_name().to_string_lossy().to_string();
            let rel_path = path
                .strip_prefix(vault_root)
                .unwrap_or(&path)
                .to_string_lossy()
                .replace('\\', "/");
            let source = if rel_path.contains("/polyhaven/") || rel_path.starts_with("cache/polyhaven/") {
                "polyhaven"
            } else if category == "generated" {
                "external_3d"
            } else {
                "local_vault"
            };
            let license = match source {
                "polyhaven" => "CC0",
                "external_3d" => "GENERATED_LOCAL",
                _ => "USER_SUPPLIED",
            };
            let base = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("asset");
            let tags: Vec<String> = base
                .to_ascii_lowercase()
                .split(|c: char| !c.is_ascii_alphanumeric())
                .filter(|s| s.len() >= 2)
                .map(String::from)
                .collect();
            let sha256 = sha256_file_hex(&path).unwrap_or_default();
            let id_raw = format!("{}_{}", category, base);
            let id: String = id_raw
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' })
                .collect();
            let texture_role = if kind == "texture" {
                Some(infer_texture_role_rust(&file_name).to_string())
            } else {
                None
            };

            entries.push(VaultAssetEntryRust {
                id,
                file_name,
                relative_path: rel_path,
                absolute_path: path.to_string_lossy().to_string(),
                category: category.to_string(),
                kind: kind.to_string(),
                extension: ext,
                size_bytes: meta.len(),
                sha256,
                source: source.to_string(),
                license: license.to_string(),
                tags,
                texture_role,
            });
            *counts.entry(category.to_string()).or_insert(0) += 1;
        }
        Ok(())
    }

    for sub in subdirs {
        walk_vault(&vault_root, sub, &vault_root.join(sub), &mut entries, &mut counts)?;
    }
    entries.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));

    let mut pbr_map: BTreeMap<String, PbrTextureSetRust> = BTreeMap::new();
    for entry in &entries {
        if entry.kind != "texture" {
            continue;
        }
        let stem_raw = Path::new(&entry.file_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("");
        let set_name = strip_texture_suffix_rust(stem_raw);
        if set_name.is_empty() {
            continue;
        }
        let pbr = pbr_map.entry(set_name.clone()).or_insert_with(|| PbrTextureSetRust {
            set_name,
            albedo_path: None,
            normal_path: None,
            roughness_path: None,
            metallic_path: None,
            orm_path: None,
        });
        match entry.texture_role.as_deref() {
            Some("albedo") => pbr.albedo_path = Some(entry.absolute_path.clone()),
            Some("normal") => pbr.normal_path = Some(entry.absolute_path.clone()),
            Some("roughness") => pbr.roughness_path = Some(entry.absolute_path.clone()),
            Some("metallic") => pbr.metallic_path = Some(entry.absolute_path.clone()),
            Some("orm") => pbr.orm_path = Some(entry.absolute_path.clone()),
            _ => {}
        }
    }

    let scanned_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| format!("{}", d.as_secs()))
        .unwrap_or_else(|_| "0".to_string());

    let manifest = AssetVaultManifestRust {
        schema_version: "1.0".to_string(),
        vault_root: vault_root.to_string_lossy().to_string(),
        scanned_at,
        entries,
        pbr_sets: pbr_map.into_values().collect(),
        counts_by_category: counts,
    };

    let manifest_dest = ensure_vault_path_safe(&vault_root, "vault_manifest.json")?;
    let json_text = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;
    let tmp_path = vault_root.join("vault_manifest.json.tmp");
    std::fs::write(&tmp_path, json_text.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp_path, &manifest_dest).map_err(|e| e.to_string())?;
    Ok(manifest)
}

#[tauri::command]
pub fn scan_asset_vault() -> Result<AssetVaultManifestRust, String> {
    build_vault_manifest_sync()
}

async fn download_polyhaven_file_to_vault(
    app: &tauri::AppHandle,
    rel_out: &str,
    asset_name: &str,
    category: &str,
    kind: &str,
    file_url: &str,
) -> Result<VaultAssetEntryRust, String> {
    let valid_url = validate_polyhaven_https_url(file_url)?;
    let vault_root = asset_vault_root_dir();
    let dest_abs = ensure_vault_path_safe(&vault_root, rel_out)?;

    if let Ok(meta) = std::fs::metadata(&dest_abs) {
        if meta.is_file() && meta.len() > 0 {
            let _ = app.emit(
                "polyhaven-download-progress",
                PolyHavenDownloadProgress {
                    bytes_downloaded: meta.len(),
                    total_bytes: Some(meta.len()),
                    asset_name: asset_name.to_string(),
                    percent: 100,
                    status: "cached".to_string(),
                },
            );
            let ext = dest_abs
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| format!(".{}", e.to_ascii_lowercase()))
                .unwrap_or_default();
            let sha256 = sha256_file_hex(&dest_abs)?;
            return Ok(VaultAssetEntryRust {
                id: format!("ph_{}", asset_name),
                file_name: dest_abs
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(asset_name)
                    .to_string(),
                relative_path: rel_out.replace('\\', "/"),
                absolute_path: dest_abs.to_string_lossy().to_string(),
                category: category.to_string(),
                kind: kind.to_string(),
                extension: ext,
                size_bytes: meta.len(),
                sha256,
                source: "polyhaven".to_string(),
                license: "CC0".to_string(),
                tags: vec!["polyhaven".to_string(), "cc0".to_string()],
                texture_role: if kind == "texture" {
                    Some(infer_texture_role_rust(asset_name).to_string())
                } else {
                    None
                },
            });
        }
    }

    if let Some(parent) = dest_abs.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .user_agent(POLY_HAVEN_USER_AGENT)
        .build()
        .map_err(|e| e.to_string())?;

    let mut last_err = String::new();
    let part_path = PathBuf::from(format!("{}.part", dest_abs.display()));

    for _attempt in 0..2 {
        match client.get(&valid_url).send().await {
            Ok(mut resp) => {
                if !resp.status().is_success() {
                    last_err = format!("Poly Haven HTTP {}", resp.status());
                    continue;
                }
                let total_bytes = resp.content_length();
                if let Some(total) = total_bytes {
                    if total > MAX_POLYHAVEN_DOWNLOAD_BYTES {
                        return Err(format!(
                            "Poly Haven file {} exceeds max allowed cap ({} bytes).",
                            asset_name, total
                        ));
                    }
                }
                let mut file = std::fs::File::create(&part_path).map_err(|e| e.to_string())?;
                let mut downloaded: u64 = 0;
                let mut hasher = Sha256::new();

                while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
                    downloaded += chunk.len() as u64;
                    if downloaded > MAX_POLYHAVEN_DOWNLOAD_BYTES {
                        let _ = std::fs::remove_file(&part_path);
                        return Err(format!(
                            "Poly Haven stream {} exceeded {} byte limit.",
                            asset_name, MAX_POLYHAVEN_DOWNLOAD_BYTES
                        ));
                    }
                    file.write_all(&chunk).map_err(|e| e.to_string())?;
                    hasher.update(&chunk);
                    let pct = total_bytes
                        .filter(|t| *t > 0)
                        .map(|t| ((downloaded.saturating_mul(100)) / t).min(99) as u32)
                        .unwrap_or(50);
                    let _ = app.emit(
                        "polyhaven-download-progress",
                        PolyHavenDownloadProgress {
                            bytes_downloaded: downloaded,
                            total_bytes,
                            asset_name: asset_name.to_string(),
                            percent: pct,
                            status: "downloading".to_string(),
                        },
                    );
                }

                if downloaded == 0 {
                    let _ = std::fs::remove_file(&part_path);
                    last_err = "Poly Haven returned empty 0-byte payload.".to_string();
                    continue;
                }
                file.flush().map_err(|e| e.to_string())?;
                drop(file);
                std::fs::rename(&part_path, &dest_abs).map_err(|e| e.to_string())?;

                let sha256 = hex::encode(hasher.finalize());
                let _ = app.emit(
                    "polyhaven-download-progress",
                    PolyHavenDownloadProgress {
                        bytes_downloaded: downloaded,
                        total_bytes: Some(downloaded),
                        asset_name: asset_name.to_string(),
                        percent: 100,
                        status: "completed".to_string(),
                    },
                );

                let ext = dest_abs
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| format!(".{}", e.to_ascii_lowercase()))
                    .unwrap_or_default();
                return Ok(VaultAssetEntryRust {
                    id: format!("ph_{}", asset_name),
                    file_name: dest_abs
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or(asset_name)
                        .to_string(),
                    relative_path: rel_out.replace('\\', "/"),
                    absolute_path: dest_abs.to_string_lossy().to_string(),
                    category: category.to_string(),
                    kind: kind.to_string(),
                    extension: ext,
                    size_bytes: downloaded,
                    sha256,
                    source: "polyhaven".to_string(),
                    license: "CC0".to_string(),
                    tags: vec!["polyhaven".to_string(), "cc0".to_string()],
                    texture_role: if kind == "texture" {
                        Some(infer_texture_role_rust(asset_name).to_string())
                    } else {
                        None
                    },
                });
            }
            Err(e) => {
                last_err = e.to_string();
            }
        }
    }

    let _ = app.emit(
        "polyhaven-download-progress",
        PolyHavenDownloadProgress {
            bytes_downloaded: 0,
            total_bytes: None,
            asset_name: asset_name.to_string(),
            percent: 0,
            status: "failed".to_string(),
        },
    );
    Err(format!("Poly Haven download error for {}: {}", asset_name, last_err))
}

fn find_first_https_url_in_json(val: &serde_json::Value, exts: &[&str]) -> Option<(String, String)> {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(url) = map.get("url").and_then(|u| u.as_str()) {
                if url.starts_with("https://") {
                    let lower = url.to_ascii_lowercase();
                    for ext in exts {
                        if lower.ends_with(ext) {
                            return Some((url.to_string(), (*ext).to_string()));
                        }
                    }
                }
            }
            for child in map.values() {
                if let Some(found) = find_first_https_url_in_json(child, exts) {
                    return Some(found);
                }
            }
            None
        }
        serde_json::Value::Array(arr) => {
            for child in arr {
                if let Some(found) = find_first_https_url_in_json(child, exts) {
                    return Some(found);
                }
            }
            None
        }
        _ => None,
    }
}

#[tauri::command]
pub async fn download_polyhaven_asset(
    app: tauri::AppHandle,
    asset_id: String,
    category: String,
    file_url: String,
    file_name: String,
) -> Result<VaultAssetEntryRust, String> {
    let valid_cat = match category.as_str() {
        "textures" | "hdri" | "vehicles" | "environments" | "props" | "cache" => category.as_str(),
        _ => return Err(format!("Unsupported asset vault category: {}", category)),
    };
    let clean_name = file_name
        .replace(['\\', '/'], "_")
        .trim()
        .to_string();
    if clean_name.is_empty() || clean_name.contains("..") {
        return Err("Invalid Poly Haven target file name.".to_string());
    }
    let rel_out = format!("cache/polyhaven/{}/{}_{}", valid_cat, asset_id, clean_name);
    let kind = if valid_cat == "hdri" {
        "hdri"
    } else if valid_cat == "textures" {
        "texture"
    } else {
        "mesh"
    };
    download_polyhaven_file_to_vault(&app, &rel_out, &clean_name, "cache", kind, &file_url).await
}

#[tauri::command]
pub async fn download_polyhaven_starter_pack(
    app: tauri::AppHandle,
) -> Result<AssetVaultManifestRust, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent(POLY_HAVEN_USER_AGENT)
        .build()
        .map_err(|e| e.to_string())?;

    // 1. Download 2K Asphalt & Rock PBR texture sets (CC0, zero API key required)
    for tex_id in ["asphalt_02", "rock_face_03"] {
        let meta_url = validate_polyhaven_https_url(&format!("https://api.polyhaven.com/files/{}", tex_id))?;
        let Ok(resp) = client.get(&meta_url).send().await else {
            continue;
        };
        let Ok(tree) = resp.json::<serde_json::Value>().await else {
            continue;
        };
        let channels = [
            (&["Diffuse", "diff", "col", "Albedo"][..], "Albedo"),
            (&["nor_gl", "nor_dx", "Normal"][..], "Normal"),
            (&["Rough", "roughness"][..], "Roughness"),
            (&["arm", "ARM"][..], "ORM"),
        ];
        for (keys, suffix) in channels {
            for k in keys {
                if let Some(node) = tree.get(*k) {
                    let res_node = node.get("2k").or_else(|| node.get("1k")).unwrap_or(node);
                    if let Some((url, ext)) = find_first_https_url_in_json(res_node, &[".png", ".jpg"]) {
                        let fname = format!("{}_{}{}", tex_id, suffix, ext);
                        let rel = format!("cache/polyhaven/textures/{}", fname);
                        let _ = download_polyhaven_file_to_vault(
                            &app,
                            &rel,
                            &fname,
                            "cache",
                            "texture",
                            &url,
                        )
                        .await;
                        break;
                    }
                }
            }
        }
    }

    // 2. Download 2K Daytime Sky HDRI (CC0, zero API key required)
    let hdri_id = "kloofendal_48d_partly_cloudy_puresky";
    if let Ok(meta_url) = validate_polyhaven_https_url(&format!("https://api.polyhaven.com/files/{}", hdri_id)) {
        if let Ok(resp) = client.get(&meta_url).send().await {
            if let Ok(tree) = resp.json::<serde_json::Value>().await {
                let hdri_root = tree
                    .get("hdri")
                    .and_then(|h| h.get("2k").or_else(|| h.get("1k")))
                    .unwrap_or(&tree);
                if let Some((url, ext)) = find_first_https_url_in_json(hdri_root, &[".hdr", ".exr"]) {
                    let fname = format!("{}_2k{}", hdri_id, ext);
                    let rel = format!("cache/polyhaven/hdri/{}", fname);
                    let _ = download_polyhaven_file_to_vault(
                        &app,
                        &rel,
                        &fname,
                        "cache",
                        "hdri",
                        &url,
                    )
                    .await;
                }
            }
        }
    }

    build_vault_manifest_sync()
}

#[tauri::command]
pub fn load_job_state() -> Result<JobStateStore, String> {
    let path = job_state_file_path();
    let mut store = read_job_state_from_path(&path);
    let mut changed = false;
    for job in &mut store.jobs {
        if job.status == "running" || job.status == "queued" {
            job.status = "interrupted".to_string();
            changed = true;
        }
    }
    if changed {
        let _ = save_job_state(store.clone());
    }
    Ok(store)
}

#[tauri::command]
pub fn save_job_state(store: JobStateStore) -> Result<(), String> {
    let path = job_state_file_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json_text = serde_json::to_string_pretty(&store).map_err(|e| e.to_string())?;
    let tmp = PathBuf::from(format!("{}.tmp", path.display()));
    std::fs::write(&tmp, json_text.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_active_background_jobs(
    state: tauri::State<'_, ActiveJobTracker>,
    count: usize,
) -> Result<usize, String> {
    let mut guard = state
        .0
        .lock()
        .map_err(|_| "Failed to lock ActiveJobTracker.".to_string())?;
    *guard = count;
    Ok(*guard)
}

#[tauri::command]
pub fn list_saved_projects() -> Result<Vec<serde_json::Value>, String> {
    let paths = studio_paths_internal();
    let root = PathBuf::from(&paths.projects_root);
    if !root.is_dir() {
        return Ok(Vec::new());
    }
    let mut list: Vec<serde_json::Value> = Vec::new();
    for entry in std::fs::read_dir(&root).map_err(|e| e.to_string())?.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let meta_path = dir.join("project.meta.json");
        if !meta_path.is_file() {
            continue;
        }
        let Ok(raw_meta) = std::fs::read_to_string(&meta_path) else {
            continue;
        };
        let Ok(mut record) = serde_json::from_str::<serde_json::Value>(&raw_meta) else {
            continue;
        };
        if let Ok(raw_trace) = std::fs::read_to_string(dir.join("pipeline_state.json")) {
            if let Ok(trace) = serde_json::from_str::<serde_json::Value>(&raw_trace) {
                record["trace"] = trace;
            }
        }
        if let Ok(raw_acc) = std::fs::read_to_string(dir.join("acceptance_report.json")) {
            if let Ok(acc) = serde_json::from_str::<serde_json::Value>(&raw_acc) {
                record["acceptanceReport"] = acc;
            }
        }
        list.push(record);
    }
    list.sort_by(|a, b| {
        let ta = a.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        let tb = b.get("updatedAt").and_then(|v| v.as_str()).unwrap_or("");
        tb.cmp(ta)
    });
    Ok(list)
}

#[tauri::command]
pub fn delete_saved_project(project_slug: String) -> Result<bool, String> {
    let safe_slug = validate_project_name(&project_slug.replace('-', "_"))?.to_lowercase();
    let paths = studio_paths_internal();
    let projects_root = PathBuf::from(&paths.projects_root);
    let target = ensure_path_inside_project(&projects_root, &safe_slug)?;
    if !target.exists() {
        return Ok(false);
    }
    std::fs::remove_dir_all(&target).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
pub fn open_folder_in_explorer(target_path: String) -> Result<bool, String> {
    let paths = studio_paths_internal();
    let home_root = gameforge_home_dir();
    let vault_root = asset_vault_root_dir();

    let resolved_target = if target_path.trim().eq_ignore_ascii_case("vault") {
        std::fs::create_dir_all(&vault_root).map_err(|e| e.to_string())?;
        vault_root
    } else if target_path.trim().eq_ignore_ascii_case("projects") {
        let p = PathBuf::from(&paths.projects_root);
        std::fs::create_dir_all(&p).map_err(|e| e.to_string())?;
        p
    } else {
        PathBuf::from(target_path.trim())
    };

    if !resolved_target.is_dir() {
        return Err("Target directory does not exist.".to_string());
    }
    let canonical = std::fs::canonicalize(&resolved_target).map_err(|e| e.to_string())?;
    let allowed_roots = [
        std::fs::canonicalize(&paths.data_root).ok(),
        std::fs::canonicalize(&home_root).ok(),
    ];
    let is_allowed = allowed_roots
        .into_iter()
        .flatten()
        .any(|root| canonical.starts_with(&root));
    if !is_allowed {
        return Err("Security policy: can only open directories inside GameForgeAI workspace or ~/.GameForgeAI.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        Command::new("explorer.exe")
            .arg(&canonical)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&canonical)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&canonical)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(true)
}

#[tauri::command]
pub fn launch_epic_launcher() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("cmd")
            .args(["/C", "start", "", "com.epicgames.launcher://"])
            .spawn()
            .map_err(|e| format!("Failed to launch Epic Games Launcher: {}", e))?;
        return Ok(true);
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}
