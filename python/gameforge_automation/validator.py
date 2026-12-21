"""Validation utilities for UE5 projects, Python scripts, and Tauri v2 config."""
from __future__ import annotations

import ast
import json
import re
from pathlib import Path
from typing import List


def validate_python_syntax(file_path: Path) -> List[str]:
    """Parse a Python source file with AST to catch syntax errors before execution."""
    errors: List[str] = []
    try:
        source = file_path.read_text(encoding="utf-8")
        ast.parse(source, filename=str(file_path))
    except SyntaxError as exc:
        errors.append(f"{file_path}: SyntaxError line {exc.lineno}: {exc.msg}")
    except OSError as exc:
        errors.append(f"{file_path}: IOError: {exc}")
    return errors


def validate_ue5_project_dir(project_dir: Path) -> List[str]:
    """Verify structural integrity of a generated or committed UE5 project directory."""
    errors: List[str] = []
    if not project_dir.is_dir():
        return [f"Missing UE5 project directory: {project_dir}"]

    uprojects = list(project_dir.glob("*.uproject"))
    if len(uprojects) != 1:
        errors.append(f"Expected exactly 1 .uproject file in {project_dir}, found {len(uprojects)}")
        return errors

    uproject_path = uprojects[0]
    project_name = uproject_path.stem
    try:
        descriptor = json.loads(uproject_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return [f"Invalid JSON in {uproject_path}: {exc}"]

    if descriptor.get("FileVersion") != 3:
        errors.append(f"{uproject_path}: Expected FileVersion 3")

    modules = descriptor.get("Modules", [])
    if not any(m.get("Name") == project_name for m in modules if isinstance(m, dict)):
        errors.append(f"{uproject_path}: Missing Runtime module named '{project_name}'")

    required_files = [
        project_dir / "Config" / "DefaultEngine.ini",
        project_dir / "Config" / "DefaultGame.ini",
        project_dir / "Config" / "DefaultInput.ini",
        project_dir / "Source" / f"{project_name}.Target.cs",
        project_dir / "Source" / f"{project_name}Editor.Target.cs",
        project_dir / "Source" / project_name / f"{project_name}.Build.cs",
    ]
    for req in required_files:
        if not req.is_file():
            errors.append(f"Missing required UE5 file: {req}")

    default_engine = project_dir / "Config" / "DefaultEngine.ini"
    if default_engine.is_file():
        ini_text = default_engine.read_text(encoding="utf-8")
        if "GameDefaultMap=" not in ini_text:
            errors.append("Config/DefaultEngine.ini missing GameDefaultMap=")

    for py_file in project_dir.rglob("*.py"):
        errors.extend(validate_python_syntax(py_file))

    return errors


def validate_tauri_config(tauri_conf_path: Path) -> List[str]:
    """Ensure Tauri v2 configuration exists, parses cleanly, and references existing icons."""
    errors: List[str] = []
    if not tauri_conf_path.is_file():
        return [f"Missing Tauri config: {tauri_conf_path}"]

    try:
        cfg = json.loads(tauri_conf_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return [f"Invalid JSON in {tauri_conf_path}: {exc}"]

    if not cfg.get("productName"):
        errors.append("tauri.conf.json missing productName")
    if not cfg.get("identifier"):
        errors.append("tauri.conf.json missing identifier")

    bundle = cfg.get("bundle", {})
    targets = bundle.get("targets", [])
    if "nsis" not in targets and "msi" not in targets:
        errors.append("tauri.conf.json bundle.targets must include 'nsis' or 'msi'")

    icons = bundle.get("icon", [])
    if not icons:
        errors.append("tauri.conf.json bundle.icon array is empty")
    for rel_icon in icons:
        icon_file = tauri_conf_path.parent / rel_icon
        if not icon_file.is_file() or icon_file.stat().st_size == 0:
            errors.append(f"Missing or empty Tauri icon: {icon_file}")

    build_cfg = cfg.get("build", {})
    before_build = build_cfg.get("beforeBuildCommand")
    if isinstance(before_build, dict):
        cwd_rel = before_build.get("cwd", ".")
        frontend_root = (tauri_conf_path.parent / cwd_rel).resolve()
        if not (frontend_root / "package.json").is_file():
            errors.append(f"beforeBuildCommand.cwd missing package.json: {frontend_root}")
        if not (frontend_root / "package-lock.json").is_file():
            errors.append(f"beforeBuildCommand.cwd missing package-lock.json for npm ci: {frontend_root}")

    return errors


def validate_lockfile_win32_x64(lockfile_path: Path) -> List[str]:
    """Ensure every Linux x64 native optionalDependency in package-lock.json has a win32-x64 sibling."""
    errors: List[str] = []
    if not lockfile_path.is_file():
        return [f"Missing package-lock.json: {lockfile_path}"]
    try:
        lock = json.loads(lockfile_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return [f"Invalid JSON in {lockfile_path}: {exc}"]

    packages = lock.get("packages", {})
    for pkg_path, meta in packages.items():
        if not pkg_path or not isinstance(meta, dict):
            continue
        os_list = meta.get("os") or []
        cpu_list = meta.get("cpu") or []
        if "linux" in os_list and "x64" in cpu_list:
            base = pkg_path.split("linux-x64", 1)[0]
            has_win32 = any(
                p.startswith(base)
                and isinstance(m, dict)
                and "win32" in (m.get("os") or [])
                and "x64" in (m.get("cpu") or [])
                for p, m in packages.items()
            )
            if not has_win32:
                errors.append(f"Missing win32-x64 lockfile entry matching {pkg_path}")

    required_win32 = [
        "node_modules/@typescript/typescript-win32-x64",
        "node_modules/@esbuild/win32-x64",
        "node_modules/@rolldown/binding-win32-x64-msvc",
        "node_modules/@tailwindcss/oxide-win32-x64-msvc",
        "node_modules/lightningcss-win32-x64-msvc",
    ]
    for req in required_win32:
        if req not in packages:
            errors.append(f"Missing required Windows x64 package in lockfile: {req}")

    return errors


def validate_tauri_rust_commands(src_dir: Path, runtime_client_path: Path) -> List[str]:
    """Prevent Tauri v2 E0255 macro collisions and verify command parity with runtimeClient.ts."""
    errors: List[str] = []
    lib_rs = src_dir / "lib.rs"
    commands_rs = src_dir / "commands.rs"

    if not lib_rs.is_file():
        return [f"Missing Rust crate root: {lib_rs}"]
    if not commands_rs.is_file():
        return [f"Missing Rust commands module: {commands_rs}"]

    lib_text = lib_rs.read_text(encoding="utf-8")
    commands_text = commands_rs.read_text(encoding="utf-8")

    # Guard 1: Zero #[tauri::command] in lib.rs (avoids E0255 on pub fn in crate root)
    lib_cmd_count = len(re.findall(r"#\[tauri::command\]", lib_text))
    if lib_cmd_count > 0:
        errors.append(
            f"lib.rs must not contain #[tauri::command] (found {lib_cmd_count}); move commands into commands.rs to prevent E0255."
        )

    # Guard 2: Zero glob imports of commands module in lib.rs
    if re.search(r"^\s*(?:pub\s+)?use\s+(?:crate::)?commands::\*\s*;", lib_text, re.MULTILINE):
        errors.append(
            "lib.rs must not glob-import commands::* (triggers Tauri E0255 macro collision)."
        )

    # Guard 3: Ensure no other .rs file besides commands.rs defines #[tauri::command]
    for rs_file in src_dir.rglob("*.rs"):
        if rs_file.resolve() == commands_rs.resolve() or rs_file.resolve() == lib_rs.resolve():
            continue
        other_text = rs_file.read_text(encoding="utf-8")
        if "#[tauri::command]" in other_text:
            errors.append(f"Unexpected #[tauri::command] outside commands.rs: {rs_file}")

    # Guard 4: All commands defined in commands.rs are unique (expect 19)
    cmd_defs = re.findall(
        r"#\[tauri::command\]\s+pub\s+(?:async\s+)?fn\s+([a-zA-Z0-9_]+)\s*\(",
        commands_text,
    )
    if len(cmd_defs) != len(set(cmd_defs)):
        dupes = sorted({name for name in cmd_defs if cmd_defs.count(name) > 1})
        errors.append(f"Duplicate #[tauri::command] definitions in commands.rs: {dupes}")
    if len(cmd_defs) != 31:
        errors.append(f"Expected 31 Tauri commands in commands.rs, found {len(cmd_defs)}: {cmd_defs}")

    # Guard 5: tauri::generate_handler![...] matches commands.rs 1:1 with qualified paths
    handler_match = re.search(r"tauri::generate_handler!\s*\[(.*?)\]", lib_text, re.DOTALL)
    if not handler_match:
        errors.append("lib.rs missing tauri::generate_handler![...] block")
        return errors

    raw_entries = [
        e.strip() for e in handler_match.group(1).split(",") if e.strip()
    ]
    unqualified = [e for e in raw_entries if not e.startswith("commands::")]
    if unqualified:
        errors.append(
            f"All generate_handler! entries must be qualified as commands::<name>; found: {unqualified}"
        )

    registered = [e.removeprefix("commands::") for e in raw_entries if e.startswith("commands::")]
    if len(registered) != len(set(registered)):
        dupes = sorted({name for name in registered if registered.count(name) > 1})
        errors.append(f"Duplicate entries in tauri::generate_handler!: {dupes}")

    missing_in_handler = sorted(set(cmd_defs) - set(registered))
    extra_in_handler = sorted(set(registered) - set(cmd_defs))
    if missing_in_handler:
        errors.append(f"Commands defined in commands.rs but missing from generate_handler!: {missing_in_handler}")
    if extra_in_handler:
        errors.append(f"Commands in generate_handler! missing from commands.rs: {extra_in_handler}")

    # Guard 6: Every tauriInvoke call in runtimeClient.ts maps to a registered command
    if not runtime_client_path.is_file():
        errors.append(f"Missing runtime client: {runtime_client_path}")
    else:
        client_text = runtime_client_path.read_text(encoding="utf-8")
        invoked = sorted(set(re.findall(r"tauriInvoke(?:<[^>]+>)?\(\s*'([a-zA-Z0-9_]+)'", client_text)))
        unknown = [name for name in invoked if name not in registered]
        if unknown:
            errors.append(f"runtimeClient.ts invokes unregistered Tauri commands: {unknown}")

    # Guard 7: Verify Poly Haven HTTPS allowlist, User-Agent, and tray persistence in Rust
    if "GAMEFORGE-AI/1.0 (local UE5 game studio)" not in lib_text:
        errors.append("lib.rs missing explicit POLY_HAVEN_USER_AGENT constant.")
    if "validate_polyhaven_https_url" not in lib_text or "validate_polyhaven_https_url" not in commands_text:
        errors.append("Rust must enforce validate_polyhaven_https_url across lib.rs and commands.rs.")

    return errors


def validate_windows_packaging_safety(commands_rs: Path, export_manager_ts: Path) -> List[str]:
    """Ensure RunUAT.bat runs safely via cmd.exe, verifies non-empty EXE output, and checks Blender errors."""
    errors: List[str] = []
    cmd_text = commands_rs.read_text(encoding="utf-8")
    exp_text = export_manager_ts.read_text(encoding="utf-8")

    if 'Command::new("cmd.exe")' not in cmd_text or "validate_windows_cmd_arg" not in cmd_text:
        errors.append("commands.rs must run RunUAT.bat safely via cmd.exe with validate_windows_cmd_arg.")
    if "find_packaged_win64_exe" not in cmd_text:
        errors.append("commands.rs must verify packaged Win64 .exe exists and is non-empty.")
    if "--python-exit-code" not in cmd_text:
        errors.append("commands.rs must pass --python-exit-code 1 to Blender headless runs.")
    if "read_latest_ue_log" not in cmd_text:
        errors.append("commands.rs must inspect UE5 Saved/Logs for Python and automation errors.")

    if "execFileAsync('cmd.exe'" not in exp_text or "validateSafeWindowsArg" not in exp_text:
        errors.append("exportManager.ts must invoke RunUAT.bat via cmd.exe with validateSafeWindowsArg.")
    if "findPackagedWin64Exe" not in exp_text:
        errors.append("exportManager.ts must verify non-empty packaged Win64 .exe output.")
    return errors


def validate_github_workflows(workflows_dir: Path) -> List[str]:
    """Ensure GitHub Actions workflows define explicit minimal permissions and no hardcoded secrets."""
    errors: List[str] = []
    if not workflows_dir.is_dir():
        return [f"Missing workflows directory: {workflows_dir}"]
    required = {"windows-build.yml", "release.yml", "ue5-self-hosted-test.yml", "blender-integration.yml"}
    present = {p.name for p in workflows_dir.glob("*.yml")}
    for name in sorted(required - present):
        errors.append(f"Missing required GitHub workflow: {name}")

    secret_patterns = [r"AIza[0-9A-Za-z_-]{20,}", r"sk-[0-9A-Za-z]{20,}", r"ghp_[0-9A-Za-z]{20,}"]
    for wf in sorted(workflows_dir.glob("*.yml")):
        txt = wf.read_text(encoding="utf-8")
        if "permissions:" not in txt:
            errors.append(f"{wf.name}: missing explicit permissions: block.")
        for pat in secret_patterns:
            if re.search(pat, txt):
                errors.append(f"{wf.name}: potential hardcoded secret matching {pat}.")
        if "legacy-peer-deps" in txt or "npm install --force" in txt:
            errors.append(f"{wf.name}: forbidden npm --force / --legacy-peer-deps usage.")
    return errors



