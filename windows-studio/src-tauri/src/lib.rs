use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Component, Path, PathBuf};
use tauri::{Emitter, Manager};

mod commands;

pub(crate) const OLLAMA_DEFAULT_ENDPOINT: &str = "http://127.0.0.1:11434";
pub const POLY_HAVEN_USER_AGENT: &str = "GAMEFORGE-AI/1.0 (local UE5 game studio)";
pub const MAX_POLYHAVEN_DOWNLOAD_BYTES: u64 = 64 * 1024 * 1024;

pub struct ActiveJobTracker(pub std::sync::Mutex<usize>);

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
    pub has_python_plugin: bool,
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
    pub windows_sdk_found: bool,
    pub windows_sdk_version: Option<String>,
    pub ollama_binary_found: bool,
    pub ollama_binary_version: Option<String>,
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
    pub vault_root: String,
    pub job_state_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolyHavenDownloadProgress {
    pub bytes_downloaded: u64,
    pub total_bytes: Option<u64>,
    pub asset_name: String,
    pub percent: u32,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultAssetEntryRust {
    pub id: String,
    pub file_name: String,
    pub relative_path: String,
    pub absolute_path: String,
    pub category: String,
    pub kind: String,
    pub extension: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub source: String,
    pub license: String,
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub texture_role: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PbrTextureSetRust {
    pub set_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub albedo_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roughness_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metallic_path: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub orm_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetVaultManifestRust {
    pub schema_version: String,
    pub vault_root: String,
    pub scanned_at: String,
    pub entries: Vec<VaultAssetEntryRust>,
    pub pbr_sets: Vec<PbrTextureSetRust>,
    pub counts_by_category: BTreeMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackgroundJobRecord {
    pub job_id: String,
    #[serde(rename = "type")]
    pub job_type: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_slug: Option<String>,
    pub phase: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt_history: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub economy_mode: Option<bool>,
    pub status: String,
    pub percent: u32,
    pub detail: String,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobStateStore {
    pub schema_version: String,
    pub updated_at: String,
    pub jobs: Vec<BackgroundJobRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExportedAssetInfo {
    pub file_name: String,
    pub relative_path: String,
    pub size_bytes: u64,
    pub non_empty: bool,
    pub imported_into_ue5: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalizedText {
    pub ar: String,
    pub en: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fr: Option<String>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub signing_status: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub readiness_report: Option<serde_json::Value>,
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
                return Err(format!(
                    "Security violation: path traversal rejected ({})",
                    rel
                ));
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
            return Err(
                "Security violation: resolved symlink escapes project directory.".to_string(),
            );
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
    let first_ok = chars
        .next()
        .map(|c| c.is_ascii_alphabetic())
        .unwrap_or(false);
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

/// Validates a Windows batch argument passed through `cmd.exe /d /s /c` against shell metacharacters.
pub fn validate_windows_cmd_arg(value: &str) -> Result<String, String> {
    if value.is_empty()
        || value
            .chars()
            .any(|c| matches!(c, '&' | '|' | '<' | '>' | '^' | '%' | '!' | '"' | '\r' | '\n' | '\0'))
    {
        return Err(format!(
            "Security violation: unsafe character in Windows command argument ({})",
            value
        ));
    }
    Ok(value.to_string())
}

/// Searches `Packaged/Win64` for a real non-empty UE5 packaged executable.
pub fn find_packaged_win64_exe(archive_dir: &Path, project_name: &str) -> Option<PathBuf> {
    let exe_name = format!("{}.exe", project_name);
    let candidates = [
        archive_dir.join("Windows").join(&exe_name),
        archive_dir.join("WindowsNoEditor").join(&exe_name),
        archive_dir.join(&exe_name),
    ];
    for cand in candidates {
        if let Ok(meta) = std::fs::metadata(&cand) {
            if meta.is_file() && meta.len() > 0 {
                return Some(cand);
            }
        }
    }
    None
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

pub(crate) fn infer_gpu_vendor(name: &str) -> &'static str {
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

pub(crate) fn gameforge_home_dir() -> PathBuf {
    dirs::home_dir()
        .unwrap_or_else(|| dirs::data_local_dir().unwrap_or_else(|| PathBuf::from(".")))
        .join(".GameForgeAI")
}

pub(crate) fn asset_vault_root_dir() -> PathBuf {
    gameforge_home_dir().join("asset_vault")
}

pub(crate) fn job_state_file_path() -> PathBuf {
    gameforge_home_dir().join("job_state.json")
}

pub(crate) fn studio_paths_internal() -> StudioPaths {
    let base = dirs::data_local_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("GameForgeAI");
    let projects_root = base.join("projects");
    let models_root = base.join("models");
    let install_state_path = base.join("install_state.json");
    let vault_root = asset_vault_root_dir();
    let job_state_path = job_state_file_path();
    StudioPaths {
        data_root: base.to_string_lossy().to_string(),
        projects_root: projects_root.to_string_lossy().to_string(),
        models_root: models_root.to_string_lossy().to_string(),
        install_state_path: install_state_path.to_string_lossy().to_string(),
        vault_root: vault_root.to_string_lossy().to_string(),
        job_state_path: job_state_path.to_string_lossy().to_string(),
    }
}

/// Validates Poly Haven URLs strictly against HTTPS and `api.polyhaven.com` / `dl.polyhaven.org`.
pub fn validate_polyhaven_https_url(raw_url: &str) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Invalid empty or malformed Poly Haven URL.".to_string());
    }
    let Some(rest) = trimmed.strip_prefix("https://") else {
        return Err(format!(
            "Security violation: Poly Haven URL must use HTTPS ({})",
            trimmed
        ));
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') || authority.contains(':') {
        return Err(format!(
            "Security violation: invalid Poly Haven host authority ({})",
            trimmed
        ));
    }
    let host = authority.to_ascii_lowercase();
    if host != "api.polyhaven.com" && host != "dl.polyhaven.org" {
        return Err(format!(
            "Blocked non-allowlisted host '{}'. Only api.polyhaven.com and dl.polyhaven.org are permitted.",
            host
        ));
    }
    Ok(trimmed.to_string())
}

/// Resolves a relative path inside `vault_root` while rejecting symlinks at any level.
pub fn ensure_vault_path_safe(vault_root: &Path, rel: &str) -> Result<PathBuf, String> {
    let clean_rel = validate_relative_path(rel)?;
    if let Ok(meta) = std::fs::symlink_metadata(vault_root) {
        if meta.file_type().is_symlink() {
            return Err("Security violation: asset_vault root must not be a symlink.".to_string());
        }
    }
    std::fs::create_dir_all(vault_root).map_err(|e| e.to_string())?;
    let canonical_root = std::fs::canonicalize(vault_root)
        .map_err(|e| format!("Invalid vault root: {}", e))?;

    let mut cur = canonical_root.clone();
    for comp in clean_rel.components() {
        cur.push(comp);
        if let Ok(meta) = std::fs::symlink_metadata(&cur) {
            if meta.file_type().is_symlink() {
                return Err(format!(
                    "Security violation: symbolic link forbidden inside asset_vault ({})",
                    cur.display()
                ));
            }
        }
    }
    if !cur.starts_with(&canonical_root) {
        return Err("Security violation: resolved path escapes asset_vault.".to_string());
    }
    Ok(cur)
}

pub(crate) fn read_job_state_from_path(path: &Path) -> JobStateStore {
    let now = "1970-01-01T00:00:00Z".to_string();
    if !path.is_file() {
        return JobStateStore {
            schema_version: "1.0".to_string(),
            updated_at: now,
            jobs: Vec::new(),
        };
    }
    std::fs::read_to_string(path)
        .ok()
        .and_then(|raw| serde_json::from_str::<JobStateStore>(&raw).ok())
        .unwrap_or(JobStateStore {
            schema_version: "1.0".to_string(),
            updated_at: now,
            jobs: Vec::new(),
        })
}

pub(crate) fn has_active_jobs_on_disk() -> bool {
    let store = read_job_state_from_path(&job_state_file_path());
    store
        .jobs
        .iter()
        .any(|j| j.status == "running" || j.status == "queued")
}

pub(crate) fn inspect_ue_root(version: String, root: PathBuf) -> Option<UnrealInstallation> {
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

    let editor_path = editor_win
        .exists()
        .then(|| editor_win.to_string_lossy().to_string());
    let editor_cmd_path = editor_cmd_win
        .exists()
        .then(|| editor_cmd_win.to_string_lossy().to_string());
    let run_uat_path = run_uat_win
        .exists()
        .then(|| run_uat_win.to_string_lossy().to_string());
    let py_plugin_win =
        root.join("Engine/Plugins/Experimental/PythonScriptPlugin/PythonScriptPlugin.uplugin");
    let has_python_plugin = py_plugin_win.exists();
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
        has_python_plugin,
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
        let loc = item
            .get("InstallLocation")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if let Some(ver) = app_name.strip_prefix("UE_") {
            if ver.starts_with("5.") && !loc.is_empty() {
                found.push((ver.to_string(), PathBuf::from(loc)));
            }
        }
    }
    found
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(ActiveJobTracker(std::sync::Mutex::new(0)))
        .setup(|app| {
            let handle = app.handle();
            let open_item = tauri::menu::MenuItem::with_id(
                handle,
                "open_studio",
                "Open Studio",
                true,
                None::<&str>,
            )?;
            let jobs_item = tauri::menu::MenuItem::with_id(
                handle,
                "active_jobs",
                "Active Jobs",
                true,
                None::<&str>,
            )?;
            let cancel_item = tauri::menu::MenuItem::with_id(
                handle,
                "cancel_jobs",
                "Cancel",
                true,
                None::<&str>,
            )?;
            let quit_item = tauri::menu::MenuItem::with_id(
                handle,
                "quit_app",
                "Quit Completely",
                true,
                None::<&str>,
            )?;
            let menu = tauri::menu::Menu::with_items(
                handle,
                &[&open_item, &jobs_item, &cancel_item, &quit_item],
            )?;

            let mut tray_builder = tauri::tray::TrayIconBuilder::with_id("gameforge-tray")
                .menu(&menu)
                .tooltip("GAMEFORGE AI — Background Studio")
                .on_menu_event(|app_handle, event| {
                    let reveal_main = || {
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    };
                    match event.id().as_ref() {
                        "open_studio" => {
                            reveal_main();
                        }
                        "active_jobs" => {
                            reveal_main();
                            let _ = app_handle.emit("tray-action", "active_jobs");
                        }
                        "cancel_jobs" => {
                            let _ = app_handle.emit("tray-action", "cancel");
                        }
                        "quit_app" => {
                            app_handle.exit(0);
                        }
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    if let tauri::tray::TrayIconEvent::Click { .. } = event {
                        let app_handle = tray.app_handle();
                        if let Some(win) = app_handle.get_webview_window("main") {
                            let _ = win.show();
                            let _ = win.unminimize();
                            let _ = win.set_focus();
                        }
                    }
                });

            if let Some(icon) = app.default_window_icon().cloned() {
                tray_builder = tray_builder.icon(icon);
            }
            let _tray = tray_builder.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let active = window
                    .app_handle()
                    .state::<ActiveJobTracker>()
                    .0
                    .lock()
                    .map(|g| *g)
                    .unwrap_or(0);
                if active > 0 || has_active_jobs_on_disk() {
                    api.prevent_close();
                    let _ = window.hide();
                    let _ = window.app_handle().emit("tray-action", "minimized_to_tray");
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_studio_paths,
            commands::detect_windows_hardware,
            commands::detect_unreal_engine,
            commands::detect_toolchain,
            commands::check_ollama_status,
            commands::ollama_chat,
            commands::install_winget_package,
            commands::pull_ollama_model,
            commands::verify_ollama_model,
            commands::unload_ollama_model,
            commands::load_install_state,
            commands::save_install_state,
            commands::write_project_files,
            commands::create_project_zip_native,
            commands::run_unreal_build,
            commands::package_win64_project,
            commands::run_ue5_python_script,
            commands::run_ue5_automation_tests,
            commands::run_blender_script,
            commands::verify_exported_assets,
            commands::launch_ue5_project,
            commands::scan_asset_vault,
            commands::download_polyhaven_asset,
            commands::download_polyhaven_starter_pack,
            commands::load_job_state,
            commands::save_job_state,
            commands::set_active_background_jobs,
            commands::list_saved_projects,
            commands::delete_saved_project,
            commands::open_folder_in_explorer,
            commands::launch_epic_launcher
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
        assert_eq!(
            classify_hardware_profile(8.0, 2.0),
            (HardwareProfileTier::Economy, "LIMITED")
        );
        assert_eq!(
            classify_hardware_profile(16.0, 8.0),
            (HardwareProfileTier::Standard, "STANDARD")
        );
        assert_eq!(
            classify_hardware_profile(32.0, 12.0),
            (HardwareProfileTier::Workstation, "ADVANCED")
        );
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

    #[test]
    fn rejects_unsafe_windows_cmd_metacharacters() {
        assert!(validate_windows_cmd_arg(r"C:\Program Files\Epic Games\UE_5.4\Engine\Build\BatchFiles\RunUAT.bat").is_ok());
        assert!(validate_windows_cmd_arg("-project=C:\\Games\\MyGame.uproject").is_ok());
        assert!(validate_windows_cmd_arg("MyGame & calc.exe").is_err());
        assert!(validate_windows_cmd_arg("MyGame|whoami").is_err());
        assert!(validate_windows_cmd_arg("MyGame\"quote").is_err());
        assert!(validate_windows_cmd_arg("%COMSPEC%").is_err());
    }

    #[test]
    fn locates_non_empty_packaged_win64_exe() {
        let tmp = std::env::temp_dir().join(format!("gf_pkg_test_{}", std::process::id()));
        let win_dir = tmp.join("Windows");
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&win_dir).unwrap();
        let exe_path = win_dir.join("DemoGame.exe");
        std::fs::write(&exe_path, b"").unwrap();
        assert!(find_packaged_win64_exe(&tmp, "DemoGame").is_none());
        std::fs::write(&exe_path, b"MZfake-pe-header").unwrap();
        assert_eq!(find_packaged_win64_exe(&tmp, "DemoGame"), Some(exe_path));
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn validates_polyhaven_https_allowlist_and_user_agent() {
        assert_eq!(
            POLY_HAVEN_USER_AGENT,
            "GAMEFORGE-AI/1.0 (local UE5 game studio)"
        );
        assert!(validate_polyhaven_https_url("https://api.polyhaven.com/files/asphalt_02").is_ok());
        assert!(validate_polyhaven_https_url("https://dl.polyhaven.org/file/ph-assets/Textures/png/2k/asphalt_02/asphalt_02_diff_2k.png").is_ok());
        assert!(validate_polyhaven_https_url("http://api.polyhaven.com/assets").is_err());
        assert!(validate_polyhaven_https_url("https://evil.example.com/payload.hdr").is_err());
        assert!(validate_polyhaven_https_url("https://user:pass@api.polyhaven.com/assets").is_err());
        assert!(validate_polyhaven_https_url("https://169.254.169.254/latest").is_err());
    }

    #[test]
    fn rejects_vault_traversal_and_persists_job_state() {
        let tmp = std::env::temp_dir().join(format!("gf_vault_rust_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&tmp).unwrap();
        assert!(ensure_vault_path_safe(&tmp, "../escape.hdr").is_err());
        assert!(ensure_vault_path_safe(&tmp, "/etc/passwd").is_err());
        assert!(ensure_vault_path_safe(&tmp, "cache/polyhaven/hdri/test.hdr").is_ok());

        let job_path = tmp.join("job_state.json");
        let sample = JobStateStore {
            schema_version: "1.0".to_string(),
            updated_at: "2026-12-21T00:00:00Z".to_string(),
            jobs: vec![BackgroundJobRecord {
                job_id: "job_1".to_string(),
                job_type: "create".to_string(),
                title: "Test Racing".to_string(),
                project_slug: Some("test_racing".to_string()),
                phase: "BUILD".to_string(),
                prompt: Some("Create Forza racing game".to_string()),
                prompt_history: None,
                economy_mode: Some(false),
                status: "running".to_string(),
                percent: 45,
                detail: "Compiling".to_string(),
                created_at: "2026-12-21T00:00:00Z".to_string(),
                updated_at: "2026-12-21T00:00:00Z".to_string(),
                error: None,
            }],
        };
        std::fs::write(&job_path, serde_json::to_string_pretty(&sample).unwrap()).unwrap();
        let loaded = read_job_state_from_path(&job_path);
        assert_eq!(loaded.jobs.len(), 1);
        assert_eq!(loaded.jobs[0].status, "running");
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
