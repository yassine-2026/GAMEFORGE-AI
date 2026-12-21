import fs from 'node:fs';
import path from 'node:path';
import type {
  GameExecutionPlan,
  GameProjectRecord,
  GameSpecification,
  GeneratedProjectFile,
  QAReport,
} from './types';

function assertSafeSlug(slug: string): string {
  const clean = slug.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!clean || clean !== slug) {
    throw new Error(`Invalid project slug: "${slug}"`);
  }
  return clean;
}

export function resolveInsideBase(baseDir: string, relativePath: string): string {
  const normalizedBase = path.resolve(baseDir);
  const resolved = path.resolve(normalizedBase, relativePath);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error(`Path traversal blocked: "${relativePath}" escapes "${normalizedBase}"`);
  }
  return resolved;
}

export class ProjectManager {
  private projectsRoot: string;

  constructor(projectsRoot = path.resolve(process.cwd(), 'workspace', 'projects')) {
    this.projectsRoot = path.resolve(projectsRoot);
    fs.mkdirSync(this.projectsRoot, { recursive: true });
  }

  getProjectsRoot(): string {
    return this.projectsRoot;
  }

  getProjectDir(slug: string): string {
    const safe = assertSafeSlug(slug);
    return resolveInsideBase(this.projectsRoot, safe);
  }

  saveGeneratedProject(
    spec: GameSpecification,
    plan: GameExecutionPlan,
    files: GeneratedProjectFile[],
    qaReport: QAReport,
    executionLogText: string,
    backups: Array<{ backupId: string; filePath: string; content: string }> = [],
  ): GameProjectRecord {
    const projectDir = this.getProjectDir(spec.projectSlug);
    fs.mkdirSync(projectDir, { recursive: true });

    const allRelativePaths: string[] = [];

    for (const file of files) {
      const targetPath = resolveInsideBase(projectDir, file.relativePath);
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
      fs.writeFileSync(targetPath, file.content, 'utf8');
      allRelativePaths.push(file.relativePath);
    }

    const updatedSpec: GameSpecification = {
      ...spec,
      projectFiles: allRelativePaths,
    };

    const metaFiles: Array<[string, string]> = [
      ['game_specification.json', JSON.stringify(updatedSpec, null, 2)],
      ['execution_plan.json', JSON.stringify(plan, null, 2)],
      ['qa/report.json', JSON.stringify(qaReport, null, 2)],
      ['logs/execution.log', executionLogText],
      [
        'logs/errors.log',
        qaReport.failedChecks.length > 0
          ? qaReport.failedChecks.map((e) => `[${e.severity}] ${e.filePath}: ${e.message}`).join('\n')
          : 'No unresolved errors.\n',
      ],
    ];

    for (const [rel, content] of metaFiles) {
      const dest = resolveInsideBase(projectDir, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content, 'utf8');
    }

    for (const bkp of backups) {
      const dest = resolveInsideBase(projectDir, path.join('backups', bkp.backupId, bkp.filePath));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, bkp.content, 'utf8');
    }

    const existingMetaPath = resolveInsideBase(projectDir, 'project.meta.json');
    let createdAt = new Date().toISOString();
    let exportLocation: string | null = null;
    if (fs.existsSync(existingMetaPath)) {
      try {
        const prev = JSON.parse(fs.readFileSync(existingMetaPath, 'utf8')) as GameProjectRecord;
        createdAt = prev.createdAt || createdAt;
        exportLocation = prev.exportLocation ?? null;
      } catch {
        // Ignore malformed legacy metadata
      }
    }

    const record: GameProjectRecord = {
      id: updatedSpec.projectSlug,
      name: updatedSpec.projectName,
      slug: updatedSpec.projectSlug,
      rootPath: projectDir,
      createdAt,
      updatedAt: new Date().toISOString(),
      status: qaReport.overallPassed ? 'qa_passed' : 'qa_issues',
      specification: updatedSpec,
      plan,
      qaReport,
      fileCount: allRelativePaths.length,
      backupCount: backups.length,
      exportLocation,
    };

    fs.writeFileSync(existingMetaPath, JSON.stringify(record, null, 2), 'utf8');
    return record;
  }

  listProjects(): GameProjectRecord[] {
    if (!fs.existsSync(this.projectsRoot)) {
      return [];
    }
    const entries = fs.readdirSync(this.projectsRoot, { withFileTypes: true });
    const records: GameProjectRecord[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(this.projectsRoot, entry.name, 'project.meta.json');
      if (fs.existsSync(metaPath)) {
        try {
          records.push(JSON.parse(fs.readFileSync(metaPath, 'utf8')) as GameProjectRecord);
        } catch {
          // Skip invalid entry
        }
      }
    }
    return records.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getProject(slug: string): {
    record: GameProjectRecord;
    files: Array<{ relativePath: string; sizeBytes: number }>;
  } | null {
    const projectDir = this.getProjectDir(slug);
    const metaPath = resolveInsideBase(projectDir, 'project.meta.json');
    if (!fs.existsSync(metaPath)) {
      return null;
    }
    const record = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as GameProjectRecord;
    const files: Array<{ relativePath: string; sizeBytes: number }> = [];

    const walk = (dir: string) => {
      for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
          walk(full);
        } else {
          files.push({
            relativePath: path.relative(projectDir, full).replace(/\\/g, '/'),
            sizeBytes: fs.statSync(full).size,
          });
        }
      }
    };
    walk(projectDir);

    return { record, files };
  }

  readProjectFile(slug: string, relativePath: string): string {
    const projectDir = this.getProjectDir(slug);
    const target = resolveInsideBase(projectDir, relativePath);
    if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
      throw new Error(`File not found: ${relativePath}`);
    }
    return fs.readFileSync(target, 'utf8');
  }

  updateExportLocation(slug: string, exportLocation: string): GameProjectRecord | null {
    const projectDir = this.getProjectDir(slug);
    const metaPath = resolveInsideBase(projectDir, 'project.meta.json');
    if (!fs.existsSync(metaPath)) return null;
    const record = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as GameProjectRecord;
    record.exportLocation = exportLocation;
    record.status = 'exported';
    record.updatedAt = new Date().toISOString();
    fs.writeFileSync(metaPath, JSON.stringify(record, null, 2), 'utf8');
    return record;
  }

  saveModificationSnapshot(
    slug: string,
    relativePaths?: string[],
  ): { timestamp: string; backupDir: string; backedUpFiles: string[] } {
    const projectDir = this.getProjectDir(slug);
    if (!fs.existsSync(projectDir)) {
      throw new Error(`Project directory not found for snapshot: ${slug}`);
    }
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = resolveInsideBase(projectDir, path.join('.gameforge_backups', timestamp));
    fs.mkdirSync(backupDir, { recursive: true });

    const targets = relativePaths && relativePaths.length > 0
      ? relativePaths
      : ['game_specification.json', 'Config/VehicleTuning.json', 'Config/TrackSpec.json', 'Config/SceneDirectorSpec.json'];

    const backedUpFiles: string[] = [];
    for (const rel of targets) {
      try {
        const src = resolveInsideBase(projectDir, rel);
        if (fs.existsSync(src) && fs.statSync(src).isFile()) {
          const dst = resolveInsideBase(backupDir, rel);
          fs.mkdirSync(path.dirname(dst), { recursive: true });
          fs.copyFileSync(src, dst);
          backedUpFiles.push(rel);
        }
      } catch {
        // Ignore unsafe or missing relative paths cleanly
      }
    }
    return { timestamp, backupDir, backedUpFiles };
  }

  deleteProject(slug: string): boolean {
    const projectDir = this.getProjectDir(slug);
    if (!fs.existsSync(projectDir)) {
      return false;
    }
    fs.rmSync(projectDir, { recursive: true, force: true });
    return true;
  }
}
