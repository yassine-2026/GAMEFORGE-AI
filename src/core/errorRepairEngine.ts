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
      const targetIndex = workingFiles.findIndex(
        (f) => f.relativePath === topError.filePath,
      );

      if (targetIndex === -1) {
        attempts.push({
          attemptNumber: round,
          timestamp: new Date().toISOString(),
          targetErrorId: topError.id,
          filePath: topError.filePath,
          backupPath: 'none',
          modelUsed,
          summary: `Target file ${topError.filePath} not found for automated patch; manual or generator intervention required.`,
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
          summary: `No safe automated patch available for "${topError.message}".`,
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

      const nextReport = this.qaEngine.runVerification(spec, workingFiles, {
        unrealEngineDetected: initialReport.unrealEngineDetected,
        compileCheckExecuted: initialReport.compileCheckExecuted,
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

    const status = await options.modelManager.checkStatus();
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

    for (let round = attempts.length + 1; round <= MAX_REPAIR_ATTEMPTS && currentReport.failedChecks.length > 0; round += 1) {
      const topError = this.prioritizeErrors(currentReport.failedChecks)[0];
      const signature = `${topError.filePath}:${topError.message}`;
      if (seenSignatures.has(signature)) {
        break;
      }
      seenSignatures.add(signature);

      const targetIdx = workingFiles.findIndex(
        (f) => f.relativePath.endsWith(topError.filePath) || topError.filePath.endsWith(f.relativePath),
      );
      if (targetIdx === -1) break;

      const targetFile = workingFiles[targetIdx];
      const res = await options.modelManager.generateCompletion(
        resolvedTag,
        'You are an Unreal Engine 5 C++ compiler repair specialist. Output ONLY JSON {"patchedContent": "..."} fixing the exact compiler/UHT error while preserving all classes and functions.',
        `File: ${targetFile.relativePath}\nError: ${topError.message}\n\nCurrent code:\n${targetFile.content}`,
        {
          formatJson: true,
          temperature: 0.1,
          enforceSequentialSwap: options.enforceSequentialSwap ?? true,
        },
      );

      let patched = '';
      try {
        const parsed = JSON.parse(res.text) as { patchedContent?: string };
        patched = (parsed.patchedContent ?? '').trim();
      } catch {
        patched = '';
      }

      if (!res.ok || !patched || patched === targetFile.content) {
        aiCalls.push({
          id: `ai_repair_${round}_${Date.now()}`,
          role: 'coder',
          modelTag: resolvedTag,
          task: `AI repair for ${targetFile.relativePath}`,
          inputPreview: topError.message.slice(0, 140),
          outputPreview: res.text.slice(0, 200),
          status: 'FAILED',
          durationMs: res.durationMs,
          error: res.error ?? 'Invalid repair JSON or no change produced',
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
      const nextReport = this.qaEngine.runVerification(spec, workingFiles, {
        unrealEngineDetected: initialReport.unrealEngineDetected,
        compileCheckExecuted: initialReport.compileCheckExecuted,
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
}
