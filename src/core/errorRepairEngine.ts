import { AutoQAEngine } from './autoQAEngine';
import type {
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
}
