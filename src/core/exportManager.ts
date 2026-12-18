import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import type { DetectedToolchain } from './buildManager';
import { ProjectManager, resolveInsideBase } from './projectManager';

const execFileAsync = promisify(execFile);

export interface ExportResult {
  ok: boolean;
  mode: 'win64_packaged_exe' | 'ue5_project_zip' | 'failed';
  outputPath: string | null;
  zipBuffer?: Buffer;
  fileName?: string;
  message: string;
}

export class ExportManager {
  async packageWin64(
    slug: string,
    projectManager: ProjectManager,
    toolchain: DetectedToolchain,
  ): Promise<ExportResult> {
    const project = projectManager.getProject(slug);
    if (!project) {
      return {
        ok: false,
        mode: 'failed',
        outputPath: null,
        message: `Project "${slug}" does not exist.`,
      };
    }

    if (!project.record.qaReport?.overallPassed) {
      return {
        ok: false,
        mode: 'failed',
        outputPath: null,
        message: 'Cannot package Win64 build while Auto QA reports unresolved errors.',
      };
    }

    const uprojectPath = resolveInsideBase(
      project.record.rootPath,
      `${project.record.name}.uproject`,
    );

    if (!toolchain.runUatPath || process.platform !== 'win32') {
      return {
        ok: false,
        mode: 'failed',
        outputPath: null,
        message:
          'Win64 .exe packaging requires Unreal Engine 5 RunUAT.bat on Windows. Use "Export UE5 Source Bundle (.zip)" to transfer this complete Unreal Engine 5 project to your Windows workstation.',
      };
    }

    const archiveDir = path.join(project.record.rootPath, 'Packaged', 'Win64');
    fs.mkdirSync(archiveDir, { recursive: true });

    try {
      await execFileAsync(
        toolchain.runUatPath,
        [
          'BuildCookRun',
          `-project=${uprojectPath}`,
          '-noP4',
          '-platform=Win64',
          '-clientconfig=Shipping',
          '-cook',
          '-build',
          '-stage',
          '-pak',
          '-archive',
          `-archivedirectory=${archiveDir}`,
        ],
        { timeout: 600000 },
      );

      const exeCandidate = path.join(archiveDir, 'Windows', `${project.record.name}.exe`);
      if (!fs.existsSync(exeCandidate)) {
        return {
          ok: false,
          mode: 'failed',
          outputPath: null,
          message: `RunUAT completed but expected executable was not found at ${exeCandidate}.`,
        };
      }

      projectManager.updateExportLocation(slug, archiveDir);
      return {
        ok: true,
        mode: 'win64_packaged_exe',
        outputPath: archiveDir,
        message: `Packaged playable Windows build at ${archiveDir}`,
      };
    } catch (err) {
      return {
        ok: false,
        mode: 'failed',
        outputPath: null,
        message: `Win64 packaging failed: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
  }

  async createProjectZipBundle(
    slug: string,
    projectManager: ProjectManager,
  ): Promise<ExportResult> {
    const project = projectManager.getProject(slug);
    if (!project) {
      return {
        ok: false,
        mode: 'failed',
        outputPath: null,
        message: `Project "${slug}" not found.`,
      };
    }

    const zip = new JSZip();
    for (const fileInfo of project.files) {
      const fullPath = resolveInsideBase(project.record.rootPath, fileInfo.relativePath);
      const content = fs.readFileSync(fullPath);
      zip.file(`${project.record.name}/${fileInfo.relativePath}`, content);
    }

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    const fileName = `${project.record.name}-UE5-Project.zip`;
    const exportsDir = resolveInsideBase(project.record.rootPath, 'Exports');
    fs.mkdirSync(exportsDir, { recursive: true });
    const savedZipPath = resolveInsideBase(exportsDir, fileName);
    fs.writeFileSync(savedZipPath, zipBuffer);

    projectManager.updateExportLocation(slug, savedZipPath);

    return {
      ok: true,
      mode: 'ue5_project_zip',
      outputPath: savedZipPath,
      zipBuffer,
      fileName,
      message: `Created complete UE5 source & scripts archive (${fileName}).`,
    };
  }

  async createWindowsStudioBundle(repoRoot = process.cwd()): Promise<{
    zipBuffer: Buffer;
    fileName: string;
  }> {
    const zip = new JSZip();
    const dirsToInclude = [
      'windows-studio',
      'docs',
      'src',
      'python',
      'ue5-test-project',
      '.github',
    ];
    const rootFiles = [
      'package.json',
      'package-lock.json',
      'index.html',
      'tsconfig.json',
      'vite.config.ts',
      'server.ts',
      'metadata.json',
      '.gitignore',
      'README.md',
      'INSTALLATION.md',
      'BUILD_WINDOWS.md',
      'TESTING.md',
      'TROUBLESHOOTING.md',
    ];

    for (const f of rootFiles) {
      const absFile = path.resolve(repoRoot, f);
      if (fs.existsSync(absFile)) {
        zip.file(`GAMEFORGE-AI-Windows/${f}`, fs.readFileSync(absFile));
      }
    }

    for (const relDir of dirsToInclude) {
      const absDir = path.resolve(repoRoot, relDir);
      if (!fs.existsSync(absDir)) continue;
      const walk = (dir: string) => {
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          if (item.name === 'target' || item.name === 'node_modules' || item.name === '__pycache__') {
            continue;
          }
          const full = path.join(dir, item.name);
          if (item.isDirectory()) {
            walk(full);
          } else {
            const relInside = path.relative(repoRoot, full).replace(/\\/g, '/');
            zip.file(`GAMEFORGE-AI-Windows/${relInside}`, fs.readFileSync(full));
          }
        }
      };
      walk(absDir);
    }

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    return {
      zipBuffer,
      fileName: 'GAMEFORGE-AI-Windows-Studio-Source.zip',
    };
  }
}
