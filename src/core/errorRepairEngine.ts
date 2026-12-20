import { AIModelManager, matchOllamaModel } from './aiModelManager';
import { AutoQAEngine } from './autoQAEngine';
import type {
  AICallRecord,
  GameSpecification,
  GeneratedProjectFile,
  QAErrorItem,
  QAReport,
  RepairAttemptRecord,
} from './types';

export const MAX_REPAIR_ATTEMPTS = 3;

const SEVERITY_RANK: Record<QAErrorItem['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export interface FileBackupEntry {
  backupId: string;
  filePath: string;
  timestamp: string;
  content: string;
}

export function parseUbtCompilerErrors(buildOutput: string): QAErrorItem[] {
  const errors: QAErrorItem[] = [];
  const seen = new Set<string>();
  const lines = buildOutput.split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const msvcMatch = line.match(
      /([^\s*?"<>|]+?\.(?:h|cpp|cs))\((\d+)(?:,\d+)?\)\s*:\s*(?:fatal\s+)?error\s+([A-Z0-9]+)\s*:\s*(.+)/i,
    );
    if (msvcMatch) {
      const fp = msvcMatch[1].replace(/\\/g, '/');
      const ln = Number(msvcMatch[2]);
      const code = msvcMatch[3].toUpperCase();
      const msg = `[${code}] ${msvcMatch[4].trim()}`;
      const sig = `${fp}:${ln}:${msg}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        errors.push({
          id: `ubt_${errors.length + 1}`,
          severity: 'critical',
          category: fp.endsWith('.Build.cs') ? 'dependency' : msg.includes('include') ? 'missing_include' : 'cpp_syntax',
          filePath: fp,
          line: ln,
          message: msg,
          suggestedFix: 'Inspect reported compiler code/line and patch with local coding model.',
        });
      }
      continue;
    }

    const uhtMatch = line.match(
      /([^\s*?"<>|]+?\.(?:h|cpp))\s*\((\d+)\)\s*:\s*Error\s*:\s*(.+)/i,
    );
    if (uhtMatch) {
      const fp = uhtMatch[1].replace(/\\/g, '/');
      const ln = Number(uhtMatch[2]);
      const msg = `[UHT] ${uhtMatch[3].trim()}`;
      const sig = `${fp}:${ln}:${msg}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        errors.push({
          id: `ubt_${errors.length + 1}`,
          severity: 'critical',
          category: 'cpp_syntax',
          filePath: fp,
          line: ln,
          message: msg,
          suggestedFix: 'Fix UE5 reflection macro / .generated.h ordering reported by UnrealHeaderTool.',
        });
      }
      continue;
    }

    const clangMatch = line.match(
      /([^\s:]+\.(?:h|cpp)):(\d+):\d+:\s*(?:fatal\s+)?error:\s*(.+)/i,
    );
    if (clangMatch) {
      const fp = clangMatch[1].replace(/\\/g, '/');
      const ln = Number(clangMatch[2]);
      const msg = clangMatch[3].trim();
      const sig = `${fp}:${ln}:${msg}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        errors.push({
          id: `ubt_${errors.length + 1}`,
          severity: 'critical',
          category: msg.includes('file not found') ? 'missing_include' : 'cpp_syntax',
          filePath: fp,
          line: ln,
          message: msg,
          suggestedFix: 'Inspect syntax/include at reported line and patch with local coding model.',
        });
      }
      continue;
    }

    const lnkMatch = line.match(/(?:\.(?:obj|lib)\s*:\s*)?(?:fatal\s+)?error\s+(LNK\d+)\s*:\s*(.+)/i);
    if (lnkMatch) {
      const msg = `[${lnkMatch[1].toUpperCase()}] ${lnkMatch[2].trim()}`;
      const sig = `Build.cs:0:${msg}`;
      if (!seen.has(sig)) {
        seen.add(sig);
        errors.push({
          id: `ubt_${errors.length + 1}`,
          severity: 'critical',
          category: 'dependency',
          filePath: 'Build.cs',
          message: msg,
          suggestedFix: 'Add missing UE5 module in .Build.cs or implement unresolved symbol.',
        });
      }
    }
  }
  return errors;
}

function stripMarkdownFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:[a-zA-Z0-9_+-]+)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/);
  if (match) return match[1].trim();
  return trimmed.replace(/^```(?:[a-zA-Z0-9_+-]+)?\s*/i, '').replace(/```\s*$/i, '').trim();
}

function formatLineExcerpt(content: string, lineNumber?: number): string {
  if (!lineNumber || lineNumber <= 0) return '';
  const lines = content.split('\n');
  const start = Math.max(0, lineNumber - 15);
  const end = Math.min(lines.length, lineNumber + 15);
  return lines
    .slice(start, end)
    .map((line, i) => `${start + i + 1 === lineNumber ? '>>>' : '   '} ${start + i + 1}: ${line}`)
    .join('\n');
}

export class ErrorRepairEngine {
  private qaEngine = new AutoQAEngine();

  prioritizeErrors(errors: QAErrorItem[]): QAErrorItem[] {
    return [...errors].sort(
      (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity],
    );
  }

  /**
   * Attempts targeted, non-destructive repairs on failed QA items up to MAX_REPAIR_ATTEMPTS.
   * Creates versioned backups before touching any file, prevents deleting existing features,
   * and rolls back if a repair introduces new errors.
   */
  repairProject(
    spec: GameSpecification,
    initialFiles: GeneratedProjectFile[],
    initialReport: QAReport,
    modelUsed = 'deterministic-repair-engine',
  ): {
    files: GeneratedProjectFile[];
    backups: FileBackupEntry[];
    report: QAReport;
    attempts: RepairAttemptRecord[];
  } {
    const workingFiles = initialFiles.map((f) => ({ ...f }));
    const backups: FileBackupEntry[] = [];
    const attempts: RepairAttemptRecord[] = [];
    let currentReport = initialReport;

    for (
      let round = 1;
      round <= MAX_REPAIR_ATTEMPTS && currentReport.failedChecks.length > 0;
      round += 1
    ) {
      const prioritized = this.prioritizeErrors(currentReport.failedChecks);
      const topError = prioritized[0];
      const normErrPath = topError.filePath.replace(/\\/g, '/');
      let targetIndex = workingFiles.findIndex(
        (f) => f.relativePath === normErrPath || f.relativePath.endsWith(normErrPath) || normErrPath.endsWith(f.relativePath),
      );
      if (targetIndex === -1) {
        const baseName = normErrPath.split('/').pop() ?? '';
        const baseMatches = workingFiles
          .map((f, idx) => (baseName && f.relativePath.endsWith(`/${baseName}`) ? idx : -1))
          .filter((idx) => idx >= 0);
        if (baseMatches.length === 1) {
          targetIndex = baseMatches[0];
        }
      }

      if (targetIndex === -1) {
        attempts.push({
          attemptNumber: round,
          timestamp: new Date().toISOString(),
          targetErrorId: topError.id,
          filePath: topError.filePath,
          backupPath: 'none',
          modelUsed,
          summary: `Target file ${topError.filePath} not found for deterministic patch; deferring to AI repair if available.`,
          resolved: false,
          introducedNewErrors: false,
        });
        break;
      }

      const targetFile = workingFiles[targetIndex];
      const backupId = `bkp_r${round}_${Date.now()}`;
      const backupPath = `backups/${backupId}/${targetFile.relativePath}`;
      backups.push({
        backupId,
        filePath: targetFile.relativePath,
        timestamp: new Date().toISOString(),
        content: targetFile.content,
      });

      const patchedContent = this.applyTargetedFix(spec, targetFile, topError);
      if (!patchedContent || patchedContent === targetFile.content) {
        attempts.push({
          attemptNumber: round,
          timestamp: new Date().toISOString(),
          targetErrorId: topError.id,
          filePath: targetFile.relativePath,
          backupPath,
          modelUsed,
          summary: `No deterministic patch rule matched "${topError.message}".`,
          resolved: false,
          introducedNewErrors: false,
        });
        break;
      }

      // Guard against accidental feature deletion (ensure UCLASS/USTRUCT declarations remain)
      const originalClasses = (targetFile.content.match(/\bclass\s+[A-Z0-9_]+\s+[A-Z]/g) ?? []).length;
      const patchedClasses = (patchedContent.match(/\bclass\s+[A-Z0-9_]+\s+[A-Z]/g) ?? []).length;
      if (patchedClasses < originalClasses) {
        attempts.push({
          attemptNumber: round,
          timestamp: new Date().toISOString(),
          targetErrorId: topError.id,
          filePath: targetFile.relativePath,
          backupPath,
          modelUsed,
          summary: 'Patch rejected because it removed existing class declarations.',
          resolved: false,
          introducedNewErrors: false,
        });
        break;
      }

      workingFiles[targetIndex] = {
        ...targetFile,
        content: patchedContent,
      };

      const remainingCompileErrors = currentReport.failedChecks.filter(
        (e) => e.id.startsWith('ubt_') && e.id !== topError.id,
      );
      const nextReport = this.qaEngine.runVerification(spec, workingFiles, {
        unrealEngineDetected: initialReport.unrealEngineDetected,
        compileCheckExecuted: initialReport.compileCheckExecuted,
        compileErrors: remainingCompileErrors,
        assetLimitations: initialReport.remainingLimitations,
      });

      const resolved = !nextReport.failedChecks.some((e) => e.id === topError.id);
      const introducedNewErrors =
        nextReport.failedChecks.length > currentReport.failedChecks.length;

      if (introducedNewErrors) {
        // Rollback safely to backup
        workingFiles[targetIndex] = targetFile;
        attempts.push({
          attemptNumber: round,
          timestamp: new Date().toISOString(),
          targetErrorId: topError.id,
          filePath: targetFile.relativePath,
          backupPath,
          modelUsed,
          summary: 'Rolled back patch because it introduced additional errors.',
          resolved: false,
          introducedNewErrors: true,
        });
        break;
      }

      attempts.push({
        attemptNumber: round,
        timestamp: new Date().toISOString(),
        targetErrorId: topError.id,
        filePath: targetFile.relativePath,
        backupPath,
        modelUsed,
        summary: `Applied targeted fix for ${topError.category}: ${topError.suggestedFix}`,
        resolved,
        introducedNewErrors: false,
      });

      currentReport = {
        ...nextReport,
        repairedErrors: attempts,
      };
    }

    return {
      files: workingFiles,
      backups,
      report: {
        ...currentReport,
        repairedErrors: attempts,
      },
      attempts,
    };
  }

  private applyTargetedFix(
    spec: GameSpecification,
    file: GeneratedProjectFile,
    error: QAErrorItem,
  ): string | null {
    if (error.id.startsWith('qa_missing_chaos_dep') && file.relativePath.endsWith('.Build.cs')) {
      return file.content.replace(
        '"EnhancedInput"',
        '"EnhancedInput",\n\t\t\t"ChaosVehicles",\n\t\t\t"PhysicsCore"',
      );
    }

    if (error.id.startsWith('qa_missing_aimodule_dep') && file.relativePath.endsWith('.Build.cs')) {
      return file.content.replace(
        '"EnhancedInput"',
        '"EnhancedInput",\n\t\t\t"AIModule",\n\t\t\t"NavigationSystem"',
      );
    }

    if (error.id.startsWith('qa_generated_h_order_') && file.relativePath.endsWith('.h')) {
      const baseName = (file.relativePath.split('/').pop() ?? '').replace(/\.h$/, '');
      const genLine = `#include "${baseName}.generated.h"`;
      const lines = file.content.split('\n').filter((l) => l.trim() !== genLine);
      let lastIncludeIdx = -1;
      for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].startsWith('#include')) {
          lastIncludeIdx = i;
        }
      }
      if (lastIncludeIdx >= 0) {
        lines.splice(lastIncludeIdx + 1, 0, genLine);
        return lines.join('\n');
      }
    }

    if (error.id.startsWith('qa_brace_mismatch_') && file.category.startsWith('cpp')) {
      const open = (file.content.match(/\{/g) ?? []).length;
      const close = (file.content.match(/\}/g) ?? []).length;
      if (open === close + 1) {
        return `${file.content.trimEnd()}\n}\n`;
      }
    }

    if (error.id === 'qa_missing_default_map' && file.relativePath === 'Config/DefaultEngine.ini') {
      return `${file.content.trimEnd()}\n[/Script/EngineSettings.GameMapsSettings]\nGameDefaultMap=/Game/Maps/MainWorld.MainWorld\nGlobalDefaultGameMode=/Script/${spec.projectName}.${spec.projectName}GameMode\n`;
    }

    return null;
  }

  /**
   * Executes targeted repairs first deterministically and then via the local Qwen2.5-Coder
   * model on remaining compiler/static defects, preventing repeated identical failing patches.
   */
  async repairProjectWithAI(
    spec: GameSpecification,
    initialFiles: GeneratedProjectFile[],
    initialReport: QAReport,
    options?: {
      modelManager?: AIModelManager;
      coderModelTag?: string;
      enforceSequentialSwap?: boolean;
      ueVersion?: string | null;
      buildOutputExcerpt?: string;
      signal?: AbortSignal;
    },
  ): Promise<{
    files: GeneratedProjectFile[];
    backups: FileBackupEntry[];
    report: QAReport;
    attempts: RepairAttemptRecord[];
    aiCalls: AICallRecord[];
  }> {
    const det = this.repairProject(
      spec,
      initialFiles,
      initialReport,
      'deterministic-repair-engine',
    );
    const workingFiles = det.files.map((f) => ({ ...f }));
    const backups = [...det.backups];
    const attempts = [...det.attempts];
    const aiCalls: AICallRecord[] = [];
    let currentReport = det.report;

    if (currentReport.failedChecks.length === 0 || !options?.modelManager || !options?.coderModelTag) {
      return { files: workingFiles, backups, report: currentReport, attempts, aiCalls };
    }

    const status = await options.modelManager.checkStatus(options.signal);
    const coderMatch = matchOllamaModel(
      status.installedModels,
      options.coderModelTag,
      status.modelDetails,
    );
    if (!status.running || !coderMatch.installed) {
      aiCalls.push({
        id: `ai_repair_${Date.now()}`,
        role: 'coder',
        modelTag: options.coderModelTag,
        task: 'Repair UE5 compiler/QA errors',
        inputPreview: currentReport.failedChecks.map((e) => e.message).join(' | ').slice(0, 160),
        outputPreview: '',
        status: 'AI_GENERATION_BLOCKED',
        durationMs: 0,
        error: !status.running ? (status.error ?? 'Ollama offline') : coderMatch.reason,
        generatedFilePaths: [],
        timestamp: new Date().toISOString(),
      });
      return { files: workingFiles, backups, report: currentReport, attempts, aiCalls };
    }

    const resolvedTag = coderMatch.matchedTag ?? options.coderModelTag;
    const seenSignatures = new Set<string>();
    const startRound = attempts.filter((a) => a.resolved).length + 1;

    for (let round = startRound; round <= MAX_REPAIR_ATTEMPTS && currentReport.failedChecks.length > 0; round += 1) {
      if (options.signal?.aborted) {
        const abortErr = new Error('AI repair aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const topError = this.prioritizeErrors(currentReport.failedChecks)[0];
      const signature = `${topError.filePath}:${topError.line ?? 0}:${topError.message}`;
      if (seenSignatures.has(signature)) {
        break;
      }
      seenSignatures.add(signature);

      const normErrPath = topError.filePath.replace(/\\/g, '/');
      let targetIdx = workingFiles.findIndex(
        (f) =>
          f.relativePath === normErrPath ||
          f.relativePath.endsWith(normErrPath) ||
          normErrPath.endsWith(f.relativePath),
      );
      if (targetIdx === -1) {
        const baseName = normErrPath.split('/').pop() ?? '';
        const baseMatches = workingFiles
          .map((f, idx) => (baseName && f.relativePath.endsWith(`/${baseName}`) ? idx : -1))
          .filter((idx) => idx >= 0);
        if (baseMatches.length === 1) {
          targetIdx = baseMatches[0];
        }
      }
      if (targetIdx === -1) break;

      const targetFile = workingFiles[targetIdx];
      const lineContext = formatLineExcerpt(targetFile.content, topError.line);
      const userPrompt = [
        `UE Version: ${options.ueVersion ?? '5.4'}. Module: ${spec.projectName}.`,
        `File: ${targetFile.relativePath}`,
        topError.line ? `Line: ${topError.line}` : '',
        `Error: ${topError.message}`,
        lineContext ? `\nError Context:\n${lineContext}` : '',
        options.buildOutputExcerpt ? `\nCompiler Log Excerpt:\n${options.buildOutputExcerpt.slice(0, 600)}` : '',
        `\nCurrent code:\n${targetFile.content}`,
      ]
        .filter(Boolean)
        .join('\n');

      const res = await options.modelManager.generateCompletion(
        resolvedTag,
        'You are an Unreal Engine 5 C++ compiler repair specialist. Output ONLY JSON {"patchedContent": "..."} fixing the exact compiler/UHT error while preserving all classes, UPROPERTY/UFUNCTION macros, and without adding TODO stubs or markdown fences.',
        userPrompt,
        {
          formatJson: true,
          temperature: 0.1,
          enforceSequentialSwap: options.enforceSequentialSwap ?? true,
          signal: options.signal,
        },
      );

      let patched = '';
      try {
        const parsed = JSON.parse(res.text) as { patchedContent?: string };
        patched = stripMarkdownFences(parsed.patchedContent ?? '');
      } catch {
        patched = '';
      }

      if (!res.ok || !patched || patched === targetFile.content.trim() || /\b(?:TODO|FIXME)\b/.test(patched)) {
        aiCalls.push({
          id: `ai_repair_${round}_${Date.now()}`,
          role: 'coder',
          modelTag: resolvedTag,
          task: `AI repair for ${targetFile.relativePath}`,
          inputPreview: topError.message.slice(0, 140),
          outputPreview: res.text.slice(0, 200),
          status: 'FAILED',
          durationMs: res.durationMs,
          error: res.error ?? 'Invalid repair JSON, stub output, or no change produced',
          generatedFilePaths: [],
          timestamp: new Date().toISOString(),
        });
        break;
      }

      const originalClasses = (targetFile.content.match(/\bclass\s+[A-Z0-9_]+\s+[A-Z]/g) ?? []).length;
      const patchedClasses = (patched.match(/\bclass\s+[A-Z0-9_]+\s+[A-Z]/g) ?? []).length;
      if (patchedClasses < originalClasses) {
        break;
      }

      const backupId = `bkp_ai_r${round}_${Date.now()}`;
      const backupPath = `backups/${backupId}/${targetFile.relativePath}`;
      backups.push({
        backupId,
        filePath: targetFile.relativePath,
        timestamp: new Date().toISOString(),
        content: targetFile.content,
      });

      workingFiles[targetIdx] = { ...targetFile, content: `${patched}\n` };
      const remainingCompileErrors = currentReport.failedChecks.filter(
        (e) => e.id.startsWith('ubt_') && e.filePath !== topError.filePath,
      );
      const nextReport = this.qaEngine.runVerification(spec, workingFiles, {
        unrealEngineDetected: initialReport.unrealEngineDetected,
        compileCheckExecuted: initialReport.compileCheckExecuted,
        compileErrors: remainingCompileErrors,
        assetLimitations: initialReport.remainingLimitations,
      });

      const resolved = !nextReport.failedChecks.some((e) => e.id === topError.id);
      const introducedNew = nextReport.failedChecks.length > currentReport.failedChecks.length;
      if (introducedNew) {
        workingFiles[targetIdx] = targetFile;
      } else {
        currentReport = nextReport;
      }

      aiCalls.push({
        id: `ai_repair_${round}_${Date.now()}`,
        role: 'coder',
        modelTag: resolvedTag,
        task: `AI repair for ${targetFile.relativePath}`,
        inputPreview: topError.message.slice(0, 140),
        outputPreview: patched.slice(0, 200),
        status: introducedNew ? 'FAILED' : 'SUCCESS',
        durationMs: res.durationMs,
        error: introducedNew ? 'Rolled back AI patch because new errors were introduced' : undefined,
        generatedFilePaths: introducedNew ? [] : [targetFile.relativePath],
        timestamp: new Date().toISOString(),
      });

      attempts.push({
        attemptNumber: round,
        timestamp: new Date().toISOString(),
        targetErrorId: topError.id,
        filePath: targetFile.relativePath,
        backupPath,
        modelUsed: resolvedTag,
        summary: introducedNew
          ? 'AI repair rolled back after introducing new errors.'
          : `Applied AI repair via ${resolvedTag} for ${topError.message}`,
        resolved: resolved && !introducedNew,
        introducedNewErrors: introducedNew,
      });
    }

    return {
      files: workingFiles,
      backups,
      report: { ...currentReport, repairedErrors: attempts },
      attempts,
      aiCalls,
    };
  }

  /**
   * Feeds Blender Python tracebacks back into Qwen2.5-Coder to repair broken bpy scripts.
   */
  async repairBlenderScriptWithAI(
    spec: GameSpecification,
    scriptFile: GeneratedProjectFile,
    blenderOutput: string,
    options?: {
      modelManager?: AIModelManager;
      coderModelTag?: string;
      enforceSequentialSwap?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<{
    repaired: boolean;
    file: GeneratedProjectFile;
    backup?: FileBackupEntry;
    aiCall?: AICallRecord;
  }> {
    if (!options?.modelManager || !options?.coderModelTag) {
      return { repaired: false, file: scriptFile };
    }

    const status = await options.modelManager.checkStatus(options.signal);
    const match = matchOllamaModel(
      status.installedModels,
      options.coderModelTag,
      status.modelDetails,
    );
    if (!status.running || !match.installed) {
      return {
        repaired: false,
        file: scriptFile,
        aiCall: {
          id: `ai_bpy_repair_${Date.now()}`,
          role: 'coder',
          modelTag: options.coderModelTag,
          task: `Repair Blender bpy script (${scriptFile.relativePath})`,
          inputPreview: blenderOutput.slice(0, 140),
          outputPreview: '',
          status: 'AI_GENERATION_BLOCKED',
          durationMs: 0,
          error: !status.running ? (status.error ?? 'Ollama offline') : match.reason,
          generatedFilePaths: [],
          timestamp: new Date().toISOString(),
        },
      };
    }

    const resolvedTag = match.matchedTag ?? options.coderModelTag;
    const res = await options.modelManager.generateCompletion(
      resolvedTag,
      'You are a Blender 4.x Python technical artist repairing a failing headless bpy script. Output ONLY JSON {"patchedContent": "..."} with pure valid Python importing bpy, os, sys and exporting non-empty FBX into --out without os.system/subprocess/eval/exec or markdown fences.',
      `Genre: ${spec.genre}\nScript: ${scriptFile.relativePath}\nBlender Traceback/Output:\n${blenderOutput.slice(0, 900)}\n\nCurrent Python:\n${scriptFile.content}`,
      {
        formatJson: true,
        temperature: 0.1,
        enforceSequentialSwap: options.enforceSequentialSwap ?? true,
        signal: options.signal,
      },
    );

    let patched = '';
    try {
      const parsed = JSON.parse(res.text) as { patchedContent?: string };
      patched = stripMarkdownFences(parsed.patchedContent ?? '');
    } catch {
      patched = '';
    }

    const isSafe =
      res.ok &&
      patched.length > 0 &&
      patched !== scriptFile.content.trim() &&
      patched.includes('import bpy') &&
      patched.includes('export_scene.fbx') &&
      !/\b(os\.system|subprocess|eval\(|exec\(|TODO|FIXME)\b/.test(patched);

    if (!isSafe) {
      return {
        repaired: false,
        file: scriptFile,
        aiCall: {
          id: `ai_bpy_repair_${Date.now()}`,
          role: 'coder',
          modelTag: resolvedTag,
          task: `Repair Blender bpy script (${scriptFile.relativePath})`,
          inputPreview: blenderOutput.slice(0, 140),
          outputPreview: res.text.slice(0, 200),
          status: 'FAILED',
          durationMs: res.durationMs,
          error: res.error ?? 'Generated Blender repair failed safety/bpy checks.',
          generatedFilePaths: [],
          timestamp: new Date().toISOString(),
        },
      };
    }

    const backup: FileBackupEntry = {
      backupId: `bkp_bpy_${Date.now()}`,
      filePath: scriptFile.relativePath,
      timestamp: new Date().toISOString(),
      content: scriptFile.content,
    };

    return {
      repaired: true,
      file: { ...scriptFile, content: `${patched}\n` },
      backup,
      aiCall: {
        id: `ai_bpy_repair_${Date.now()}`,
        role: 'coder',
        modelTag: resolvedTag,
        task: `Repair Blender bpy script (${scriptFile.relativePath})`,
        inputPreview: blenderOutput.slice(0, 140),
        outputPreview: patched.slice(0, 200),
        status: 'SUCCESS',
        durationMs: res.durationMs,
        generatedFilePaths: [scriptFile.relativePath],
        timestamp: new Date().toISOString(),
      },
    };
  }
}
