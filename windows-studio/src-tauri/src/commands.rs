use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use sysinfo::{Disks, System};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

use crate::{
    classify_hardware_profile, ensure_path_inside_project, find_packaged_win64_exe,
    infer_gpu_vendor, inspect_ue_root, parse_launcher_installed_dat, studio_paths_internal,
    validate_local_ollama_endpoint, validate_model_tag, validate_project_name,
    validate_windows_cmd_arg, validate_winget_package, CommandExecutionOutput, ExportedAssetInfo,
    InstallStateRecord, OllamaStatusSnapshot, ProjectFileInput, StudioPaths, ToolchainSnapshot,
    UnrealInstallation, WindowsHardwareSnapshot, OLLAMA_DEFAULT_ENDPOINT,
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
    let vault_root = PathBuf::from(&paths.data_root).join("asset_vault");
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
