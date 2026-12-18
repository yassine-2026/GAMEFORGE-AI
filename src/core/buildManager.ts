import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { QAErrorItem } from './types';

const execFileAsync = promisify(execFile);

export interface DetectedToolchain {
  unrealEngineFound: boolean;
  unrealEnginePath: string | null;
  unrealBuildToolPath: string | null;
  unrealEditorCmdPath: string | null;
  runUatPath: string | null;
  blenderFound: boolean;
  blenderPath: string | null;
  blenderVersion: string | null;
  cppCompilerFound: boolean;
  cppCompilerDetail: string;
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
      '/opt/UnrealEngine',
    ].filter((p): p is string => Boolean(p && p.trim()));

    let foundUeRoot: string | null = null;
    let foundUbt: string | null = null;
    let foundEditorCmd: string | null = null;
    let foundRunUat: string | null = null;

    for (const candidate of ueCandidates) {
      const ubtWin = path.join(candidate, 'Engine', 'Binaries', 'DotNET', 'UnrealBuildTool', 'UnrealBuildTool.exe');
      const ubtLin = path.join(candidate, 'Engine', 'Build', 'BatchFiles', 'Linux', 'Build.sh');
      const editorWin = path.join(candidate, 'Engine', 'Binaries', 'Win64', 'UnrealEditor-Cmd.exe');
      const uatWin = path.join(candidate, 'Engine', 'Build', 'BatchFiles', 'RunUAT.bat');

      if (fs.existsSync(ubtWin) || fs.existsSync(ubtLin)) {
        foundUeRoot = candidate;
        foundUbt = fs.existsSync(ubtWin) ? ubtWin : ubtLin;
        foundEditorCmd = fs.existsSync(editorWin) ? editorWin : null;
        foundRunUat = fs.existsSync(uatWin) ? uatWin : null;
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
        const { stdout } = await execFileAsync(bin, ['--version'], { timeout: 2500 });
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
    let cppCompilerDetail = 'Not detected';
    if (process.platform === 'win32') {
      const vsWhere = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe';
      if (fs.existsSync(vsWhere)) {
        try {
          const { stdout } = await execFileAsync(vsWhere, ['-latest', '-property', 'displayName'], { timeout: 2500 });
          if (stdout.trim()) {
            cppCompilerFound = true;
            cppCompilerDetail = stdout.trim();
          }
        } catch {
          cppCompilerDetail = 'Visual Studio C++ Build Tools not found';
        }
      } else {
        cppCompilerDetail = 'Visual Studio Installer (vswhere.exe) not found';
      }
    } else {
      try {
        const { stdout } = await execFileAsync('g++', ['--version'], { timeout: 2000 });
        cppCompilerFound = true;
        cppCompilerDetail = `${stdout.split('\n')[0]} (Linux host; Windows MSVC required for Win64 UE5 builds)`;
      } catch {
        cppCompilerDetail = 'MSVC C++ Build Tools require Windows host';
      }
    }

    return {
      unrealEngineFound: Boolean(foundUeRoot),
      unrealEnginePath: foundUeRoot,
      unrealBuildToolPath: foundUbt,
      unrealEditorCmdPath: foundEditorCmd,
      runUatPath: foundRunUat,
      blenderFound,
      blenderPath,
      blenderVersion,
      cppCompilerFound,
      cppCompilerDetail,
    };
  }

  async runUnrealBuild(
    uprojectPath: string,
    projectName: string,
    toolchain: DetectedToolchain,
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

      const { stdout, stderr } = await execFileAsync(toolchain.unrealBuildToolPath, args, {
        timeout: 180000,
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
