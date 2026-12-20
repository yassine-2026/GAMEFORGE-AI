use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};

mod commands;

pub(crate) const OLLAMA_DEFAULT_ENDPOINT: &str = "http://127.0.0.1:11434";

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

pub(crate) fn studio_paths_internal() -> StudioPaths {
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
            commands::launch_ue5_project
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
}
