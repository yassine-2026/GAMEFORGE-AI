"""Unit tests for GAMEFORGE AI Python automation, UE5 test project, and Tauri config."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "python"))

from gameforge_automation.terrain import generate_heightfield_grid
from gameforge_automation.validator import (
    validate_github_workflows,
    validate_lockfile_win32_x64,
    validate_python_syntax,
    validate_tauri_config,
    validate_tauri_rust_commands,
    validate_ue5_project_dir,
    validate_windows_packaging_safety,
)


class GameForgeAutomationTests(unittest.TestCase):
    def test_ue5_3d_test_project_is_structurally_valid(self) -> None:
        project_dir = REPO_ROOT / "ue5-test-project" / "GameForgeTest3D"
        errors = validate_ue5_project_dir(project_dir)
        self.assertEqual(errors, [], f"UE5 test project validation errors: {errors}")

    def test_tauri_v2_config_and_icons_are_valid(self) -> None:
        tauri_conf = REPO_ROOT / "windows-studio" / "src-tauri" / "tauri.conf.json"
        errors = validate_tauri_config(tauri_conf)
        self.assertEqual(errors, [], f"Tauri config validation errors: {errors}")

    def test_tauri_rust_commands_prevent_e0255_and_match_client(self) -> None:
        src_tauri_dir = REPO_ROOT / "windows-studio" / "src-tauri" / "src"
        runtime_client = REPO_ROOT / "src" / "core" / "runtimeClient.ts"
        errors = validate_tauri_rust_commands(src_tauri_dir, runtime_client)
        self.assertEqual(errors, [], f"Tauri Rust command errors: {errors}")

    def test_lockfile_contains_all_win32_x64_binaries(self) -> None:
        lockfile = REPO_ROOT / "package-lock.json"
        errors = validate_lockfile_win32_x64(lockfile)
        self.assertEqual(errors, [], f"Lockfile Windows x64 errors: {errors}")

    def test_all_python_scripts_parse_cleanly(self) -> None:
        for py_root in [REPO_ROOT / "python", REPO_ROOT / "ue5-test-project"]:
            for py_file in py_root.rglob("*.py"):
                errors = validate_python_syntax(py_file)
                self.assertEqual(errors, [], f"Syntax error: {errors}")

    def test_heightfield_grid_dimensions_and_bounds(self) -> None:
        grid = generate_heightfield_grid(size=16, amplitude=100.0)
        self.assertEqual(len(grid), 16)
        self.assertTrue(all(len(row) == 16 for row in grid))
        # Outer mountain edge should sit higher than flat central valley
        self.assertGreater(grid[0][0], grid[8][8])

    def test_invalid_heightfield_size_raises(self) -> None:
        with self.assertRaises(ValueError):
            generate_heightfield_grid(size=1)

    def test_windows_packaging_safety_guards(self) -> None:
        commands_rs = REPO_ROOT / "windows-studio" / "src-tauri" / "src" / "commands.rs"
        export_mgr = REPO_ROOT / "src" / "core" / "exportManager.ts"
        errors = validate_windows_packaging_safety(commands_rs, export_mgr)
        self.assertEqual(errors, [], f"Windows packaging safety errors: {errors}")

    def test_github_workflows_hygiene(self) -> None:
        wf_dir = REPO_ROOT / ".github" / "workflows"
        errors = validate_github_workflows(wf_dir)
        self.assertEqual(errors, [], f"GitHub workflow errors: {errors}")


if __name__ == "__main__":
    unittest.main()
