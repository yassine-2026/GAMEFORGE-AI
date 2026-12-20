import fs from 'node:fs';
import path from 'node:path';
import type { InstallStateRecord } from './types';

export {
  createInitialInstallerStages,
  evaluateSystemReadiness,
  INSTALLER_STAGES,
  isCompatibleUeVersion,
  type EvaluateReadinessInput,
  type InstallerStageDefinition,
  type ReadinessToolchainInput,
} from './readiness';

export function checkWorkspaceWritePermissions(targetDir: string): {
  writable: boolean;
  error?: string;
} {
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    const probe = path.join(targetDir, `.gf_write_probe_${process.pid}_${Date.now()}.tmp`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.unlinkSync(probe);
    return { writable: true };
  } catch (err) {
    return {
      writable: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export function loadInstallState(stateFilePath: string): InstallStateRecord | null {
  try {
    if (!fs.existsSync(stateFilePath)) {
      return null;
    }
    const raw = fs.readFileSync(stateFilePath, 'utf8');
    const parsed = JSON.parse(raw) as InstallStateRecord;
    if (parsed.schemaVersion === '1.0' && Array.isArray(parsed.stages)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveInstallState(stateFilePath: string, state: InstallStateRecord): void {
  const dir = path.dirname(stateFilePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(stateFilePath, JSON.stringify(state, null, 2), 'utf8');
}
