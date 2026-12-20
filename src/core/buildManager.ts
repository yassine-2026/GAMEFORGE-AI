import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isCompatibleUeVersion } from './readiness';
import type { AssetVerificationRecord, QAErrorItem } from './types';

function execFileWithAbort(
  command: string,
  args: string[],
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      { timeout: options.timeoutMs ?? 120_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (options.signal) {
          options.signal.removeEventListener('abort', onAbort);
        }
        if (error) {
          const errObj = error as Error & { code?: number | string; killed?: boolean };
          reject({
            stdout: stdout ?? '',
            stderr: stderr ?? '',
            message: errObj.message,
            code: typeof errObj.code === 'number' ? errObj.code : -1,
            aborted: options.signal?.aborted ?? false,
          });
          return;
        }
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '', exitCode: 0 });
      },
    );

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
        setTimeout(() => {
          if (!child.killed) {
            child.kill('SIGKILL');
          }
        }, 1500);
      } catch {
        // Ignore already-exited child
      }
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
      } else {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }
    }
  });
}

export interface DetectedToolchain {
  unrealEngineFound: boolean;
  unrealEnginePath: string | null;
  unrealVersion: string | null;
  ueVersionCompatible: boolean;
  unrealBuildToolPath: string | null;
  unrealEditorCmdPath: string | null;
  runUatPath: string | null;
  hasPythonPlugin: boolean;
  blenderFound: boolean;
  blenderPath: string | null;
  blenderVersion: string | null;
  cppCompilerFound: boolean;
  cppCompilerDetail: string;
  windowsSdkFound: boolean;
  windowsSdkVersion: string | null;
  ollamaBinaryFound: boolean;
  ollamaBinaryVersion: string | null;
}

function readUnrealVersion(ueRoot: string): string | null {
  try {
    const verFile = path.join(ueRoot, 'Engine', 'Build', 'Build.version');
    if (fs.existsSync(verFile)) {
      const parsed = JSON.parse(fs.readFileSync(verFile, 'utf8')) as {
        MajorVersion?: number;
        MinorVersion?: number;
        PatchVersion?: number;
      };
      if (typeof parsed.MajorVersion === 'number' && typeof parsed.MinorVersion === 'number') {
        return `${parsed.MajorVersion}.${parsed.MinorVersion}${typeof parsed.PatchVersion === 'number' ? `.${parsed.PatchVersion}` : ''}`;
      }
    }
  } catch {
    // Fall back to folder name regex below
  }
  const match = ueRoot.match(/UE_(\d+\.\d+)/i);
  return match ? match[1] : null;
}

function readLatestUeLog(projectRoot: string): string {
  const logsDir = path.join(projectRoot, 'Saved', 'Logs');
  if (!fs.existsSync(logsDir)) return '';
  try {
    const candidates = fs
      .readdirSync(logsDir)
      .filter((f) => f.toLowerCase().endsWith('.log'))
      .map((f) => {
        const full = path.join(logsDir, f);
        return { full, mtime: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtime - a.mtime);
    if (candidates.length === 0) return '';
    return fs.readFileSync(candidates[0].full, 'utf8');
  } catch {
    return '';
  }
}

function detectWindowsSdk(): { found: boolean; version: string | null } {
  if (process.platform !== 'win32') {
    return { found: false, version: null };
  }
  const sdkInclude = 'C:\\Program Files (x86)\\Windows Kits\\10\\Include';
  if (!fs.existsSync(sdkInclude)) {
    return { found: false, version: null };
  }
  try {
    const versions = fs
      .readdirSync(sdkInclude)
      .filter((d) => /^10\.0\.\d+\.\d+$/.test(d))
      .sort()
      .reverse();
    if (versions.length > 0) {
      return { found: true, version: versions[0] };
    }
  } catch {
    // Ignore permission errors
  }
  return { found: false, version: null };
}

export class BuildManager {
  async detectToolchain(
    customUePath?: string,
    customBlenderPath?: string,
  ): Promise<DetectedToolchain> {
    const ueCandidates = [
      customUePath,
      'C:\\Program Files\\Epic Games\\UE_5.5',
      'C:\\Program Files\\Epic Games\\UE_5.4',
      'C:\\Program Files\\Epic Games\\UE_5.3',
      'D:\\Program Files\\Epic Games\\UE_5.5',
      'D:\\Program Files\\Epic Games\\UE_5.4',
      '/opt/UnrealEngine',
    ].filter((p): p is string => Boolean(p && p.trim()));

    let foundUeRoot: string | null = null;
    let foundUeVersion: string | null = null;
    let foundUbt: string | null = null;
    let foundEditorCmd: string | null = null;
    let foundRunUat: string | null = null;
    let hasPythonPlugin = false;

    for (const candidate of ueCandidates) {
      const ubtWin = path.join(candidate, 'Engine', 'Binaries', 'DotNET', 'UnrealBuildTool', 'UnrealBuildTool.exe');
      const ubtLin = path.join(candidate, 'Engine', 'Build', 'BatchFiles', 'Linux', 'Build.sh');
      const editorWin = path.join(candidate, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe');
      const uatWin = path.join(candidate, 'Engine', 'Build', 'BatchFiles', 'RunUAT.bat');
      const pyPlugin = path.join(candidate, 'Engine', 'Plugins', 'Experimental', 'PythonScriptPlugin', 'PythonScriptPlugin.uplugin');

      if (fs.existsSync(ubtWin) || fs.existsSync(ubtLin)) {
        foundUeRoot = candidate;
        foundUeVersion = readUnrealVersion(candidate);
        foundUbt = fs.existsSync(ubtWin) ? ubtWin : ubtLin;
        foundEditorCmd = fs.existsSync(editorWin) ? editorWin : null;
        foundRunUat = fs.existsSync(uatWin) ? uatWin : null;
        hasPythonPlugin = fs.existsSync(pyPlugin);
        break;
      }
    }

    let blenderFound = false;
    let blenderPath: string | null = null;
    let blenderVersion: string | null = null;

    const blenderCandidates = [
      customBlenderPath,
      'blender',
      'C:\\Program Files\\Blender Foundation\\Blender 4.3\\blender.exe',
      'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
      '/usr/bin/blender',
    ].filter((p): p is string => Boolean(p && p.trim()));

    for (const bin of blenderCandidates) {
      try {
        const { stdout } = await execFileWithAbort(bin, ['--version'], { timeoutMs: 2500 });
        if (stdout.toLowerCase().includes('blender')) {
          blenderFound = true;
          blenderPath = bin;
          blenderVersion = stdout.trim().split('\n')[0];
          break;
        }
      } catch {
        // Continue probing next candidate
      }
    }

    let cppCompilerFound = false;
    let cppCompilerDetail = 'Visual Studio 2022 C++ Build Tools not detected';
    if (process.platform === 'win32') {
      const vsWhere = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe';
      if (fs.existsSync(vsWhere)) {
        try {
          const { stdout } = await execFileWithAbort(
            vsWhere,
            [
              '-latest',
              '-products',
              '*',
              '-requires',
              'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
              '-property',
              'displayName',
            ],
            { timeoutMs: 2500 },
          );
          if (stdout.trim()) {
            cppCompilerFound = true;
            cppCompilerDetail = stdout.trim();
          }
        } catch {
          cppCompilerDetail = 'Visual Studio C++ Build Tools (VC.Tools.x86.x64) not found';
        }
      } else {
        cppCompilerDetail = 'Visual Studio Installer (vswhere.exe) not found';
      }
    } else {
      try {
        const { stdout } = await execFileWithAbort('g++', ['--version'], { timeoutMs: 2000 });
        cppCompilerFound = true;
        cppCompilerDetail = `${stdout.split('\n')[0]} (Linux host; Windows MSVC required for Win64 UE5 builds)`;
      } catch {
        cppCompilerDetail = 'MSVC C++ Build Tools require Windows host';
      }
    }

    const sdkInfo = detectWindowsSdk();

    let ollamaBinaryFound = false;
    let ollamaBinaryVersion: string | null = null;
    const ollamaCandidates = [
      'ollama',
      process.env.LOCALAPPDATA
        ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Ollama', 'ollama.exe')
        : '',
    ].filter(Boolean);
    for (const bin of ollamaCandidates) {
      try {
        const { stdout } = await execFileWithAbort(bin, ['--version'], { timeoutMs: 2000 });
        if (stdout.trim()) {
          ollamaBinaryFound = true;
          ollamaBinaryVersion = stdout.trim().split('\n')[0];
          break;
        }
      } catch {
        // Probe next candidate
      }
    }

    return {
      unrealEngineFound: Boolean(foundUeRoot),
      unrealEnginePath: foundUeRoot,
      unrealVersion: foundUeVersion,
      ueVersionCompatible: isCompatibleUeVersion(foundUeVersion),
      unrealBuildToolPath: foundUbt,
      unrealEditorCmdPath: foundEditorCmd,
      runUatPath: foundRunUat,
      hasPythonPlugin,
      blenderFound,
      blenderPath,
      blenderVersion,
      cppCompilerFound,
      cppCompilerDetail,
      windowsSdkFound: sdkInfo.found,
      windowsSdkVersion: sdkInfo.version,
      ollamaBinaryFound,
      ollamaBinaryVersion,
    };
  }

  async runBlenderScript(
    blenderPath: string | null,
    scriptPath: string,
    exportDir: string,
    signal?: AbortSignal,
  ): Promise<{ executed: boolean; success: boolean; output: string }> {
    if (!blenderPath || !fs.existsSync(scriptPath)) {
      return {
        executed: false,
        success: false,
        output: !blenderPath
          ? 'Blender binary not detected on current host.'
          : `Blender script not found: ${scriptPath}`,
      };
    }
    fs.mkdirSync(exportDir, { recursive: true });
    try {
      const { stdout, stderr } = await execFileWithAbort(
        blenderPath,
        ['--background', '--python-exit-code', '1', '--python', scriptPath, '--', '--out', exportDir],
        { timeoutMs: 120000, signal },
      );
      const combined = `${stdout}\n${stderr}`.trim();
      const hasPyError = /traceback \(most recent call last\):/i.test(combined);
      return {
        executed: true,
        success: !hasPyError,
        output: combined,
      };
    } catch (err) {
      const execErr = err as { stdout?: string; stderr?: string; message?: string };
      return {
        executed: true,
        success: false,
        output: `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}\n${execErr.message ?? ''}`.trim(),
      };
    }
  }

  verifyExportedAssets(projectRoot: string, relDir = 'Assets/Exports'): AssetVerificationRecord[] {
    const dir = path.join(projectRoot, relDir);
    if (!fs.existsSync(dir)) return [];

    const imported = new Set<string>();
    const manifestPath = path.join(dir, 'import_manifest.json');
    if (fs.existsSync(manifestPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
          importedAssets?: Array<{ file?: string; imported?: boolean }>;
        };
        for (const item of parsed.importedAssets ?? []) {
          if (item.imported && item.file) imported.add(item.file.toLowerCase());
        }
      } catch {
        // Ignore malformed manifest
      }
    }

    const out: AssetVerificationRecord[] = [];
    for (const fname of fs.readdirSync(dir).sort()) {
      if (!/\.(fbx|gltf|glb)$/i.test(fname)) continue;
      const full = path.join(dir, fname);
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      out.push({
        fileName: fname,
        relativePath: `${relDir}/${fname}`.replace(/\\/g, '/'),
        sizeBytes: stat.size,
        nonEmpty: stat.size > 0,
        importedIntoUe5: imported.has(fname.toLowerCase()),
      });
    }
    return out;
  }

  async runUe5PythonScript(
    uprojectPath: string,
    scriptPath: string,
    toolchain: DetectedToolchain,
    signal?: AbortSignal,
  ): Promise<{ executed: boolean; success: boolean; output: string }> {
    if (!toolchain.unrealEditorCmdPath || !fs.existsSync(uprojectPath) || !fs.existsSync(scriptPath)) {
      return {
        executed: false,
        success: false,
        output: 'UnrealEditor-Cmd.exe, .uproject, or Python script missing on current host.',
      };
    }
    if (!toolchain.hasPythonPlugin) {
      return {
        executed: false,
        success: false,
        output: 'PythonScriptPlugin not detected in this Unreal Engine installation.',
      };
    }
    try {
      const { stdout, stderr } = await execFileWithAbort(
        toolchain.unrealEditorCmdPath,
        [uprojectPath, `-ExecutePythonScript=${scriptPath}`, '-unattended', '-nopause', '-NullRHI', '-Log'],
        { timeoutMs: 180000, signal },
      );
      const latestLog = readLatestUeLog(path.dirname(uprojectPath));
      const combined = `${stdout}\n${stderr}`.trim();
      const hasPyError = /logpython:\s*error:|traceback \(most recent call last\):/i.test(
        `${combined}\n${latestLog}`,
      );
      return {
        executed: true,
        success: !hasPyError,
        output: combined,
      };
    } catch (err) {
      const execErr = err as { stdout?: string; stderr?: string; message?: string };
      return {
        executed: true,
        success: false,
        output: `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}\n${execErr.message ?? ''}`.trim(),
      };
    }
  }

  async runUe5AutomationTests(
    uprojectPath: string,
    projectName: string,
    toolchain: DetectedToolchain,
    signal?: AbortSignal,
  ): Promise<{ executed: boolean; success: boolean; output: string }> {
    if (!toolchain.unrealEditorCmdPath || !fs.existsSync(uprojectPath)) {
      return {
        executed: false,
        success: false,
        output: 'UnrealEditor-Cmd.exe not found on current host.',
      };
    }
    try {
      const { stdout, stderr } = await execFileWithAbort(
        toolchain.unrealEditorCmdPath,
        [
          uprojectPath,
          `-ExecCmds=Automation RunTests ${projectName}; Quit`,
          '-unattended',
          '-nopause',
          '-NullRHI',
          '-Log',
        ],
        { timeoutMs: 240000, signal },
      );
      const latestLog = readLatestUeLog(path.dirname(uprojectPath));
      const combined = `${stdout}\n${stderr}`.trim();
      const searchable = `${combined}\n${latestLog}`;
      const hasFailure = /test failed|result=\{fail\}/i.test(searchable);
      const hasEvidence = /test completed|result=\{success\}/i.test(searchable);
      return {
        executed: true,
        success: !hasFailure && hasEvidence,
        output: hasEvidence
          ? combined
          : `${combined}\nNo positive UE5 automation test completion marker found in output/logs.`.trim(),
      };
    } catch (err) {
      const execErr = err as { stdout?: string; stderr?: string; message?: string };
      return {
        executed: true,
        success: false,
        output: `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}\n${execErr.message ?? ''}`.trim(),
      };
    }
  }

  async runUnrealBuild(
    uprojectPath: string,
    projectName: string,
    toolchain: DetectedToolchain,
    signal?: AbortSignal,
  ): Promise<{
    executed: boolean;
    success: boolean;
    output: string;
    parsedErrors: QAErrorItem[];
  }> {
    if (!toolchain.unrealBuildToolPath || !fs.existsSync(uprojectPath)) {
      return {
        executed: false,
        success: false,
        output: 'UnrealBuildTool binary not found on current host. Static QA performed; run Build on Windows with UE5 installed.',
        parsedErrors: [],
      };
    }

    try {
      const args =
        process.platform === 'win32'
          ? [`${projectName}Editor`, 'Win64', 'Development', `-Project=${uprojectPath}`, '-WaitMutex', '-FromMsBuild']
          : [`${projectName}Editor`, 'Linux', 'Development', `-Project=${uprojectPath}`];

      const bin = toolchain.unrealBuildToolPath.toLowerCase().endsWith('.dll')
        ? 'dotnet'
        : toolchain.unrealBuildToolPath;
      const finalArgs =
        bin === 'dotnet' ? [toolchain.unrealBuildToolPath, ...args] : args;

      const { stdout, stderr } = await execFileWithAbort(bin, finalArgs, {
        timeoutMs: 180000,
        signal,
      });

      return {
        executed: true,
        success: true,
        output: `${stdout}\n${stderr}`.trim(),
        parsedErrors: [],
      };
    } catch (err) {
      const execErr = err as { stdout?: string; stderr?: string; message?: string };
      const combined = `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}\n${execErr.message ?? ''}`;
      const parsedErrors = this.parseCompilerErrors(combined);
      return {
        executed: true,
        success: false,
        output: combined.trim(),
        parsedErrors,
      };
    }
  }

  parseCompilerErrors(buildOutput: string): QAErrorItem[] {
    const errors: QAErrorItem[] = [];
    const lines = buildOutput.split('\n');
    for (const line of lines) {
      const match = line.match(/([^\s:]+\.(?:h|cpp|cs))\((\d+)\).*?:\s*(?:fatal )?error\s+[A-Z0-9]+:\s*(.+)/i);
      if (match) {
        errors.push({
          id: `ubt_${errors.length + 1}`,
          severity: 'critical',
          category: 'cpp_syntax',
          filePath: match[1],
          line: Number(match[2]),
          message: match[3].trim(),
          suggestedFix: 'Inspect syntax/include at reported line and patch with Coding Model.',
        });
      }
    }
    return errors;
  }
}
