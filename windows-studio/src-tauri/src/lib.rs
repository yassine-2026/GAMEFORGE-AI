use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use sysinfo::{Disks, System};
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

const OLLAMA_DEFAULT_ENDPOINT: &str = "http://127.0.0.1:11434";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum HardwareProfileTier {
    Economy,
    Standard,
    Workstation,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WindowsHardwareSnapshot {
    pub os_name: String,
    pub os_version: String,
    pub os_arch: String,
    pub is_windows: bool,
    pub cpu_brand: String,
    pub cpu_cores: usize,
    pub total_ram_gb: f64,
    pub available_ram_gb: f64,
    pub disk_free_gb: f64,
    pub disk_total_gb: f64,
    pub gpu_info: String,
    pub gpu_vendor: String,
    pub vram_gb: f64,
    pub cuda_supported: bool,
    pub tier: HardwareProfileTier,
    pub profile_label: String, // "LIMITED" | "STANDARD" | "ADVANCED"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnrealInstallation {
    pub version: String,
    pub root_path: String,
    pub ubt_path: Option<String>,
    pub editor_path: Option<String>,
    pub editor_cmd_path: Option<String>,
    pub run_uat_path: Option<String>,
    pub is_complete: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ToolchainSnapshot {
    pub unreal_found: bool,
    pub unreal_installs: Vec<UnrealInstallation>,
    pub preferred_unreal: Option<UnrealInstallation>,
    pub blender_found: bool,
    pub blender_path: Option<String>,
    pub blender_version: Option<String>,
    pub cpp_compiler_found: bool,
    pub cpp_compiler_detail: String,
    pub winget_available: bool,
    pub git_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OllamaStatusSnapshot {
    pub installed: bool,
    pub running: bool,
    pub endpoint: String,
    pub version: Option<String>,
    pub installed_models: Vec<String>,
    pub active_loaded_model: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandExecutionOutput {
    pub success: bool,
    pub exit_code: i32,
    pub stdout: String,
    pub stderr: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectFileInput {
    pub relative_path: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StudioPaths {
    pub data_root: String,
    pub projects_root: String,
    pub models_root: String,
    pub install_state_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalizedText {
    pub ar: String,
    pub en: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallerStageResult {
    pub id: u32,
    pub key: String,
    pub title: LocalizedText,
    pub status: String,
    pub progress_percent: u32,
    pub detail: String,
    pub size_required_gb: Option<f64>,
    pub error_reason: Option<String>,
    pub can_retry: bool,
    pub timestamp: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallStateRecord {
    pub schema_version: String,
    pub last_checked_at: String,
    pub all_critical_ready: bool,
    pub requires_license_approval: bool,
    pub license_notice: Option<LocalizedText>,
    pub stages: Vec<InstallerStageResult>,
    pub summary: String,
}

/// Rejects any relative path containing parent traversal (`..`), root prefixes, or null bytes.
pub fn validate_relative_path(rel: &str) -> Result<PathBuf, String> {
    if rel.trim().is_empty() || rel.contains('\0') {
        return Err("Invalid empty or null-byte path.".to_string());
    }
    let normalized_str = rel.replace('\\', "/");
    let candidate = Path::new(&normalized_str);
    if candidate.is_absolute() {
        return Err(format!("Absolute path rejected: {}", rel));
    }
    let mut clean = PathBuf::new();
    for comp in candidate.components() {
        match comp {
            Component::Normal(part) => {
                let s = part.to_string_lossy();
                if s.contains(':') {
                    return Err(format!("Drive prefix rejected in relative path: {}", rel));
                }
                clean.push(part);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Security violation: path traversal rejected ({})", rel));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("Resolved relative path is empty.".to_string());
    }
    Ok(clean)
}

/// Strictly ensures a path resolves inside `base_root`, even when the file does not exist yet.
pub fn ensure_path_inside_project(project_root: &Path, target_rel: &str) -> Result<PathBuf, String> {
    let clean_rel = validate_relative_path(target_rel)?;
    let canonical_root = std::fs::canonicalize(project_root)
        .map_err(|e| format!("Invalid project root: {}", e))?;
    let candidate = canonical_root.join(&clean_rel);
    if candidate.exists() {
        let canonical_target = std::fs::canonicalize(&candidate)
            .map_err(|e| format!("Invalid target path: {}", e))?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err("Security violation: resolved symlink escapes project directory.".to_string());
        }
        return Ok(canonical_target);
    }
    if !candidate.starts_with(&canonical_root) {
        return Err("Security violation: path escapes project directory.".to_string());
    }
    Ok(candidate)
}

/// Validates Unreal project/module names (ASCII identifier starting with a letter).
pub fn validate_project_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    let valid_len = (3..=64).contains(&trimmed.len());
    let mut chars = trimmed.chars();
    let first_ok = chars.next().map(|c| c.is_ascii_alphabetic()).unwrap_or(false);
    let rest_ok = chars.all(|c| c.is_ascii_alphanumeric() || c == '_');
    if !valid_len || !first_ok || !rest_ok {
        return Err(format!(
            "Invalid project identifier '{}'. Use 3-64 ASCII letters/digits/underscore starting with a letter.",
            name
        ));
    }
    Ok(trimmed.to_string())
}

/// Validates local Ollama model tags against verified open-source Qwen families & safe characters.
pub fn validate_model_tag(model_tag: &str) -> Result<String, String> {
    let trimmed = model_tag.trim();
    let allowed_prefixes = ["qwen2.5:", "qwen2.5-coder:"];
    if !allowed_prefixes.iter().any(|p| trimmed.starts_with(p)) {
        return Err(format!("Blocked unverified model tag: {}", trimmed));
    }
    if trimmed.len() > 80
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | ':' | '-' | '_'))
    {
        return Err(format!("Invalid characters in model tag: {}", trimmed));
    }
    Ok(trimmed.to_string())
}

pub fn validate_winget_package(package_id: &str) -> Result<&'static str, String> {
    match package_id {
        "Ollama.Ollama" => Ok("Ollama.Ollama"),
        "BlenderFoundation.Blender" => Ok("BlenderFoundation.Blender"),
        "Microsoft.VisualStudio.2022.BuildTools" => Ok("Microsoft.VisualStudio.2022.BuildTools"),
        "EpicGames.EpicGamesLauncher" => Ok("EpicGames.EpicGamesLauncher"),
        "Git.Git" => Ok("Git.Git"),
        _ => Err(format!("Blocked unapproved winget package: {}", package_id)),
    }
}

pub fn validate_local_ollama_endpoint(endpoint: &str) -> Result<String, String> {
    let trimmed = endpoint.trim().trim_end_matches('/');
    let is_local = trimmed == "http://127.0.0.1:11434"
        || trimmed == "http://localhost:11434"
        || trimmed.starts_with("http://127.0.0.1:")
        || trimmed.starts_with("http://localhost:");
    if !is_local {
        return Err("Security policy: GAMEFORGE AI only connects to local Ollama endpoints (127.0.0.1 / localhost).".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn classify_hardware_profile(ram_gb: f64, vram_gb: f64) -> (HardwareProfileTier, &'static str) {
    if ram_gb >= 24.0 && vram_gb >= 10.0 {
        (HardwareProfileTier::Workstation, "ADVANCED")
    } else if ram_gb >= 12.0 && vram_gb >= 6.0 {
        (HardwareProfileTier::Standard, "STANDARD")
    } else {
        (HardwareProfileTier::Economy, "LIMITED")
    }
}

fn infer_gpu_vendor(name: &str) -> &'static str {
    let lower = name.to_lowercase();
    if lower.contains("nvidia")
        || lower.contains("geforce")
        || lower.contains("rtx")
        || lower.contains("gtx")
        || lower.contains("quadro")
    {
        "NVIDIA"
    } else if lower.contains("amd") || lower.contains("radeon") {
        "AMD"
    } else if lower.contains("intel")
        || lower.contains("uhd")
        || lower.contains("iris")
        || lower.contains("arc")
    {
        "Intel"
    } else {
        "Unknown"
    }
}

fn studio_paths_internal() -> StudioPaths {
    let base = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("GameForgeAI");
    let projects_root = base.join("projects");
    let models_root = base.join("models");
    let install_state_path = base.join("install_state.json");
    StudioPaths {
        data_root: base.to_string_lossy().to_string(),
        projects_root: projects_root.to_string_lossy().to_string(),
        models_root: models_root.to_string_lossy().to_string(),
        install_state_path: install_state_path.to_string_lossy().to_string(),
    }
}

#[tauri::command]
pub fn get_studio_paths() -> Result<StudioPaths, String> {
    let paths = studio_paths_internal();
    std::fs::create_dir_all(&paths.data_root).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&paths.projects_root).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&paths.models_root).map_err(|e| e.to_string())?;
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
        .args(["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"])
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
    let total_ram_gb = (((sys.total_memory() as f64) / 1024.0 / 1024.0 / 1024.0) * 10.0).round() / 10.0;
    let available_ram_gb = (((sys.available_memory() as f64) / 1024.0 / 1024.0 / 1024.0) * 10.0).round() / 10.0;
    let disk_free_gb = (((disk_free_bytes as f64) / 1024.0 / 1024.0 / 1024.0) * 10.0).round() / 10.0;
    let disk_total_gb = (((disk_total_bytes as f64) / 1024.0 / 1024.0 / 1024.0) * 10.0).round() / 10.0;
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

fn inspect_ue_root(version: String, root: PathBuf) -> Option<UnrealInstallation> {
    if !root.is_dir() {
        return None;
    }
    let ubt_win = root.join("Engine/Binaries/DotNET/UnrealBuildTool/UnrealBuildTool.exe");
    let ubt_dll = root.join("Engine/Binaries/DotNET/UnrealBuildTool/UnrealBuildTool.dll");
    let editor_win = root.join("Engine/Binaries/Win64/UnrealEditor.exe");
    let editor_cmd_win = root.join("Engine/Binaries/Win64/UnrealEditor-Cmd.exe");
    let run_uat_win = root.join("Engine/Build/BatchFiles/RunUAT.bat");

    let ubt_path = if ubt_win.exists() {
        Some(ubt_win.to_string_lossy().to_string())
    } else if ubt_dll.exists() {
        Some(ubt_dll.to_string_lossy().to_string())
    } else {
        None
    };

    let editor_path = editor_win.exists().then(|| editor_win.to_string_lossy().to_string());
    let editor_cmd_path = editor_cmd_win.exists().then(|| editor_cmd_win.to_string_lossy().to_string());
    let run_uat_path = run_uat_win.exists().then(|| run_uat_win.to_string_lossy().to_string());
    let is_complete = ubt_path.is_some() && editor_cmd_path.is_some();

    if ubt_path.is_none() && editor_path.is_none() {
        return None;
    }

    Some(UnrealInstallation {
        version,
        root_path: root.to_string_lossy().to_string(),
        ubt_path,
        editor_path,
        editor_cmd_path,
        run_uat_path,
        is_complete,
    })
}

pub fn parse_launcher_installed_dat(json_text: &str) -> Vec<(String, PathBuf)> {
    let mut found = Vec::new();
    let Ok(val) = serde_json::from_str::<serde_json::Value>(json_text) else {
        return found;
    };
    let Some(list) = val.get("InstallationList").and_then(|v| v.as_array()) else {
        return found;
    };
    for item in list {
        let app_name = item.get("AppName").and_then(|v| v.as_str()).unwrap_or("");
        let loc = item.get("InstallLocation").and_then(|v| v.as_str()).unwrap_or("");
        if let Some(ver) = app_name.strip_prefix("UE_") {
            if ver.starts_with("5.") && !loc.is_empty() {
                found.push((ver.to_string(), PathBuf::from(loc)));
            }
        }
    }
    found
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
    let preferred_unreal = unreal_installs.iter().find(|u| u.is_complete).cloned()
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
        let vswhere = Path::new(r"C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe");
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

    let winget_available = Command::new("winget").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);
    let git_available = Command::new("git").arg("--version").output().map(|o| o.status.success()).unwrap_or(false);

    ToolchainSnapshot {
        unreal_found: preferred_unreal.as_ref().map(|u| u.is_complete).unwrap_or(false),
        unreal_installs,
        preferred_unreal,
        blender_found: blender_path.is_some(),
        blender_path,
        blender_version,
        cpp_compiler_found,
        cpp_compiler_detail,
        winget_available,
        git_available,
    }
}

#[tauri::command]
pub async fn check_ollama_status(endpoint: Option<String>) -> Result<OllamaStatusSnapshot, String> {
    let ep = validate_local_ollama_endpoint(endpoint.as_deref().unwrap_or(OLLAMA_DEFAULT_ENDPOINT))?;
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
            .and_then(|v| v.get("models").and_then(|a| a.as_array()).and_then(|arr| arr.first()).cloned())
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
    let ep = validate_local_ollama_endpoint(endpoint.as_deref().unwrap_or(OLLAMA_DEFAULT_ENDPOINT))?;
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

    let json = resp.json::<serde_json::Value>().await.map_err(|e| e.to_string())?;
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
    let safe_slug = validate_project_name(&project_slug.replace('-', "_"))?
        .to_lowercase();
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
pub fn create_project_zip_native(project_slug: String, project_name: String) -> Result<String, String> {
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
    if !ubt.exists() || ubt.file_name().and_then(|n| n.to_str()) != Some("UnrealBuildTool.exe") {
        return Err("Invalid UnrealBuildTool.exe path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &format!("{}.uproject", safe_name))?;
    if !uproject.exists() {
        return Err("Target .uproject file does not exist.".to_string());
    }

    let target = format!("{}Editor", safe_name);
    let proj_arg = format!("-Project={}", uproject.to_string_lossy());
    let output = Command::new(ubt)
        .args([&target, "Win64", "Development", &proj_arg, "-WaitMutex"])
        .output()
        .map_err(|e| format!("UnrealBuildTool execution error: {}", e))?;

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
    if !uat.exists() || uat.file_name().and_then(|n| n.to_str()) != Some("RunUAT.bat") {
        return Err("Invalid RunUAT.bat path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &format!("{}.uproject", safe_name))?;
    let archive_dir = ensure_path_inside_project(root, "Packaged/Win64")?;
    std::fs::create_dir_all(&archive_dir).map_err(|e| e.to_string())?;

    let output = Command::new(uat)
        .args([
            "BuildCookRun",
            &format!("-project={}", uproject.to_string_lossy()),
            "-noP4",
            "-platform=Win64",
            "-clientconfig=Shipping",
            "-cook",
            "-build",
            "-stage",
            "-pak",
            "-archive",
            &format!("-archivedirectory={}", archive_dir.to_string_lossy()),
        ])
        .output()
        .map_err(|e| format!("RunUAT execution error: {}", e))?;

    Ok(CommandExecutionOutput {
        success: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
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
    let fname = blender.file_name().and_then(|n| n.to_str()).unwrap_or("").to_lowercase();
    if fname != "blender.exe" && fname != "blender" {
        return Err("Invalid Blender executable name.".to_string());
    }
    let root = Path::new(&project_root);
    let script = ensure_path_inside_project(root, &script_rel_path)?;
    let export_dir = ensure_path_inside_project(root, &export_rel_dir)?;
    std::fs::create_dir_all(&export_dir).map_err(|e| e.to_string())?;

    let output = Command::new(blender)
        .args([
            "--background",
            "--python",
            script.to_str().ok_or("Invalid UTF-8 script path")?,
            "--",
            "--out",
            export_dir.to_str().ok_or("Invalid UTF-8 export path")?,
        ])
        .output()
        .map_err(|e| format!("Blender execution error: {}", e))?;

    Ok(CommandExecutionOutput {
        success: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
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
    if !editor.exists()
        || editor.file_name().and_then(|n| n.to_str()) != Some("UnrealEditor-Cmd.exe")
    {
        return Err("Invalid UnrealEditor-Cmd.exe path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &uproject_name)?;
    let script = ensure_path_inside_project(root, &script_rel_path)?;

    let py_arg = format!("-ExecutePythonScript={}", script.to_str().ok_or("Invalid script path")?);
    let output = Command::new(editor)
        .args([
            uproject.to_str().ok_or("Invalid uproject path")?,
            &py_arg,
            "-unattended",
            "-nopause",
            "-NullRHI",
        ])
        .output()
        .map_err(|e| format!("UnrealEditor-Cmd execution error: {}", e))?;

    Ok(CommandExecutionOutput {
        success: output.status.success(),
        exit_code: output.status.code().unwrap_or(-1),
        stdout: String::from_utf8_lossy(&output.stdout).to_string(),
        stderr: String::from_utf8_lossy(&output.stderr).to_string(),
    })
}

#[tauri::command]
pub fn launch_ue5_project(
    editor_path: String,
    project_root: String,
    uproject_name: String,
) -> Result<bool, String> {
    let editor = Path::new(&editor_path);
    if !editor.exists() || editor.file_name().and_then(|n| n.to_str()) != Some("UnrealEditor.exe") {
        return Err("Invalid UnrealEditor.exe path.".to_string());
    }
    let root = Path::new(&project_root);
    let uproject = ensure_path_inside_project(root, &uproject_name)?;

    Command::new(editor)
        .arg(uproject)
        .spawn()
        .map_err(|e| format!("Failed to launch Unreal Editor: {}", e))?;
    Ok(true)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_studio_paths,
            detect_windows_hardware,
            detect_unreal_engine,
            detect_toolchain,
            check_ollama_status,
            ollama_chat,
            install_winget_package,
            pull_ollama_model,
            verify_ollama_model,
            unload_ollama_model,
            load_install_state,
            save_install_state,
            write_project_files,
            create_project_zip_native,
            run_unreal_build,
            package_win64_project,
            run_ue5_python_script,
            run_blender_script,
            launch_ue5_project
        ])
        .run(tauri::generate_context!())
        .expect("error while running GAMEFORGE AI Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal_and_absolute_paths() {
        assert!(validate_relative_path("../../etc/passwd").is_err());
        assert!(validate_relative_path("Source/../../../secret.txt").is_err());
        assert!(validate_relative_path("C:\\Windows\\System32\\cmd.exe").is_err());
        assert!(validate_relative_path("/etc/shadow").is_err());
        assert!(validate_relative_path("Source/Game/MyGame.h").is_ok());
        assert!(validate_relative_path("Config\\DefaultEngine.ini").is_ok());
    }

    #[test]
    fn validates_project_identifiers() {
        assert!(validate_project_name("MetroForgeOpenWorld").is_ok());
        assert!(validate_project_name("GameForge_Test3D").is_ok());
        assert!(validate_project_name("../evil").is_err());
        assert!(validate_project_name("a;whoami").is_err());
        assert!(validate_project_name("123bad").is_err());
    }

    #[test]
    fn enforces_model_and_winget_allowlists() {
        assert!(validate_model_tag("qwen2.5:7b-instruct-q4_K_M").is_ok());
        assert!(validate_model_tag("qwen2.5-coder:3b-instruct-q4_K_M").is_ok());
        assert!(validate_model_tag("qwen2.5:7b; rm -rf /").is_err());
        assert!(validate_model_tag("untrusted/model:latest").is_err());
        assert!(validate_winget_package("Ollama.Ollama").is_ok());
        assert!(validate_winget_package("Malicious.Tool").is_err());
    }

    #[test]
    fn restricts_ollama_endpoint_to_localhost() {
        assert!(validate_local_ollama_endpoint("http://127.0.0.1:11434").is_ok());
        assert!(validate_local_ollama_endpoint("http://localhost:11434/").is_ok());
        assert!(validate_local_ollama_endpoint("https://api.openai.com/v1").is_err());
    }

    #[test]
    fn classifies_hardware_profiles_correctly() {
        assert_eq!(classify_hardware_profile(8.0, 2.0), (HardwareProfileTier::Economy, "LIMITED"));
        assert_eq!(classify_hardware_profile(16.0, 8.0), (HardwareProfileTier::Standard, "STANDARD"));
        assert_eq!(classify_hardware_profile(32.0, 12.0), (HardwareProfileTier::Workstation, "ADVANCED"));
    }

    #[test]
    fn parses_epic_launcher_installed_dat() {
        let sample = r#"{
            "InstallationList": [
                { "AppName": "UE_5.4", "InstallLocation": "C:\\Epic\\UE_5.4" },
                { "AppName": "UE_5.5", "InstallLocation": "D:\\Epic\\UE_5.5" },
                { "AppName": "Fortnite", "InstallLocation": "C:\\Epic\\Fortnite" }
            ]
        }"#;
        let parsed = parse_launcher_installed_dat(sample);
        assert_eq!(parsed.len(), 2);
        assert_eq!(parsed[0].0, "5.4");
        assert_eq!(parsed[1].0, "5.5");
    }
}
