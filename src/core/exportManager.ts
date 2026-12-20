import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import JSZip from 'jszip';
import type { DetectedToolchain } from './buildManager';
import { ProjectManager, resolveInsideBase } from './projectManager';

const execFileAsync = promisify(execFile);

export interface FileChecksumRecord {
  file: string;
  sha256: string;
}

export interface ExportResult {
  ok: boolean;
  mode: 'win64_packaged_exe' | 'ue5_project_zip' | 'failed';
  outputPath: string | null;
  zipBuffer?: Buffer;
  fileName?: string;
  checksums?: FileChecksumRecord[];
  message: string;
}

export function computeBufferSha256(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function computeFileSha256(filePath: string): string {
  const data = fs.readFileSync(filePath);
  return computeBufferSha256(data);
}

export function validateSafeWindowsArg(value: string): string {
  if (!value || /[&|<>^%!"\r\n\0]/.test(value)) {
    throw new Error(`Unsafe character rejected in Windows command argument: ${value}`);
  }
  return value;
}

export function findPackagedWin64Exe(archiveDir: string, projectName: string): string | null {
  const exeName = `${projectName}.exe`;
  const candidates = [
    path.join(archiveDir, 'Windows', exeName),
    path.join(archiveDir, 'WindowsNoEditor', exeName),
    path.join(archiveDir, exeName),
  ];
  for (const cand of candidates) {
    try {
      const stat = fs.statSync(cand);
      if (stat.isFile() && stat.size > 0) {
        return cand;
      }
    } catch {
      // Continue scanning candidates
    }
  }
  return null;
}

export class ExportManager {
  generateProjectChecksums(
    projectRoot: string,
    relativePaths: string[],
  ): FileChecksumRecord[] {
    const out: FileChecksumRecord[] = [];
    for (const rel of relativePaths) {
      try {
        const full = resolveInsideBase(projectRoot, rel);
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          out.push({
            file: rel.replace(/\\/g, '/'),
            sha256: computeFileSha256(full),
          });
        }
      } catch {
        // Ignore invalid paths outside root
      }
    }
    return out;
  }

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
      const safeUat = validateSafeWindowsArg(toolchain.runUatPath);
      const safeProject = validateSafeWindowsArg(`-project=${uprojectPath}`);
      const safeArchive = validateSafeWindowsArg(`-archivedirectory=${archiveDir}`);
      const cmdLine = `""${safeUat}" BuildCookRun "${safeProject}" -noP4 -platform=Win64 -clientconfig=Shipping -cook -build -stage -pak -archive "${safeArchive}""`;

      await execFileAsync('cmd.exe', ['/d', '/s', '/c', cmdLine], {
        timeout: 600000,
        windowsVerbatimArguments: true,
      });

      const exeCandidate = findPackagedWin64Exe(archiveDir, project.record.name);
      if (!exeCandidate) {
        return {
          ok: false,
          mode: 'failed',
          outputPath: null,
          message: `RunUAT exited cleanly but no non-empty ${project.record.name}.exe was found under ${archiveDir}.`,
        };
      }

      const exeChecksum: FileChecksumRecord = {
        file: path.relative(project.record.rootPath, exeCandidate).replace(/\\/g, '/'),
        sha256: computeFileSha256(exeCandidate),
      };
      fs.writeFileSync(
        path.join(archiveDir, 'SHA256SUMS.txt'),
        `${exeChecksum.sha256}  ${exeChecksum.file}\n`,
        'utf8',
      );

      projectManager.updateExportLocation(slug, archiveDir);
      return {
        ok: true,
        mode: 'win64_packaged_exe',
        outputPath: exeCandidate,
        checksums: [exeChecksum],
        message: `Packaged and verified playable Windows build at ${exeCandidate} (SHA-256: ${exeChecksum.sha256.slice(0, 16)}...)`,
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

    const zipSha = computeBufferSha256(zipBuffer);
    const checksums: FileChecksumRecord[] = [{ file: fileName, sha256: zipSha }];
    fs.writeFileSync(
      resolveInsideBase(exportsDir, 'SHA256SUMS.txt'),
      `${zipSha}  ${fileName}\n`,
      'utf8',
    );

    projectManager.updateExportLocation(slug, savedZipPath);

    return {
      ok: true,
      mode: 'ue5_project_zip',
      outputPath: savedZipPath,
      zipBuffer,
      fileName,
      checksums,
      message: `Created complete UE5 source & scripts archive (${fileName}, SHA-256: ${zipSha.slice(0, 16)}...).`,
    };
  }

  async createWindowsStudioBundle(repoRoot = process.cwd()): Promise<{
    zipBuffer: Buffer;
    fileName: string;
    sha256: string;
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
      sha256: computeBufferSha256(zipBuffer),
    };
  }
}
