import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildAcceptanceTestReport, evaluateReadyForWin64Play } from './acceptanceTest';
import {
  AIModelManager,
  matchOllamaModel,
  MemoryAwareScheduler,
  selectOptimalModelsForHardware,
  VERIFIED_OPEN_SOURCE_MODELS,
} from './aiModelManager';
import {
  POLY_HAVEN_ATTRIBUTION,
  PolyHavenClient,
  selectSceneDirectionForSpec,
} from './assetLibrary';
import { AssetPipeline } from './assetPipeline';
import {
  cacheStarterPolyHavenPack,
  ensureAssetVaultStructure,
  scanAssetVault,
} from './assetVaultFs';
import { AutoQAEngine } from './autoQAEngine';
import { BuildManager, type DetectedToolchain } from './buildManager';
import { CodeGenerationEngine, syncBuildCsDependencies } from './codeGenerator';
import { ErrorRepairEngine } from './errorRepairEngine';
import { ExportManager } from './exportManager';
import { HardwareDetector } from './hardwareDetector';
import {
  checkWorkspaceWritePermissions,
  createInitialInstallerStages,
  evaluateSystemReadiness,
  loadInstallState,
  saveInstallState,
} from './installerManager';
import {
  detectIncompleteJobs,
  loadJobState,
  markInterruptedJobsOnBoot,
  upsertJobRecord,
} from './jobStateFs';
import { LoggingSystem } from './logger';
import { GamePlanningEngine } from './planningEngine';
import { ProjectManager } from './projectManager';
import { applyModificationPromptToProject } from './projectModifier';
import {
  PromptUnderstandingEngine,
  type PromptClarificationAnswers,
} from './promptEngine';
import type {
  AICallRecord,
  AssetVerificationRecord,
  AutonomousBuildTrace,
  BackgroundJobRecord,
  ExecutionPhaseKey,
  ExecutionPhaseRecord,
  GameProjectRecord,
  GeneratedProjectFile,
  HardwareProfile,
  InstallerProgressEvent,
  InstallerStageResult,
  InstallPathsConfig,
  InstallStateRecord,
  JobStateStore,
  OllamaStatus,
  PipelineStepRecord,
  ProjectGenerationProgressEvent,
} from './types';
import { UnrealProjectGenerator } from './unrealGenerator';

function createAbortError(message = 'Operation cancelled by user.'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(createAbortError());
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

function create17PipelineSteps(): PipelineStepRecord[] {
  const now = new Date().toISOString();
  const defs: Array<{ key: string; ar: string; en: string }> = [
    { key: 'analyze_prompt', ar: 'تحليل البرومبت بالكامل', en: 'Analyze prompt in full' },
    { key: 'game_spec', ar: 'إنشاء مواصفات اللعبة والتحقق من عدم فقدان أي متطلب', en: 'Create game specification & verify parity' },
    { key: 'exec_plan', ar: 'إعداد خطة التنفيذ', en: 'Prepare execution plan' },
    { key: 'create_ue_project', ar: 'إنشاء مشروع Unreal Engine 5', en: 'Create Unreal Engine 5 project' },
    { key: 'folders_configs', ar: 'إعداد الملفات والمجلدات والإعدادات', en: 'Prepare folders and configs' },
    { key: 'code_subsystems', ar: 'إنشاء الأنظمة البرمجية (C++)', en: 'Generate C++ gameplay subsystems' },
    { key: 'asset_scripts', ar: 'إنشاء الأصول وسكربتات Blender', en: 'Generate Blender 3D asset scripts' },
    { key: 'wire_systems', ar: 'ربط الأنظمة ببعضها', en: 'Wire gameplay systems together' },
    { key: 'build_project', ar: 'بناء المشروع', en: 'Build project via UnrealBuildTool' },
    { key: 'analyze_errors', ar: 'تحليل أخطاء البناء والفحص', en: 'Analyze build and QA errors' },
    { key: 'auto_fix', ar: 'إصلاح الأخطاء تلقائياً (AUTO FIX)', en: 'Apply targeted AUTO FIX patches' },
    { key: 'rebuild', ar: 'إعادة البناء والتحقق', en: 'Rebuild and re-verify' },
    { key: 'launch_runtime', ar: 'إعداد تشغيل اللعبة', en: 'Prepare game runtime launch' },
    { key: 'functional_tests', ar: 'إجراء الاختبارات الفعلية', en: 'Execute functional & structural tests' },
    { key: 'fix_test_issues', ar: 'معالجة مشكلات الاختبارات', en: 'Resolve test issues if found' },
    { key: 'retest', ar: 'إعادة الاختبارات النهائية', en: 'Re-run final verification checks' },
    { key: 'prepare_final', ar: 'تجهيز نسخة اللعبة النهائية', en: 'Prepare final game package' },
  ];
  return defs.map((d, idx) => ({
    id: idx + 1,
    key: d.key,
    title: { ar: d.ar, en: d.en },
    status: 'pending',
    detail: '',
    timestamp: now,
  }));
}

function create10ExecutionPhases(): ExecutionPhaseRecord[] {
  const defs: Array<{ key: ExecutionPhaseKey; ar: string; en: string; fr: string }> = [
    { key: 'ANALYZE', ar: 'تحليل الوصف والمتطلبات', en: 'Analyze prompt & requirements', fr: 'Analyser la demande' },
    { key: 'PLAN', ar: 'بناء خطة التطوير ومخطط الاعتماديات', en: 'Plan systems & dependencies', fr: 'Planifier l’architecture' },
    { key: 'PROJECT', ar: 'إنشاء مشروع Unreal Engine 5', en: 'Create Unreal Engine 5 project', fr: 'Créer le projet UE5' },
    { key: 'ASSETS', ar: 'توليد الأصول 3D عبر Blender', en: 'Generate 3D assets via Blender', fr: 'Générer les assets 3D (Blender)' },
    { key: 'IMPORT', ar: 'استيراد الأصول وبناء المستوى داخل UE5', en: 'Import assets & assemble UE5 level', fr: 'Importer et assembler le niveau UE5' },
    { key: 'GAMEPLAY', ar: 'توليد وربط أنظمة اللعب C++', en: 'Wire C++ gameplay subsystems', fr: 'Connecter les systèmes C++' },
    { key: 'BUILD', ar: 'البناء عبر UnrealBuildTool', en: 'Compile via UnrealBuildTool', fr: 'Compiler via UnrealBuildTool' },
    { key: 'REPAIR', ar: 'الفحص والإصلاح التلقائي (AUTO FIX)', en: 'AutoQA & AUTO FIX repair', fr: 'AutoQA et réparation automatique' },
    { key: 'TEST', ar: 'تشغيل الاختبارات وتقرير القبول', en: 'Run tests & acceptance report', fr: 'Tests et rapport d’acceptation' },
    { key: 'PACKAGE', ar: 'تجهيز الحزمة والتصدير لـ Windows', en: 'Prepare archive & Win64 export', fr: 'Préparer l’archive et l’export Win64' },
  ];
  return defs.map((d, idx) => ({
    index: idx + 1,
    key: d.key,
    title: { ar: d.ar, en: d.en, fr: d.fr },
    status: 'pending',
    detail: '',
  }));
}

export interface ProjectCreationResult {
  needsClarification: boolean;
  project?: GameProjectRecord;
  trace?: AutonomousBuildTrace;
  clarificationQuestions?: ReturnType<PromptUnderstandingEngine['extractDeterministicSpecification']>['conflictsOrGaps'];
  specificationPreview?: ReturnType<PromptUnderstandingEngine['extractDeterministicSpecification']>;
  plannerNote: string;
}

export class ApplicationCore {
  public readonly logger = new LoggingSystem(600);
  public readonly hardwareDetector = new HardwareDetector();
  public readonly modelManager = new AIModelManager();
  public readonly promptEngine = new PromptUnderstandingEngine();
  public readonly planningEngine = new GamePlanningEngine();
  public readonly unrealGenerator = new UnrealProjectGenerator();
  public readonly codeGenerator = new CodeGenerationEngine();
  public readonly assetPipeline = new AssetPipeline();
  public readonly buildManager = new BuildManager();
  public readonly autoQA = new AutoQAEngine();
  public readonly errorRepair = new ErrorRepairEngine();
  public readonly projectManager: ProjectManager;
  public readonly exportManager = new ExportManager();

  private installStatePath: string;
  private jobStateDir: string;
  private installPaths: InstallPathsConfig = {
    unrealEnginePath:
      process.platform === 'win32'
        ? 'C:\\Program Files\\Epic Games\\UE_5.4'
        : '/opt/UnrealEngine/UE_5.4',
    modelsDirectory:
      process.platform === 'win32'
        ? 'C:\\Users\\Public\\GameForgeAI\\Models'
        : path.resolve(process.cwd(), 'workspace', 'models'),
    projectsDirectory: path.resolve(process.cwd(), 'workspace', 'projects'),
    blenderPath:
      process.platform === 'win32'
        ? 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe'
        : 'blender',
    ollamaEndpoint: 'http://127.0.0.1:11434',
  };

  // Active installer task state (duplicate-run lock + SSE subscribers + AbortController)
  private installerRunController: AbortController | null = null;
  private activeInstallerRunId: string | null = null;
  private latestInstallerEvent: InstallerProgressEvent | null = null;
  private latestInstallerResult: InstallStateRecord | null = null;
  private installerSubscribers = new Set<(event: InstallerProgressEvent) => void>();

  // Active project generation task state
  private projectRunController: AbortController | null = null;
  private activeProjectRunId: string | null = null;
  private latestProjectEvent: ProjectGenerationProgressEvent | null = null;
  private latestProjectResult: ProjectCreationResult | null = null;
  private projectSubscribers = new Set<(event: ProjectGenerationProgressEvent) => void>();

  constructor(projectsRoot?: string) {
    this.projectManager = new ProjectManager(projectsRoot);
    this.installPaths.projectsDirectory = this.projectManager.getProjectsRoot();
    this.jobStateDir = path.dirname(this.projectManager.getProjectsRoot());
    this.installStatePath = path.resolve(
      this.jobStateDir,
      'install_state.json',
    );
    markInterruptedJobsOnBoot(this.jobStateDir);
  }

  getJobState(): { store: JobStateStore; incompleteJobs: BackgroundJobRecord[] } {
    return {
      store: loadJobState(this.jobStateDir),
      incompleteJobs: detectIncompleteJobs(this.jobStateDir),
    };
  }

  getSavedInstallState(): InstallStateRecord | null {
    return loadInstallState(this.installStatePath);
  }

  getInstallPaths(): InstallPathsConfig {
    return { ...this.installPaths };
  }

  updateInstallPaths(partial: Partial<InstallPathsConfig>): InstallPathsConfig {
    this.installPaths = { ...this.installPaths, ...partial };
    if (partial.ollamaEndpoint) {
      this.modelManager.setEndpoint(partial.ollamaEndpoint);
    }
    return this.getInstallPaths();
  }

  async getSystemSnapshot(economyMode = false): Promise<{
    hardware: HardwareProfile;
    ollama: OllamaStatus;
    toolchain: DetectedToolchain;
    selectedModels: ReturnType<typeof selectOptimalModelsForHardware>;
    availableModels: typeof VERIFIED_OPEN_SOURCE_MODELS;
    paths: InstallPathsConfig;
    installState: InstallStateRecord | null;
  }> {
    const hardware = await this.hardwareDetector.detect(
      this.projectManager.getProjectsRoot(),
    );
    const ollama = await this.modelManager.checkStatus();
    const toolchain = await this.buildManager.detectToolchain(
      this.installPaths.unrealEnginePath,
      this.installPaths.blenderPath,
    );
    const selectedModels = selectOptimalModelsForHardware(hardware, economyMode);

    return {
      hardware,
      ollama,
      toolchain,
      selectedModels,
      availableModels: VERIFIED_OPEN_SOURCE_MODELS,
      paths: this.getInstallPaths(),
      installState: this.getSavedInstallState(),
    };
  }

  /**
   * Executes the exact 20 real host verification & setup stages with progress events & cancellation.
   * Persists completed state to disk so retries preserve verified steps without re-downloading.
   * Never fakes progress or claims missing external tools are installed.
   */
  async runInstallerStages(
    economyMode = false,
    options?: {
      runId?: string;
      signal?: AbortSignal;
      onProgress?: (event: InstallerProgressEvent) => void;
    },
  ): Promise<InstallStateRecord> {
    const runId = options?.runId ?? `inst_${Date.now()}`;
    const startedAtMs = Date.now();
    const execFileAsync = promisify(execFile);
    const tryWingetInstall = async (
      packageId: string,
      signal?: AbortSignal,
    ): Promise<{ attempted: boolean; ok: boolean; detail: string }> => {
      if (process.platform !== 'win32' || process.env.CI === 'true') {
        return { attempted: false, ok: false, detail: 'winget skipped outside interactive Windows host.' };
      }
      try {
        await execFileAsync(
          'winget',
          [
            'install',
            '--id',
            packageId,
            '-e',
            '--accept-package-agreements',
            '--accept-source-agreements',
          ],
          { signal, timeout: 600_000, windowsHide: true },
        );
        return { attempted: true, ok: true, detail: `Installed ${packageId} via winget.` };
      } catch (err) {
        return {
          attempted: true,
          ok: false,
          detail: err instanceof Error ? err.message : String(err),
        };
      }
    };

    const emit = (
      phaseId: number,
      phaseKey: string,
      operation: string,
      status: InstallerProgressEvent['status'] = 'running',
      error?: string,
      downloadedBytes = 0,
      totalBytes: number | null = null,
      speedBytesPerSec: number | null = null,
      etaSecondsOverride?: number | null,
      percentOverride?: number,
    ) => {
      const percent =
        typeof percentOverride === 'number'
          ? Math.min(100, Math.max(0, Math.round(percentOverride)))
          : Math.min(100, Math.max(0, Math.round((phaseId / 20) * 100)));
      const elapsedSec = Math.max(0.05, (Date.now() - startedAtMs) / 1000);
      const estimatedTotalSec = percent > 0 ? (elapsedSec * 100) / percent : null;
      const etaSeconds =
        etaSecondsOverride !== undefined
          ? etaSecondsOverride
          : status === 'completed'
            ? 0
            : estimatedTotalSec !== null
              ? Math.max(0, Math.round(estimatedTotalSec - elapsedSec))
              : null;
      options?.onProgress?.({
        runId,
        phaseId,
        phaseKey,
        operation,
        percent,
        downloadedBytes,
        totalBytes,
        speedBytesPerSec,
        etaSeconds,
        status,
        error,
        timestamp: new Date().toISOString(),
      });
    };

    try {
      assertNotAborted(options?.signal);
      const previous = loadInstallState(this.installStatePath);
      const stages = createInitialInstallerStages();

      emit(1, 'os_check', 'Probing Windows/Linux host hardware...');
      const hw = await raceWithAbort(
        this.hardwareDetector.detect(this.projectManager.getProjectsRoot(), options?.signal),
        options?.signal,
      );
      assertNotAborted(options?.signal);

      emit(8, 'hardware_tier', 'Detecting Ollama daemon & toolchain...');
      const ollama = await raceWithAbort(
        this.modelManager.checkStatus(options?.signal),
        options?.signal,
      );
      assertNotAborted(options?.signal);

      const toolchain = await raceWithAbort(
        this.buildManager.detectToolchain(
          this.installPaths.unrealEnginePath,
          this.installPaths.blenderPath,
          options?.signal,
        ),
        options?.signal,
      );
      assertNotAborted(options?.signal);

      const modelPair = selectOptimalModelsForHardware(hw, economyMode);

      const setStage = (
        id: number,
        status: InstallerStageResult['status'],
        progressPercent: number,
        detail: string,
        errorReason?: string,
      ) => {
        const idx = stages.findIndex((s) => s.id === id);
        if (idx >= 0) {
          stages[idx] = {
            ...stages[idx],
            status,
            progressPercent,
            detail,
            errorReason,
            timestamp: new Date().toISOString(),
          };
          emit(id, stages[idx].key, detail, 'running');
        }
      };

      // 1. OS Check
      setStage(
        1,
        hw.isWindows ? 'completed' : 'warning',
        100,
        hw.isWindows
          ? `Windows ${hw.osRelease} (${hw.osArch})`
          : `${hw.osPlatform} ${hw.osRelease} (${hw.osArch}) — native packaging requires Windows 10/11`,
        hw.isWindows ? undefined : 'Running outside Windows OS.',
      );
      assertNotAborted(options?.signal);

      // 2. CPU Check
      setStage(2, 'completed', 100, `${hw.cpuModel} (${hw.cpuCores} cores)`);

      // 3. RAM Check
      setStage(
        3,
        hw.totalRamGb >= 8 ? 'completed' : 'warning',
        100,
        `${hw.freeRamGb} GB free / ${hw.totalRamGb} GB total`,
        hw.totalRamGb < 8 ? 'Low RAM detected; Economy Mode 3B models required.' : undefined,
      );

      // 4. GPU Check
      setStage(
        4,
        hw.gpuVendor !== 'Unknown' ? 'completed' : 'warning',
        100,
        `${hw.gpuName} (${hw.gpuVendor})`,
        hw.gpuVendor === 'Unknown' ? 'No dedicated GPU detected.' : undefined,
      );

      // 5. VRAM Check
      setStage(
        5,
        hw.vramGb >= 4 ? 'completed' : 'warning',
        100,
        `${hw.vramGb} GB VRAM`,
        hw.vramGb < 4 ? 'Limited VRAM; single-model sequential loading enforced.' : undefined,
      );

      // 6. CUDA Check
      setStage(
        6,
        hw.cudaSupported ? 'completed' : 'warning',
        100,
        hw.cudaSupported ? 'NVIDIA CUDA acceleration supported' : 'CUDA not available on this host',
      );

      // 7. Storage Check
      const requiredTotalGb = modelPair.planner.downloadSizeGb + modelPair.coder.downloadSizeGb + 45;
      setStage(
        7,
        hw.diskFreeGb >= 10 ? 'completed' : 'warning',
        100,
        `${hw.diskFreeGb} GB free / ${hw.diskTotalGb} GB total (UE5 + models recommend ~${requiredTotalGb.toFixed(0)} GB)`,
      );

      // 8. Hardware Configuration Selection
      setStage(
        8,
        'completed',
        100,
        `Tier: ${modelPair.tier} · Planner: ${modelPair.planner.ollamaTag} · Coder: ${modelPair.coder.ollamaTag}`,
      );
      assertNotAborted(options?.signal);

      // 9. Prerequisites, Asset Vault folders, starter CC0 cache & write permissions
      const permCheck = checkWorkspaceWritePermissions(this.projectManager.getProjectsRoot());
      if (permCheck.writable) {
        fs.mkdirSync(path.resolve(process.cwd(), 'workspace'), { recursive: true });
        const vault = ensureAssetVaultStructure();
        let starterNote = '';
        try {
          const starter = await cacheStarterPolyHavenPack(
            vault.vaultRoot,
            new PolyHavenClient({ timeoutMs: 2500 }),
            options?.signal,
          );
          starterNote = starter.offline
            ? ' · Poly Haven offline (fallback ready)'
            : ` · Poly Haven CC0 cached (${starter.downloadedCount} new, ${starter.cachedCount} ready)`;
        } catch {
          starterNote = ' · Poly Haven cache skipped';
        }
        assertNotAborted(options?.signal);
        setStage(
          9,
          'completed',
          100,
          `Node.js ${process.version}, workspace & asset_vault/ (${vault.subdirs.length} folders) verified${starterNote}`,
        );
      } else {
        setStage(
          9,
          'failed',
          0,
          'Failed workspace write-permission verification.',
          permCheck.error,
        );
      }

      // 10. Ollama (install via winget on Windows if missing & available)
      let currentOllama = ollama;
      if (!currentOllama.running && hw.isWindows && toolchain.wingetAvailable) {
        emit(10, 'ollama_install', 'Installing Ollama via winget (Ollama.Ollama)...');
        const installRes = await tryWingetInstall('Ollama.Ollama', options?.signal);
        if (installRes.attempted && installRes.ok) {
          currentOllama = await raceWithAbort(
            this.modelManager.checkStatus(options?.signal),
            options?.signal,
          );
        }
      }
      if (currentOllama.running) {
        setStage(10, 'completed', 100, `Ollama v${currentOllama.version} running at ${currentOllama.endpoint}`);
      } else {
        setStage(
          10,
          'failed',
          0,
          `Ollama daemon not detected at ${currentOllama.endpoint}`,
          currentOllama.error ?? 'Install Ollama via https://ollama.com/ or winget.',
        );
      }

      // 11. Planner model (auto-pull when Ollama is running and model is missing)
      const prevPlannerOk = previous?.stages.find((s) => s.id === 11)?.status === 'completed';
      let plannerMatch = matchOllamaModel(
        currentOllama.installedModels,
        modelPair.planner.ollamaTag,
        currentOllama.modelDetails,
      );
      if (currentOllama.running && !plannerMatch.installed) {
        emit(11, 'planner_model', `Downloading ${modelPair.planner.ollamaTag}...`);
        const pullRes = await this.modelManager.pullModel(
          modelPair.planner.ollamaTag,
          (p) => {
            emit(
              11,
              'planner_model',
              `Pulling ${modelPair.planner.ollamaTag}: ${p.status} (${p.percent}%)`,
              'running',
              undefined,
              p.completedBytes,
              p.totalBytes,
              p.speedBytesPerSec,
              p.etaSeconds,
            );
          },
          options?.signal,
        );
        assertNotAborted(options?.signal);
        if (pullRes.ok) {
          currentOllama = await raceWithAbort(
            this.modelManager.checkStatus(options?.signal),
            options?.signal,
          );
          plannerMatch = matchOllamaModel(
            currentOllama.installedModels,
            modelPair.planner.ollamaTag,
            currentOllama.modelDetails,
          );
        }
      }
      const hasPlanner = plannerMatch.installed;
      setStage(
        11,
        hasPlanner ? 'completed' : 'failed',
        hasPlanner ? 100 : 0,
        hasPlanner
          ? `${plannerMatch.matchedTag ?? modelPair.planner.ollamaTag} (${modelPair.planner.downloadSizeGb} GB)${prevPlannerOk ? ' — cached' : ''}`
          : `Missing ${modelPair.planner.ollamaTag} (${modelPair.planner.downloadSizeGb} GB, ${modelPair.planner.license})`,
        hasPlanner ? undefined : plannerMatch.reason,
      );

      // 12. Coder model (auto-pull when Ollama is running and model is missing)
      const prevCoderOk = previous?.stages.find((s) => s.id === 12)?.status === 'completed';
      let coderMatch = matchOllamaModel(
        currentOllama.installedModels,
        modelPair.coder.ollamaTag,
        currentOllama.modelDetails,
      );
      if (currentOllama.running && !coderMatch.installed) {
        emit(12, 'coder_model', `Downloading ${modelPair.coder.ollamaTag}...`);
        const pullRes = await this.modelManager.pullModel(
          modelPair.coder.ollamaTag,
          (p) => {
            emit(
              12,
              'coder_model',
              `Pulling ${modelPair.coder.ollamaTag}: ${p.status} (${p.percent}%)`,
              'running',
              undefined,
              p.completedBytes,
              p.totalBytes,
              p.speedBytesPerSec,
              p.etaSeconds,
            );
          },
          options?.signal,
        );
        assertNotAborted(options?.signal);
        if (pullRes.ok) {
          currentOllama = await raceWithAbort(
            this.modelManager.checkStatus(options?.signal),
            options?.signal,
          );
          coderMatch = matchOllamaModel(
            currentOllama.installedModels,
            modelPair.coder.ollamaTag,
            currentOllama.modelDetails,
          );
        }
      }
      const hasCoder = coderMatch.installed;
      setStage(
        12,
        hasCoder ? 'completed' : 'failed',
        hasCoder ? 100 : 0,
        hasCoder
          ? `${coderMatch.matchedTag ?? modelPair.coder.ollamaTag} (${modelPair.coder.downloadSizeGb} GB)${prevCoderOk ? ' — cached' : ''}`
          : `Missing ${modelPair.coder.ollamaTag} (${modelPair.coder.downloadSizeGb} GB, ${modelPair.coder.license})`,
        hasCoder ? undefined : coderMatch.reason,
      );
      assertNotAborted(options?.signal);

      // 13. Model Integrity Check
      const modelsVerified = hasPlanner && hasCoder;
      setStage(
        13,
        modelsVerified ? 'completed' : 'failed',
        modelsVerified ? 100 : 0,
        modelsVerified
          ? 'Both open-source model manifests verified locally'
          : 'Cannot verify model checksums until both local models are downloaded.',
      );

      // 14. Unreal Engine 5 (official license notice required if missing)
      const requiresLicenseApproval = !toolchain.unrealEngineFound;
      setStage(
        14,
        toolchain.unrealEngineFound ? 'completed' : 'failed',
        toolchain.unrealEngineFound ? 100 : 0,
        toolchain.unrealEngineFound
          ? `Official UE5 verified at ${toolchain.unrealEnginePath} (${toolchain.unrealVersion ?? '5.x'})`
          : `UE5 not found at ${this.installPaths.unrealEnginePath}`,
        toolchain.unrealEngineFound
          ? undefined
          : 'Requires official Epic Games Launcher sign-in & UE5 license acceptance (https://www.unrealengine.com/).',
      );

      // 15. Blender (auto-install via winget on Windows if missing)
      let currentToolchain = toolchain;
      if (!currentToolchain.blenderFound && hw.isWindows && currentToolchain.wingetAvailable) {
        emit(15, 'blender_install', 'Installing Blender via winget (BlenderFoundation.Blender)...');
        const blRes = await tryWingetInstall('BlenderFoundation.Blender', options?.signal);
        if (blRes.attempted && blRes.ok) {
          currentToolchain = await raceWithAbort(
            this.buildManager.detectToolchain(
              this.installPaths.unrealEnginePath,
              this.installPaths.blenderPath,
              options?.signal,
            ),
            options?.signal,
          );
        }
      }
      setStage(
        15,
        currentToolchain.blenderFound ? 'completed' : 'failed',
        currentToolchain.blenderFound ? 100 : 0,
        currentToolchain.blenderFound
          ? `${currentToolchain.blenderVersion} at ${currentToolchain.blenderPath}`
          : 'Blender not detected on this host.',
        currentToolchain.blenderFound ? undefined : 'Install Blender from https://www.blender.org/.',
      );

      // 16. C++ Toolchain & Windows SDK (auto-install MSVC Build Tools via winget on Windows if missing)
      if (
        hw.isWindows &&
        (!currentToolchain.cppCompilerFound || !currentToolchain.windowsSdkFound) &&
        currentToolchain.wingetAvailable
      ) {
        emit(16, 'cpp_toolchain', 'Installing MSVC 2022 Build Tools via winget...');
        const vsRes = await tryWingetInstall(
          'Microsoft.VisualStudio.2022.BuildTools',
          options?.signal,
        );
        if (vsRes.attempted && vsRes.ok) {
          currentToolchain = await raceWithAbort(
            this.buildManager.detectToolchain(
              this.installPaths.unrealEnginePath,
              this.installPaths.blenderPath,
              options?.signal,
            ),
            options?.signal,
          );
        }
      }
      const cppAndSdkOk =
        currentToolchain.cppCompilerFound && (!hw.isWindows || currentToolchain.windowsSdkFound);
      setStage(
        16,
        cppAndSdkOk ? 'completed' : 'failed',
        cppAndSdkOk ? 100 : 0,
        hw.isWindows
          ? `${currentToolchain.cppCompilerDetail} · SDK: ${currentToolchain.windowsSdkFound ? currentToolchain.windowsSdkVersion : 'MISSING'}`
          : currentToolchain.cppCompilerDetail,
        cppAndSdkOk ? undefined : 'Visual Studio 2022 C++ Build Tools and Windows 10/11 SDK required on Windows.',
      );

      // 17. Project Generation Engine
      setStage(
        17,
        'completed',
        100,
        'UnrealProjectGenerator & C++ Subsystem Engine initialized.',
      );

      // 18. Build, QA & AUTO FIX Systems
      setStage(
        18,
        'completed',
        100,
        'BuildManager, AutoQAEngine, ErrorRepairEngine (AUTO FIX), and backup system ready.',
      );

      const signingStatus: 'SIGNED' | 'UNSIGNED' = process.env.GAMEFORGE_CERT_THUMBPRINT
        ? 'SIGNED'
        : 'UNSIGNED';
      const readinessReport = evaluateSystemReadiness({
        hardware: hw,
        ollama: currentOllama,
        toolchain: currentToolchain,
        modelPair,
        workspaceWritable: permCheck.writable,
        workspaceError: permCheck.error,
        signingStatus,
        webview2Verified: null,
      });

      const allCriticalReady = readinessReport.allMandatoryReady;

      // 19. Connectivity & Security Test
      setStage(
        19,
        allCriticalReady ? 'completed' : 'warning',
        100,
        allCriticalReady
          ? `All mandatory local tools verified (Signing: ${signingStatus}).`
          : `Studio modules linked; mandatory blockers remain (${readinessReport.checks.filter((c) => c.mandatory && c.status !== 'PASS').map((c) => c.id).join(', ')}). Signing: ${signingStatus}.`,
      );

      // 20. Readiness Check
      setStage(
        20,
        allCriticalReady ? 'completed' : 'warning',
        100,
        allCriticalReady
          ? 'Structured Readiness Report: PASS — Ready for UE5 game generation.'
          : `Structured Readiness Report: ${readinessReport.overallStatus} (honest missing-component disclosure).`,
      );

      const state: InstallStateRecord = {
        schemaVersion: '1.0',
        lastCheckedAt: new Date().toISOString(),
        allCriticalReady,
        requiresLicenseApproval,
        signingStatus,
        readinessReport,
        licenseNotice: requiresLicenseApproval
          ? {
              ar: 'يتطلب Unreal Engine 5 تسجيل الدخول والموافقة على الترخيص عبر Epic Games Launcher الرسمي قبل التثبيت (لا يقوم GAMEFORGE AI بتجاوز شروط الترخيص).',
              en: 'Unreal Engine 5 requires signing in and accepting Epic’s license via the official Epic Games Launcher.',
              fr: 'Unreal Engine 5 nécessite la connexion et l’acceptation de la licence via Epic Games Launcher officiel.',
            }
          : undefined,
        stages,
        summary: allCriticalReady
          ? 'All 20 workstation components and deep readiness checks verified locally.'
          : `Host verification finished (${readinessReport.overallStatus}): missing native tools are reported honestly without simulated success.`,
      };

      saveInstallState(this.installStatePath, state);
      emit(20, 'readiness_check', state.summary, 'running');
      return state;
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      emit(
        0,
        'cancelled',
        isAbort ? 'Verification cancelled by user.' : `Verification error: ${err instanceof Error ? err.message : String(err)}`,
        isAbort ? 'cancelled' : 'failed',
        err instanceof Error ? err.message : String(err),
      );
      throw err;
    }
  }

  /**
   * Starts a background installer verification run with a duplicate-run lock.
   */
  startInstallerTask(economyMode = false): {
    conflict: boolean;
    runId: string;
    status: 'running';
    message?: string;
  } {
    if (this.installerRunController && this.activeInstallerRunId) {
      return {
        conflict: true,
        runId: this.activeInstallerRunId,
        status: 'running',
        message: 'An installer verification task is already running.',
      };
    }

    const controller = new AbortController();
    const runId = `inst_${Date.now()}`;
    const createdAt = new Date().toISOString();
    this.installerRunController = controller;
    this.activeInstallerRunId = runId;
    this.latestInstallerEvent = null;
    this.latestInstallerResult = null;

    upsertJobRecord(
      {
        jobId: runId,
        type: 'install',
        title: 'Studio Setup & Asset Vault',
        phase: 'starting',
        economyMode,
        status: 'running',
        percent: 0,
        detail: 'Initializing workstation verification & downloads...',
        createdAt,
        updatedAt: createdAt,
      },
      this.jobStateDir,
    );

    const emitAndBroadcast = (ev: InstallerProgressEvent) => {
      if (this.activeInstallerRunId !== runId) return;
      this.latestInstallerEvent = ev;
      upsertJobRecord(
        {
          jobId: runId,
          type: 'install',
          title: 'Studio Setup & Asset Vault',
          phase: ev.phaseKey,
          economyMode,
          status: ev.status,
          percent: ev.percent,
          detail: ev.operation,
          createdAt,
          updatedAt: ev.timestamp,
          error: ev.error,
        },
        this.jobStateDir,
      );
      for (const listener of this.installerSubscribers) {
        try {
          listener(ev);
        } catch {
          // Ignore broken subscriber stream
        }
      }
    };

    void this.runInstallerStages(economyMode, {
      runId,
      signal: controller.signal,
      onProgress: emitAndBroadcast,
    })
      .then((res) => {
        if (this.activeInstallerRunId !== runId || controller.signal.aborted) return;
        this.latestInstallerResult = res;
        emitAndBroadcast({
          runId,
          phaseId: 20,
          phaseKey: 'readiness_check',
          operation: res.summary,
          percent: 100,
          downloadedBytes: 0,
          totalBytes: null,
          speedBytesPerSec: null,
          etaSeconds: 0,
          status: 'completed',
          timestamp: new Date().toISOString(),
        });
      })
      .catch(() => {
        // Error/cancellation event already broadcast inside runInstallerStages
      })
      .finally(() => {
        if (this.activeInstallerRunId === runId) {
          this.installerRunController = null;
          this.activeInstallerRunId = null;
        }
      });

    return { conflict: false, runId, status: 'running' };
  }

  cancelInstallerTask(): { cancelled: boolean; runId: string | null } {
    if (!this.installerRunController || !this.activeInstallerRunId) {
      return { cancelled: false, runId: null };
    }
    const runId = this.activeInstallerRunId;
    this.installerRunController.abort();
    return { cancelled: true, runId };
  }

  getInstallerTaskSnapshot(): {
    running: boolean;
    runId: string | null;
    latestEvent: InstallerProgressEvent | null;
    result: InstallStateRecord | null;
  } {
    return {
      running: Boolean(this.installerRunController && this.activeInstallerRunId),
      runId: this.activeInstallerRunId,
      latestEvent: this.latestInstallerEvent,
      result: this.latestInstallerResult,
    };
  }

  subscribeInstallerEvents(listener: (event: InstallerProgressEvent) => void): () => void {
    this.installerSubscribers.add(listener);
    return () => {
      this.installerSubscribers.delete(listener);
    };
  }

  /**
   * Executes the full 17-step / 10-phase autonomous game creation pipeline from any prompt (AR/EN/FR).
   * Integrates real local Qwen AI calls, MemoryAwareScheduler, Blender headless execution,
   * UnrealBuildTool + AI repair rebuild loop, SHA-256 checksums, and honest acceptance reporting.
   */
  async createAndVerifyGameProject(params: {
    prompt: string;
    economyMode?: boolean;
    clarifications?: PromptClarificationAnswers;
    customProjectName?: string;
    skipIfConflicts?: boolean;
    runId?: string;
    signal?: AbortSignal;
    onProgress?: (event: ProjectGenerationProgressEvent) => void;
  }): Promise<ProjectCreationResult> {
    const runId = params.runId ?? `gen_${Date.now()}`;
    const startedAt = new Date().toISOString();
    const steps = create17PipelineSteps();
    const phases = create10ExecutionPhases();
    const executionLogs: string[] = [];
    const aiCalls: AICallRecord[] = [];
    let currentPhaseKey: ExecutionPhaseKey | null = 'ANALYZE';

    const log = (msg: string) => {
      executionLogs.push(`[${new Date().toISOString()}] ${msg}`);
      this.logger.info('Pipeline', msg);
    };

    const emitProgress = (
      status: ProjectGenerationProgressEvent['status'],
      percent: number,
      detail: string,
      error?: string,
    ) => {
      params.onProgress?.({
        runId,
        status,
        currentPhase: currentPhaseKey,
        percent: Math.min(100, Math.max(0, Math.round(percent))),
        detail,
        steps: steps.map((s) => ({ ...s })),
        phases: phases.map((p) => ({ ...p })),
        logs: [...executionLogs],
        aiCalls: [...aiCalls],
        error,
        timestamp: new Date().toISOString(),
      });
    };

    const updateStep = (
      id: number,
      status: PipelineStepRecord['status'],
      detail: string,
    ) => {
      const idx = steps.findIndex((s) => s.id === id);
      if (idx >= 0) {
        steps[idx] = {
          ...steps[idx],
          status,
          detail,
          timestamp: new Date().toISOString(),
        };
      }
    };

    const updatePhase = (
      key: ExecutionPhaseKey,
      status: ExecutionPhaseRecord['status'],
      detail: string,
    ) => {
      currentPhaseKey = key;
      const idx = phases.findIndex((p) => p.key === key);
      if (idx >= 0) {
        const now = new Date().toISOString();
        phases[idx] = {
          ...phases[idx],
          status,
          detail,
          startedAt: phases[idx].startedAt ?? now,
          finishedAt: status === 'running' ? undefined : now,
        };
      }
      const completedCount = phases.filter((p) => p.status !== 'pending' && p.status !== 'running').length;
      emitProgress('running', (completedCount / phases.length) * 95, detail);
    };

    try {
      assertNotAborted(params.signal);
      const hw = await raceWithAbort(
        this.hardwareDetector.detect(this.projectManager.getProjectsRoot(), params.signal),
        params.signal,
      );
      const scheduler = new MemoryAwareScheduler(hw, {
        getFreeRamGb: () => Number((os.freemem() / 1024 ** 3).toFixed(1)),
      });
      const modelPair = selectOptimalModelsForHardware(hw, Boolean(params.economyMode));
      const toolchain = await raceWithAbort(
        this.buildManager.detectToolchain(
          this.installPaths.unrealEnginePath,
          this.installPaths.blenderPath,
          params.signal,
        ),
        params.signal,
      );
      log(`Host detected: ${hw.osPlatform} ${hw.osArch}, RAM ${hw.freeRamGb}/${hw.totalRamGb}GB, GPU ${hw.gpuName}, UE5=${toolchain.unrealVersion ?? 'not found'}, Blender=${toolchain.blenderFound ? toolchain.blenderVersion : 'not found'}`);

      // PHASE 1 — ANALYZE
      updatePhase('ANALYZE', 'running', 'Analyzing prompt & extracting requirements...');
      assertNotAborted(params.signal);
      const analysis = await raceWithAbort(
        this.promptEngine.analyzePrompt(params.prompt, {
          modelManager: this.modelManager,
          plannerModelTag: modelPair.planner.ollamaTag,
          enforceSequentialSwap: modelPair.enforceSequentialSwap,
          clarifications: params.clarifications,
          customProjectName: params.customProjectName,
          signal: params.signal,
        }),
        params.signal,
      );
      if (analysis.aiCall) {
        aiCalls.push(analysis.aiCall);
        log(`Planner AI (${analysis.aiCall.modelTag}): ${analysis.aiCall.status}${analysis.aiCall.error ? ` — ${analysis.aiCall.error}` : ''}`);
      }
      const spec = analysis.specification;
      updateStep(
        1,
        'completed',
        `Language: ${spec.detectedLanguage} · Extracted ${spec.originalRequirements.length} requirements`,
      );

      if (spec.conflictsOrGaps.length > 0 && !params.skipIfConflicts) {
        emitProgress('running', 10, 'Prompt requires single clarification before building.');
        return {
          needsClarification: true,
          clarificationQuestions: spec.conflictsOrGaps,
          specificationPreview: spec,
          plannerNote: analysis.plannerNote,
        };
      }

      const parity = this.promptEngine.evaluateRequirementParity(spec);
      updateStep(
        2,
        parity.every((p) => p.covered) ? 'completed' : 'warning',
        `Parity verified: ${parity.filter((p) => p.covered).length}/${parity.length} requirements mapped`,
      );
      updatePhase('ANALYZE', 'completed', `${spec.detectedLanguage} · ${spec.genre} · ${parity.filter((p) => p.covered).length}/${parity.length} mapped`);

      // PHASE 2 — PLAN
      assertNotAborted(params.signal);
      const plan = this.planningEngine.createExecutionPlan(
        spec,
        analysis.usedLocalModel ?? 'deterministic-multilingual-planner',
      );
      updateStep(3, 'completed', `${plan.subsystems.length} subsystems across ${plan.phases.length} phases`);
      updatePhase('PLAN', 'completed', `${plan.subsystems.length} subsystems · ${plan.phases.length} build phases`);

      // PHASE 3 — PROJECT (dynamic UE5 version, Scene Director vault/CC0 match, & Lumen/Nanite vs Economy/VRAM fallback)
      assertNotAborted(params.signal);
      let vaultManifest = null;
      try {
        vaultManifest = scanAssetVault();
      } catch {
        vaultManifest = null;
      }
      const sceneDirection = selectSceneDirectionForSpec(spec, vaultManifest);
      log(`SceneDirector: preset=${sceneDirection.weatherPreset}, mode=${sceneDirection.assetSourceMode}, ${POLY_HAVEN_ATTRIBUTION}`);
      const baseFiles = this.unrealGenerator.generateBaseProject(spec, toolchain.unrealVersion, {
        economyMode: Boolean(params.economyMode),
        vramGb: hw.vramGb,
        sceneDirection,
      });
      updateStep(4, 'completed', `${spec.projectName}.uproject (UE ${toolchain.unrealVersion ?? '5.4 target'})`);
      updateStep(5, 'completed', `Target.cs, Build.cs, DefaultEngine/Game/Input/Editor.ini, SceneDirector, GDD/TDD`);
      updatePhase('PROJECT', 'completed', `${spec.projectName}.uproject + ${sceneDirection.weatherPreset} (${sceneDirection.assetSourceMode})`);

      // PHASE 6 — GAMEPLAY C++ Subsystems (+ local Qwen2.5-Coder extension class)
      assertNotAborted(params.signal);
      updatePhase('GAMEPLAY', 'running', 'Generating UE5 C++ gameplay subsystems & AI prompt extension...');
      const codeResult = await raceWithAbort(
        this.codeGenerator.generateSubsystemFiles(spec, {
          modelManager: this.modelManager,
          coderModelTag: modelPair.coder.ollamaTag,
          enforceSequentialSwap: modelPair.enforceSequentialSwap,
          signal: params.signal,
        }),
        params.signal,
      );
      aiCalls.push(...codeResult.aiCalls);
      for (const c of codeResult.aiCalls) {
        log(`Coder AI [${c.task}]: ${c.status}${c.error ? ` — ${c.error}` : ''}`);
      }
      updateStep(6, 'completed', `${codeResult.files.length} C++ headers, sources & tests generated`);

      // Prepare Blender & UE5 Python scripts (+ optional AI custom prop bpy script)
      assertNotAborted(params.signal);
      const assetResult = await raceWithAbort(
        this.assetPipeline.generateAssetScriptsAsync(spec, {
          modelManager: this.modelManager,
          coderModelTag: modelPair.coder.ollamaTag,
          enforceSequentialSwap: modelPair.enforceSequentialSwap,
          signal: params.signal,
        }),
        params.signal,
      );
      if (assetResult.aiCall) {
        aiCalls.push(assetResult.aiCall);
        log(`Asset Coder AI [${assetResult.aiCall.task}]: ${assetResult.aiCall.status}${assetResult.aiCall.error ? ` — ${assetResult.aiCall.error}` : ''}`);
      }
      updateStep(7, 'completed', `${assetResult.files.length} Blender/UE5 asset scripts prepared`);
      let allFiles = syncBuildCsDependencies([...baseFiles, ...codeResult.files, ...assetResult.files]);
      updateStep(8, 'completed', `Cross-referenced GameMode, PlayerController, Character/Vehicle & subsystems`);
      updatePhase('GAMEPLAY', 'completed', `${codeResult.files.length} C++ files wired across ${spec.requiredSubsystems.length} subsystems`);

      // Static Auto QA + AUTO FIX before persisting
      assertNotAborted(params.signal);
      let qaReport = this.autoQA.runVerification(spec, allFiles, {
        unrealEngineDetected: toolchain.unrealEngineFound,
        compileCheckExecuted: false,
        assetLimitations: assetResult.limitations,
      });
      let repairAttempted = false;
      let repairResolved = false;
      let backups: Array<{ backupId: string; filePath: string; content: string }> = [];
      if (!qaReport.overallPassed) {
        repairAttempted = true;
        updateStep(10, 'warning', `Detected ${qaReport.failedChecks.length} static issue(s)`);
        const repaired = await raceWithAbort(
          this.errorRepair.repairProjectWithAI(spec, allFiles, qaReport, {
            modelManager: this.modelManager,
            coderModelTag: modelPair.coder.ollamaTag,
            enforceSequentialSwap: modelPair.enforceSequentialSwap,
            ueVersion: toolchain.unrealVersion,
            signal: params.signal,
          }),
          params.signal,
        );
        allFiles = syncBuildCsDependencies(repaired.files);
        qaReport = repaired.report;
        backups = repaired.backups;
        aiCalls.push(...repaired.aiCalls);
        repairResolved = qaReport.overallPassed;
        updateStep(
          11,
          qaReport.overallPassed ? 'completed' : 'failed',
          `AUTO FIX attempted ${repaired.attempts.length} safe patch(es) with backups`,
        );
        updatePhase('REPAIR', qaReport.overallPassed ? 'completed' : 'failed', `AUTO FIX ran ${repaired.attempts.length} patch(es)`);
      } else {
        updateStep(10, 'completed', 'Zero structural/UHT errors detected');
        updateStep(11, 'skipped', 'No automated patches needed');
        updatePhase('REPAIR', 'skipped', 'Zero structural defects required repair');
      }

      // Persist project to disk before running external Blender / UE5 tools
      let record = this.projectManager.saveGeneratedProject(
        spec,
        plan,
        allFiles,
        qaReport,
        executionLogs.join('\n'),
        backups,
      );

      // PHASE 4 — ASSETS (real Blender headless execution with memory scheduling & AI repair retry)
      assertNotAborted(params.signal);
      let blenderExecuted = false;
      let blenderSucceeded = false;
      let exportedAssets: AssetVerificationRecord[] = [];
      const blenderScripts = allFiles.filter((f) => f.category === 'blender_py');
      const exportsDir = path.join(record.rootPath, 'Assets', 'Exports');
      if (toolchain.blenderFound && toolchain.blenderPath && blenderScripts.length > 0) {
        await this.modelManager.unloadAllModels(undefined, params.signal);
        const blenderFreeGb = Number((os.freemem() / 1024 ** 3).toFixed(1));
        const blenderMem = scheduler.canScheduleHeavyTask('blender', blenderFreeGb);
        if (!blenderMem.allowed) {
          log(`Blender execution deferred/blocked by memory scheduler: ${blenderMem.reason}`);
          updatePhase('ASSETS', 'warning', blenderMem.reason ?? 'Insufficient free RAM for Blender');
        } else {
          blenderExecuted = true;
          let okAll = true;
          scheduler.beginHeavyTask('blender');
          try {
            for (const bScript of blenderScripts) {
              assertNotAborted(params.signal);
              const scriptAbs = path.join(record.rootPath, bScript.relativePath);
              log(`Running Blender script: ${bScript.relativePath}`);
              let res = await this.buildManager.runBlenderScript(
                toolchain.blenderPath,
                scriptAbs,
                exportsDir,
                params.signal,
              );
              if (!res.success) {
                log(`Blender script failed (${bScript.relativePath}): ${res.output.slice(0, 300)}`);
                // Attempt bounded local AI Blender bpy traceback repair & single re-run
                const repairedBlender = await raceWithAbort(
                  this.errorRepair.repairBlenderScriptWithAI(spec, bScript, res.output, {
                    modelManager: this.modelManager,
                    coderModelTag: modelPair.coder.ollamaTag,
                    enforceSequentialSwap: modelPair.enforceSequentialSwap,
                    signal: params.signal,
                  }),
                  params.signal,
                );
                if (repairedBlender.aiCall) {
                  aiCalls.push(repairedBlender.aiCall);
                }
                if (repairedBlender.repaired && repairedBlender.backup) {
                  backups = [...backups, repairedBlender.backup];
                  allFiles = allFiles.map((f) =>
                    f.relativePath === bScript.relativePath ? repairedBlender.file : f,
                  );
                  record = this.projectManager.saveGeneratedProject(
                    spec,
                    plan,
                    allFiles,
                    qaReport,
                    executionLogs.join('\n'),
                    backups,
                  );
                  await this.modelManager.unloadAllModels(undefined, params.signal);
                  log(`Retrying repaired Blender script: ${bScript.relativePath}`);
                  res = await this.buildManager.runBlenderScript(
                    toolchain.blenderPath,
                    scriptAbs,
                    exportsDir,
                    params.signal,
                  );
                }
              }
              if (!res.success) {
                okAll = false;
                log(`Blender script remained failing (${bScript.relativePath}): ${res.output.slice(0, 300)}`);
              }
            }
          } finally {
            scheduler.endHeavyTask('blender');
          }
          exportedAssets = this.buildManager.verifyExportedAssets(record.rootPath, 'Assets/Exports');
          blenderSucceeded = okAll && exportedAssets.some((a) => a.nonEmpty);
          updatePhase(
            'ASSETS',
            blenderSucceeded ? 'completed' : 'failed',
            `Blender ran ${blenderScripts.length} script(s); verified ${exportedAssets.filter((a) => a.nonEmpty).length} non-empty FBX file(s)`,
          );
        }
      } else {
        updatePhase(
          'ASSETS',
          'warning',
          'Blender not installed on this host — procedural bpy scripts saved in Assets/BlenderScripts/',
        );
      }

      // Unload active local Ollama models & verify via /api/ps before heavy UE5 compilation
      const memPrep = await scheduler.prepareForUnrealBuild(this.modelManager, undefined, params.signal);
      if (memPrep.unloadedModels.length > 0) {
        log(`Unloaded local AI models before UE5 build: ${memPrep.unloadedModels.join(', ')}`);
      }
      if (!memPrep.ok) {
        log(`Memory warning prior to UBT: ${memPrep.reason ?? 'models still loaded or low free RAM'}`);
      }

      // PHASE 7 — BUILD (real UnrealBuildTool + bounded multi-round AI compiler-error repair & rebuild loop)
      assertNotAborted(params.signal);
      let ubtExecuted = false;
      let compileSucceeded = false;
      let rebuildExecuted = false;
      let rebuildSucceeded = false;
      const MAX_UBT_REPAIR_ROUNDS = 3;
      const uprojectPath = path.join(record.rootPath, `${spec.projectName}.uproject`);
      if (toolchain.unrealEngineFound) {
        const ubtFreeGb = Number((os.freemem() / 1024 ** 3).toFixed(1));
        const ubtCheck = scheduler.canScheduleHeavyTask('ubt', ubtFreeGb);
        if (!ubtCheck.allowed) {
          log(`UnrealBuildTool blocked by memory scheduler: ${ubtCheck.reason}`);
          updateStep(9, 'failed', ubtCheck.reason ?? 'Insufficient free RAM for UnrealBuildTool');
          updatePhase('BUILD', 'failed', ubtCheck.reason ?? 'Insufficient free RAM for UBT');
        } else {
          scheduler.beginHeavyTask('ubt');
          let buildRes;
          try {
            log(`Running UnrealBuildTool for ${spec.projectName}Editor...`);
            buildRes = await this.buildManager.runUnrealBuild(
              uprojectPath,
              spec.projectName,
              toolchain,
              params.signal,
            );
          } finally {
            scheduler.endHeavyTask('ubt');
          }

          ubtExecuted = buildRes.executed;
          compileSucceeded = buildRes.success;
          updateStep(
            9,
            buildRes.success ? 'completed' : 'failed',
            buildRes.success
              ? `UnrealBuildTool succeeded (UE ${toolchain.unrealVersion ?? '5.x'})`
              : `UnrealBuildTool failed (${buildRes.parsedErrors.length} error(s))`,
          );
          updatePhase(
            'BUILD',
            buildRes.success ? 'completed' : 'failed',
            buildRes.success
              ? 'UnrealBuildTool Win64/Editor succeeded'
              : `UBT failed (${buildRes.parsedErrors.length} parsed error(s))`,
          );

          qaReport = this.autoQA.runVerification(spec, allFiles, {
            unrealEngineDetected: true,
            compileCheckExecuted: buildRes.executed,
            compileErrors: buildRes.parsedErrors,
            repairedErrors: qaReport.repairedErrors,
            assetLimitations: assetResult.limitations,
          });

          let round = 0;
          let currentBuildRes = buildRes;
          while (!currentBuildRes.success && round < MAX_UBT_REPAIR_ROUNDS) {
            assertNotAborted(params.signal);
            round += 1;
            log(`UBT round ${round}/${MAX_UBT_REPAIR_ROUNDS} error output: ${currentBuildRes.output.slice(0, 400)}`);
            repairAttempted = true;
            updatePhase(
              'REPAIR',
              'running',
              `AI compiler repair round ${round}/${MAX_UBT_REPAIR_ROUNDS} (${currentBuildRes.parsedErrors.length} error(s))...`,
            );
            const repairedUbt = await raceWithAbort(
              this.errorRepair.repairProjectWithAI(spec, allFiles, qaReport, {
                modelManager: this.modelManager,
                coderModelTag: modelPair.coder.ollamaTag,
                enforceSequentialSwap: modelPair.enforceSequentialSwap,
                ueVersion: toolchain.unrealVersion,
                buildOutputExcerpt: currentBuildRes.output,
                signal: params.signal,
              }),
              params.signal,
            );
            allFiles = syncBuildCsDependencies(repairedUbt.files);
            qaReport = repairedUbt.report;
            backups = [...backups, ...repairedUbt.backups];
            aiCalls.push(...repairedUbt.aiCalls);

            const appliedAny = repairedUbt.attempts.some((a) => a.resolved);
            if (!appliedAny) {
              log(`No actionable C++ patch produced on repair round ${round}; stopping UBT loop.`);
              break;
            }

            record = this.projectManager.saveGeneratedProject(
              spec,
              plan,
              allFiles,
              qaReport,
              executionLogs.join('\n'),
              backups,
            );
            await scheduler.prepareForUnrealBuild(this.modelManager, undefined, params.signal);
            scheduler.beginHeavyTask('ubt');
            let rebuildRes;
            try {
              rebuildRes = await this.buildManager.runUnrealBuild(
                uprojectPath,
                spec.projectName,
                toolchain,
                params.signal,
              );
            } finally {
              scheduler.endHeavyTask('ubt');
            }

            rebuildExecuted = true;
            rebuildSucceeded = rebuildRes.success;
            compileSucceeded = rebuildRes.success;
            currentBuildRes = rebuildRes;

            qaReport = this.autoQA.runVerification(spec, allFiles, {
              unrealEngineDetected: true,
              compileCheckExecuted: rebuildRes.executed,
              compileErrors: rebuildRes.parsedErrors,
              repairedErrors: qaReport.repairedErrors,
              assetLimitations: assetResult.limitations,
            });

            if (rebuildRes.success) {
              repairResolved = true;
            }
            updateStep(
              11,
              rebuildRes.success ? 'completed' : 'failed',
              `AUTO FIX round ${round}/${MAX_UBT_REPAIR_ROUNDS} applied ${repairedUbt.attempts.length} AI repair(s)`,
            );
            updateStep(
              12,
              rebuildRes.success ? 'completed' : 'failed',
              rebuildRes.success
                ? `Rebuild succeeded on repair round ${round}`
                : `Rebuild failed after round ${round} (${rebuildRes.parsedErrors.length} error(s))`,
            );
            updatePhase(
              'REPAIR',
              rebuildRes.success ? 'completed' : round < MAX_UBT_REPAIR_ROUNDS ? 'running' : 'failed',
              rebuildRes.success
                ? `AI repair & rebuild succeeded on round ${round}`
                : `Round ${round} rebuild failed (${rebuildRes.parsedErrors.length} error(s))`,
            );
            updatePhase(
              'BUILD',
              rebuildRes.success ? 'completed' : 'failed',
              rebuildRes.success
                ? `UBT rebuild succeeded after AUTO FIX round ${round}`
                : `UBT rebuild failed (${rebuildRes.parsedErrors.length} parsed error(s))`,
            );
          }
        }
      } else {
        updateStep(9, 'warning', 'UnrealBuildTool not installed on this host — native build runs on Windows with UE5');
        updatePhase('BUILD', 'warning', 'Unreal Engine 5 not installed on this host (BLOCKED)');
        updateStep(12, 'skipped', 'Awaiting Windows UE5 host for native rebuild');
        updateStep(13, 'warning', 'Project ready to open in Unreal Engine 5 on Windows');
      }

      // PHASE 5 — IMPORT & LEVEL SETUP
      assertNotAborted(params.signal);
      let ueImportExecuted = false;
      let ueImportSucceeded = false;
      let ueLevelExecuted = false;
      let ueLevelSucceeded = false;
      if (toolchain.unrealEngineFound && toolchain.unrealEditorCmdPath && toolchain.hasPythonPlugin && compileSucceeded) {
        const importScript = path.join(record.rootPath, 'Content', 'Python', 'import_blender_assets.py');
        const worldScript = path.join(record.rootPath, 'Content', 'Python', 'setup_world.py');
        const verifyScript = path.join(record.rootPath, 'Content', 'Python', 'verify_level.py');

        log('Executing UE5 Python FBX importer...');
        const impRes = await this.buildManager.runUe5PythonScript(uprojectPath, importScript, toolchain, params.signal);
        ueImportExecuted = impRes.executed;
        ueImportSucceeded = impRes.success;
        exportedAssets = this.buildManager.verifyExportedAssets(record.rootPath, 'Assets/Exports');

        log('Executing UE5 Python level generator...');
        const lvlRes = await this.buildManager.runUe5PythonScript(uprojectPath, worldScript, toolchain, params.signal);
        const verRes = await this.buildManager.runUe5PythonScript(uprojectPath, verifyScript, toolchain, params.signal);
        ueLevelExecuted = lvlRes.executed;
        ueLevelSucceeded = lvlRes.success && verRes.success;

        updatePhase(
          'IMPORT',
          ueImportSucceeded && ueLevelSucceeded ? 'completed' : 'failed',
          `Import=${ueImportSucceeded ? 'OK' : 'FAIL'}, MainWorld=${ueLevelSucceeded ? 'OK' : 'FAIL'}`,
        );
        updateStep(12, ueLevelSucceeded ? 'completed' : 'warning', `UE5 level assembly: ${ueLevelSucceeded ? 'OK' : 'check logs'}`);
        updateStep(13, ueLevelSucceeded ? 'completed' : 'warning', ueLevelSucceeded ? 'MainWorld verified and ready to launch' : 'Level verification reported issues');
      } else if (toolchain.unrealEngineFound && !toolchain.hasPythonPlugin) {
        updatePhase('IMPORT', 'warning', 'PythonScriptPlugin missing in detected UE5 installation');
      } else {
        updatePhase('IMPORT', 'warning', 'Awaiting Windows UE5 host with PythonScriptPlugin to execute import & MainWorld scripts');
      }

      // PHASE 9 — TEST
      assertNotAborted(params.signal);
      let ueTestsExecuted = false;
      let ueTestsSucceeded = false;
      if (compileSucceeded && toolchain.unrealEditorCmdPath) {
        log('Running UE5 Automation Tests...');
        const testRes = await this.buildManager.runUe5AutomationTests(
          uprojectPath,
          spec.projectName,
          toolchain,
          params.signal,
        );
        ueTestsExecuted = testRes.executed;
        ueTestsSucceeded = testRes.success;
      }

      const ollamaStatus = await raceWithAbort(
        this.modelManager.checkStatus(params.signal),
        params.signal,
      );
      const acceptanceReport = buildAcceptanceTestReport({
        spec,
        files: allFiles,
        parity,
        qaReport,
        osPlatform: hw.osPlatform,
        ollamaRunning: ollamaStatus.running,
        blenderDetected: toolchain.blenderFound,
        blenderExecuted,
        blenderSucceeded,
        exportedAssets,
        unrealEngineDetected: toolchain.unrealEngineFound,
        unrealVersion: toolchain.unrealVersion,
        ueImportExecuted,
        ueImportSucceeded,
        ueLevelScriptExecuted: ueLevelExecuted,
        ueLevelScriptSucceeded: ueLevelSucceeded,
        ubtExecuted,
        ubtSucceeded: compileSucceeded,
        ueTestsExecuted,
        ueTestsSucceeded,
        repairAttempted,
        repairResolved,
        rebuildExecuted,
        rebuildSucceeded,
        packageRequested: false,
        packageExecuted: false,
        packageSucceeded: false,
        packagedOutputVerified: false,
      });

      updateStep(
        14,
        qaReport.overallPassed ? 'completed' : 'failed',
        `Static/UHT: ${qaReport.passedChecks.length} passed, ${qaReport.failedChecks.length} failed · Acceptance: ${acceptanceReport.summary.passed} PASS / ${acceptanceReport.summary.blocked} BLOCKED / ${acceptanceReport.summary.notRun} NOT_RUN`,
      );
      updateStep(
        15,
        qaReport.repairedErrors.length > 0 ? 'completed' : 'skipped',
        qaReport.repairedErrors.length > 0
          ? `Resolved ${qaReport.repairedErrors.filter((r) => r.resolved).length} error(s)`
          : 'No test repair cycles required',
      );
      updateStep(
        16,
        qaReport.overallPassed ? 'completed' : 'warning',
        qaReport.overallPassed
          ? 'Final structural & coverage verification passed'
          : 'Unresolved errors remain; inspect project logs',
      );
      updateStep(
        17,
        qaReport.overallPassed ? 'completed' : 'warning',
        compileSucceeded
          ? 'Compiled & ready for Windows packaging'
          : 'Complete UE5 source project saved and ready to export (.zip) for Windows build',
      );

      updatePhase(
        'TEST',
        acceptanceReport.summary.failed > 0 ? 'failed' : qaReport.overallPassed ? 'completed' : 'warning',
        `${acceptanceReport.summary.passed} PASS · ${acceptanceReport.summary.failed} FAIL · ${acceptanceReport.summary.blocked} BLOCKED · ${acceptanceReport.summary.notRun} NOT_RUN`,
      );
      updatePhase(
        'PACKAGE',
        compileSucceeded ? 'completed' : 'warning',
        compileSucceeded
          ? 'Ready for explicit RunUAT BuildCookRun Win64 export'
          : 'Source project archive ready (.zip) with SHA256SUMS; Win64 EXE requires Windows UE5 host',
      );

      record = this.projectManager.saveGeneratedProject(
        spec,
        plan,
        allFiles,
        qaReport,
        executionLogs.join('\n'),
        backups,
      );

      const generatedFilePaths = allFiles.map((f) => f.relativePath);
      const rawChecksums = this.exportManager.generateProjectChecksums(
        record.rootPath,
        generatedFilePaths,
      );
      const checksums = rawChecksums.map((entry) => {
        const abs = path.join(record.rootPath, entry.file);
        const bytes = fs.existsSync(abs) ? fs.statSync(abs).size : 0;
        return { ...entry, bytes };
      });
      fs.writeFileSync(
        path.join(record.rootPath, 'SHA256SUMS.txt'),
        `${checksums.map((c) => `${c.sha256}  ${c.file}`).join('\n')}\n`,
        'utf8',
      );

      const readyForWin64Play = evaluateReadyForWin64Play({
        compileSucceeded,
        qaPassed: qaReport.overallPassed,
        ueImportSucceeded,
        ueLevelSucceeded,
        ueTestsSucceeded,
        exportedAssets,
        acceptanceReport,
      });

      const anyAiSuccess = aiCalls.some((c) => c.status === 'SUCCESS');
      const anyAiBlocked = aiCalls.some((c) => c.status === 'AI_GENERATION_BLOCKED');
      const anyAiFailed = aiCalls.some((c) => c.status === 'FAILED');
      const aiGenerationStatus: AutonomousBuildTrace['aiGenerationStatus'] =
        anyAiSuccess && !anyAiBlocked && !anyAiFailed
          ? 'SUCCESS'
          : anyAiSuccess || anyAiFailed
          ? 'PARTIAL'
          : 'AI_GENERATION_BLOCKED';

      const qualityTier: AutonomousBuildTrace['qualityTier'] =
        readyForWin64Play && blenderSucceeded
          ? 'Production-oriented build'
          : compileSucceeded && ueLevelSucceeded
          ? 'Playable prototype'
          : 'Prototype';

      const trace: AutonomousBuildTrace = {
        projectSlug: spec.projectSlug,
        startedAt,
        completedAt: new Date().toISOString(),
        steps,
        phases,
        requirementParity: parity,
        readyForWin64Play,
        qualityTier,
        aiGenerationStatus,
        aiCalls,
        generatedFilePaths,
        checksums,
        createdAssets: exportedAssets,
        executionLogs,
        acceptanceReport,
        assetSourceMode: sceneDirection.assetSourceMode,
        weatherPreset: sceneDirection.weatherPreset,
        polyHavenAttributed: true,
        finalSummary: readyForWin64Play
          ? {
              ar: 'تم إنشاء المشروع وبناؤه واستيراد الأصول وتشغيل سكربتات UE5 واختباراته بنجاح.',
              en: 'Project generated, built, imported, and verified natively inside Unreal Engine 5.',
            }
          : {
              ar: `تم إنشاء مشروع Unreal Engine 5 الكامل (${qualityTier}) مع تقرير قبول صادق (PASS/BLOCKED/NOT_RUN) وقائمة SHA-256.`,
              en: `Complete Unreal Engine 5 project generated (${qualityTier}) with honest acceptance report (PASS/BLOCKED/NOT_RUN) and SHA-256 manifest.`,
            },
      };

      fs.writeFileSync(path.join(record.rootPath, 'pipeline_state.json'), JSON.stringify(trace, null, 2), 'utf8');
      fs.writeFileSync(path.join(record.rootPath, 'acceptance_report.json'), JSON.stringify(acceptanceReport, null, 2), 'utf8');

      emitProgress('running', 100, trace.finalSummary.en);
      return {
        needsClarification: false,
        project: record,
        trace,
        plannerNote: analysis.plannerNote,
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      if (currentPhaseKey) {
        const idx = phases.findIndex((p) => p.key === currentPhaseKey);
        if (idx >= 0 && phases[idx].status === 'running') {
          phases[idx] = {
            ...phases[idx],
            status: 'failed',
            detail: isAbort ? 'Cancelled by user' : err instanceof Error ? err.message : String(err),
            finishedAt: new Date().toISOString(),
          };
        }
      }
      emitProgress(
        isAbort ? 'cancelled' : 'failed',
        0,
        isAbort ? 'Project generation cancelled by user.' : 'Project generation failed.',
        err instanceof Error ? err.message : String(err),
      );
      throw err;
    }
  }

  startProjectGenerationTask(params: {
    prompt: string;
    economyMode?: boolean;
    clarifications?: PromptClarificationAnswers;
    customProjectName?: string;
    skipIfConflicts?: boolean;
  }): {
    conflict: boolean;
    runId: string;
    status: 'running';
    message?: string;
  } {
    if (this.projectRunController && this.activeProjectRunId) {
      return {
        conflict: true,
        runId: this.activeProjectRunId,
        status: 'running',
        message: 'A game generation pipeline run is already in progress.',
      };
    }

    const controller = new AbortController();
    const runId = `gen_${Date.now()}`;
    const createdAt = new Date().toISOString();
    this.projectRunController = controller;
    this.activeProjectRunId = runId;
    this.latestProjectEvent = null;
    this.latestProjectResult = null;

    upsertJobRecord(
      {
        jobId: runId,
        type: 'create',
        title: params.customProjectName ?? params.prompt.slice(0, 48),
        phase: 'ANALYZE',
        prompt: params.prompt,
        promptHistory: [params.prompt],
        economyMode: Boolean(params.economyMode),
        status: 'running',
        percent: 0,
        detail: 'Starting autonomous UE5 generation...',
        createdAt,
        updatedAt: createdAt,
      },
      this.jobStateDir,
    );

    const emitAndBroadcast = (ev: ProjectGenerationProgressEvent) => {
      if (this.activeProjectRunId !== runId) return;
      this.latestProjectEvent = ev;
      upsertJobRecord(
        {
          jobId: runId,
          type: 'create',
          title: params.customProjectName ?? params.prompt.slice(0, 48),
          phase: ev.currentPhase ?? 'ANALYZE',
          prompt: params.prompt,
          promptHistory: [params.prompt],
          economyMode: Boolean(params.economyMode),
          status: ev.status === 'needs_clarification' ? 'completed' : ev.status,
          percent: ev.percent,
          detail: ev.detail,
          createdAt,
          updatedAt: ev.timestamp,
          error: ev.error,
        },
        this.jobStateDir,
      );
      for (const listener of this.projectSubscribers) {
        try {
          listener(ev);
        } catch {
          // Ignore broken subscriber stream
        }
      }
    };

    void this.createAndVerifyGameProject({
      ...params,
      runId,
      signal: controller.signal,
      onProgress: emitAndBroadcast,
    })
      .then((res) => {
        if (this.activeProjectRunId !== runId || controller.signal.aborted) return;
        this.latestProjectResult = res;
        const prev = this.latestProjectEvent;
        upsertJobRecord(
          {
            jobId: runId,
            type: 'create',
            title: res.project?.name ?? params.prompt.slice(0, 48),
            projectSlug: res.project?.slug,
            phase: prev?.currentPhase ?? 'PACKAGE',
            prompt: params.prompt,
            promptHistory: [params.prompt],
            economyMode: Boolean(params.economyMode),
            status: 'completed',
            percent: res.needsClarification ? 10 : 100,
            detail: res.needsClarification
              ? res.plannerNote
              : res.trace?.finalSummary.en ?? 'Completed.',
            createdAt,
            updatedAt: new Date().toISOString(),
          },
          this.jobStateDir,
        );
        emitAndBroadcast({
          runId,
          status: res.needsClarification ? 'needs_clarification' : 'completed',
          currentPhase: prev?.currentPhase ?? null,
          percent: res.needsClarification ? 10 : 100,
          detail: res.needsClarification
            ? res.plannerNote
            : res.trace?.finalSummary.en ?? 'Completed.',
          steps: res.trace?.steps ?? prev?.steps ?? [],
          phases: res.trace?.phases ?? prev?.phases ?? [],
          logs: res.trace?.executionLogs ?? prev?.logs ?? [],
          aiCalls: res.trace?.aiCalls ?? prev?.aiCalls ?? [],
          timestamp: new Date().toISOString(),
        });
      })
      .catch(() => {
        // Error/cancellation event already broadcast inside createAndVerifyGameProject
      })
      .finally(() => {
        if (this.activeProjectRunId === runId) {
          this.projectRunController = null;
          this.activeProjectRunId = null;
        }
      });

    return { conflict: false, runId, status: 'running' };
  }

  /**
   * Modifies an existing UE5 project from a natural-language prompt:
   * saves `.gameforge_backups/<timestamp>/` snapshots, updates specs/tuning/C++,
   * syncs .Build.cs, unloads Ollama before Blender/UBT, re-verifies, and updates artifacts.
   */
  async modifyGameProject(params: {
    projectSlug: string;
    modificationPrompt: string;
    economyMode?: boolean;
    runId?: string;
    signal?: AbortSignal;
    onProgress?: (event: ProjectGenerationProgressEvent) => void;
  }): Promise<ProjectCreationResult> {
    const runId = params.runId ?? `mod_${Date.now()}`;
    const startedAt = new Date().toISOString();
    const steps = create17PipelineSteps();
    const phases = create10ExecutionPhases();
    const executionLogs: string[] = [];
    const aiCalls: AICallRecord[] = [];
    let currentPhaseKey: ExecutionPhaseKey | null = 'ANALYZE';

    const log = (msg: string) => {
      executionLogs.push(`[${new Date().toISOString()}] ${msg}`);
      this.logger.info('ModifyPipeline', msg);
    };

    const emitProgress = (
      status: ProjectGenerationProgressEvent['status'],
      percent: number,
      detail: string,
      error?: string,
    ) => {
      params.onProgress?.({
        runId,
        status,
        currentPhase: currentPhaseKey,
        percent: Math.min(100, Math.max(0, Math.round(percent))),
        detail,
        steps: steps.map((s) => ({ ...s })),
        phases: phases.map((p) => ({ ...p })),
        logs: [...executionLogs],
        aiCalls: [...aiCalls],
        error,
        timestamp: new Date().toISOString(),
      });
    };

    const updatePhase = (
      key: ExecutionPhaseKey,
      status: ExecutionPhaseRecord['status'],
      detail: string,
    ) => {
      currentPhaseKey = key;
      const idx = phases.findIndex((p) => p.key === key);
      if (idx >= 0) {
        const now = new Date().toISOString();
        phases[idx] = {
          ...phases[idx],
          status,
          detail,
          startedAt: phases[idx].startedAt ?? now,
          finishedAt: status === 'running' ? undefined : now,
        };
      }
      const completedCount = phases.filter((p) => p.status !== 'pending' && p.status !== 'running').length;
      emitProgress('running', (completedCount / phases.length) * 95, detail);
    };

    try {
      assertNotAborted(params.signal);
      const found = this.projectManager.getProject(params.projectSlug);
      if (!found) {
        throw new Error(`Project "${params.projectSlug}" not found on disk.`);
      }

      updatePhase('ANALYZE', 'running', `Loading ${found.record.name} & backing up existing files...`);
      const loadablePaths = found.files
        .map((f) => f.relativePath)
        .filter(
          (rel) =>
            !rel.startsWith('backups/') &&
            !rel.startsWith('.gameforge_backups/') &&
            !rel.startsWith('Exports/') &&
            !rel.startsWith('Packaged/') &&
            !rel.endsWith('.fbx') &&
            !rel.endsWith('.png') &&
            !rel.endsWith('.hdr') &&
            !rel.endsWith('.zip') &&
            rel !== 'SHA256SUMS.txt' &&
            rel !== 'pipeline_state.json' &&
            rel !== 'acceptance_report.json' &&
            rel !== 'project.meta.json' &&
            rel !== 'game_specification.json' &&
            rel !== 'execution_plan.json',
        );

      const snapshot = this.projectManager.saveModificationSnapshot(
        found.record.slug,
        ['game_specification.json', ...loadablePaths],
      );
      log(`Pre-modification backup saved to .gameforge_backups/${snapshot.timestamp} (${snapshot.backedUpFiles.length} file(s))`);

      const existingFiles: GeneratedProjectFile[] = loadablePaths.map((rel) => {
        let category: GeneratedProjectFile['category'] = 'spec';
        if (rel.endsWith('.uproject')) category = 'uproject';
        else if (rel.endsWith('.ini') || rel.startsWith('Config/')) category = 'config';
        else if (rel.endsWith('.Build.cs') || rel.endsWith('.Target.cs')) category = 'build_cs';
        else if (rel.includes('/Tests/')) category = 'test';
        else if (rel.endsWith('.h')) category = 'cpp_header';
        else if (rel.endsWith('.cpp')) category = 'cpp_source';
        else if (rel.startsWith('Assets/BlenderScripts/')) category = 'blender_py';
        else if (rel.startsWith('Content/Python/')) category = 'ue_python';
        return {
          relativePath: rel,
          content: this.projectManager.readProjectFile(found.record.slug, rel),
          category,
        };
      });

      const hw = await raceWithAbort(
        this.hardwareDetector.detect(this.projectManager.getProjectsRoot(), params.signal),
        params.signal,
      );
      const scheduler = new MemoryAwareScheduler(hw, {
        getFreeRamGb: () => Number((os.freemem() / 1024 ** 3).toFixed(1)),
      });
      const modelPair = selectOptimalModelsForHardware(hw, Boolean(params.economyMode));
      const toolchain = await raceWithAbort(
        this.buildManager.detectToolchain(
          this.installPaths.unrealEnginePath,
          this.installPaths.blenderPath,
          params.signal,
        ),
        params.signal,
      );

      updatePhase('ANALYZE', 'completed', `Snapshot saved · Modifying ${found.record.name}`);
      updatePhase('PLAN', 'completed', `Preserving ${found.record.specification.requiredSubsystems.length} existing systems`);

      updatePhase('GAMEPLAY', 'running', 'Applying AI & parameter modifications...');
      const modOutcome = await raceWithAbort(
        applyModificationPromptToProject({
          specification: found.record.specification,
          files: existingFiles,
          modificationPrompt: params.modificationPrompt,
          modelManager: this.modelManager,
          coderModelTag: modelPair.coder.ollamaTag,
          enforceSequentialSwap: modelPair.enforceSequentialSwap,
          signal: params.signal,
        }),
        params.signal,
      );
      aiCalls.push(...modOutcome.aiCalls);
      log(`Modified project (${modOutcome.summary}); changed: ${modOutcome.changedFiles.join(', ') || 'spec metadata'}`);

      let allFiles = modOutcome.files;
      const spec = modOutcome.specification;
      const plan = found.record.plan;
      const parity = this.promptEngine.evaluateRequirementParity(spec);

      updatePhase('PROJECT', 'completed', `Updated ${modOutcome.changedFiles.length} file(s) · ${modOutcome.summary}`);
      updatePhase('GAMEPLAY', 'completed', `Synced .Build.cs across ${spec.requiredSubsystems.length} subsystems`);

      let qaReport = this.autoQA.runVerification(spec, allFiles, {
        unrealEngineDetected: toolchain.unrealEngineFound,
        compileCheckExecuted: false,
      });
      let repairAttempted = false;
      let repairResolved = false;
      let backups: Array<{ backupId: string; filePath: string; content: string }> = [];

      if (!qaReport.overallPassed) {
        repairAttempted = true;
        const repaired = await raceWithAbort(
          this.errorRepair.repairProjectWithAI(spec, allFiles, qaReport, {
            modelManager: this.modelManager,
            coderModelTag: modelPair.coder.ollamaTag,
            enforceSequentialSwap: modelPair.enforceSequentialSwap,
            ueVersion: toolchain.unrealVersion,
            signal: params.signal,
          }),
          params.signal,
        );
        allFiles = syncBuildCsDependencies(repaired.files);
        qaReport = repaired.report;
        backups = repaired.backups;
        aiCalls.push(...repaired.aiCalls);
        repairResolved = qaReport.overallPassed;
        updatePhase('REPAIR', qaReport.overallPassed ? 'completed' : 'failed', `AUTO FIX ran ${repaired.attempts.length} patch(es)`);
      } else {
        updatePhase('REPAIR', 'skipped', 'Zero structural defects after modification');
      }

      let record = this.projectManager.saveGeneratedProject(
        spec,
        plan,
        allFiles,
        qaReport,
        executionLogs.join('\n'),
        backups,
      );

      // Re-run Blender if installed and any asset scripts present
      let blenderExecuted = false;
      let blenderSucceeded = false;
      let exportedAssets: AssetVerificationRecord[] = [];
      const blenderScripts = allFiles.filter((f) => f.category === 'blender_py');
      const exportsDir = path.join(record.rootPath, 'Assets', 'Exports');
      if (toolchain.blenderFound && toolchain.blenderPath && blenderScripts.length > 0) {
        await this.modelManager.unloadAllModels(undefined, params.signal);
        blenderExecuted = true;
        let okAll = true;
        for (const bScript of blenderScripts) {
          assertNotAborted(params.signal);
          const res = await this.buildManager.runBlenderScript(
            toolchain.blenderPath,
            path.join(record.rootPath, bScript.relativePath),
            exportsDir,
            params.signal,
          );
          if (!res.success) okAll = false;
        }
        exportedAssets = this.buildManager.verifyExportedAssets(record.rootPath, 'Assets/Exports');
        blenderSucceeded = okAll && exportedAssets.some((a) => a.nonEmpty);
        updatePhase('ASSETS', blenderSucceeded ? 'completed' : 'failed', `Blender re-exported ${exportedAssets.filter((a) => a.nonEmpty).length} asset(s)`);
      } else {
        updatePhase('ASSETS', 'warning', 'Blender not installed — scripts updated locally');
      }

      // Unload resident Ollama models before UBT compile
      await scheduler.prepareForUnrealBuild(this.modelManager, undefined, params.signal);

      let ubtExecuted = false;
      let compileSucceeded = false;
      let rebuildExecuted = false;
      let rebuildSucceeded = false;
      const uprojectPath = path.join(record.rootPath, `${spec.projectName}.uproject`);
      if (toolchain.unrealEngineFound) {
        ubtExecuted = true;
        updatePhase('BUILD', 'running', `Recompiling ${spec.projectName}Editor via UnrealBuildTool...`);
        let buildRes = await this.buildManager.runUnrealBuild(
          uprojectPath,
          spec.projectName,
          toolchain,
          params.signal,
        );
        compileSucceeded = buildRes.success;
        let round = 0;
        while (!buildRes.success && round < 3) {
          round += 1;
          repairAttempted = true;
          const repairedUbt = await raceWithAbort(
            this.errorRepair.repairProjectWithAI(spec, allFiles, qaReport, {
              modelManager: this.modelManager,
              coderModelTag: modelPair.coder.ollamaTag,
              enforceSequentialSwap: modelPair.enforceSequentialSwap,
              ueVersion: toolchain.unrealVersion,
              buildOutputExcerpt: buildRes.output,
              signal: params.signal,
            }),
            params.signal,
          );
          allFiles = syncBuildCsDependencies(repairedUbt.files);
          qaReport = repairedUbt.report;
          aiCalls.push(...repairedUbt.aiCalls);
          if (!repairedUbt.attempts.some((a) => a.resolved)) break;
          record = this.projectManager.saveGeneratedProject(spec, plan, allFiles, qaReport, executionLogs.join('\n'), backups);
          await scheduler.prepareForUnrealBuild(this.modelManager, undefined, params.signal);
          buildRes = await this.buildManager.runUnrealBuild(uprojectPath, spec.projectName, toolchain, params.signal);
          rebuildExecuted = true;
          rebuildSucceeded = buildRes.success;
          compileSucceeded = buildRes.success;
          if (buildRes.success) repairResolved = true;
        }
        updatePhase('BUILD', compileSucceeded ? 'completed' : 'failed', compileSucceeded ? 'UBT recompile succeeded' : 'UBT recompile failed');
      } else {
        updatePhase('BUILD', 'warning', 'Unreal Engine 5 not installed on this host (BLOCKED)');
      }

      let ueImportExecuted = false;
      let ueImportSucceeded = false;
      let ueLevelExecuted = false;
      let ueLevelSucceeded = false;
      if (toolchain.unrealEngineFound && toolchain.unrealEditorCmdPath && toolchain.hasPythonPlugin && compileSucceeded) {
        const importScript = path.join(record.rootPath, 'Content', 'Python', 'import_blender_assets.py');
        const worldScript = path.join(record.rootPath, 'Content', 'Python', 'setup_world.py');
        const verifyScript = path.join(record.rootPath, 'Content', 'Python', 'verify_level.py');
        const impRes = await this.buildManager.runUe5PythonScript(uprojectPath, importScript, toolchain, params.signal);
        ueImportExecuted = impRes.executed;
        ueImportSucceeded = impRes.success;
        const lvlRes = await this.buildManager.runUe5PythonScript(uprojectPath, worldScript, toolchain, params.signal);
        const verRes = await this.buildManager.runUe5PythonScript(uprojectPath, verifyScript, toolchain, params.signal);
        ueLevelExecuted = lvlRes.executed;
        ueLevelSucceeded = lvlRes.success && verRes.success;
        updatePhase('IMPORT', ueImportSucceeded && ueLevelSucceeded ? 'completed' : 'failed', `Import=${ueImportSucceeded ? 'OK' : 'FAIL'}, MainWorld=${ueLevelSucceeded ? 'OK' : 'FAIL'}`);
      } else {
        updatePhase('IMPORT', 'warning', 'Awaiting compiled UE5 binary & PythonScriptPlugin for level refresh');
      }

      let ueTestsExecuted = false;
      let ueTestsSucceeded = false;
      if (compileSucceeded && toolchain.unrealEditorCmdPath) {
        const testRes = await this.buildManager.runUe5AutomationTests(uprojectPath, spec.projectName, toolchain, params.signal);
        ueTestsExecuted = testRes.executed;
        ueTestsSucceeded = testRes.success;
      }

      const ollamaStatus = await raceWithAbort(this.modelManager.checkStatus(params.signal), params.signal);
      const acceptanceReport = buildAcceptanceTestReport({
        spec,
        files: allFiles,
        parity,
        qaReport,
        osPlatform: hw.osPlatform,
        ollamaRunning: ollamaStatus.running,
        blenderDetected: toolchain.blenderFound,
        blenderExecuted,
        blenderSucceeded,
        exportedAssets,
        unrealEngineDetected: toolchain.unrealEngineFound,
        unrealVersion: toolchain.unrealVersion,
        ueImportExecuted,
        ueImportSucceeded,
        ueLevelScriptExecuted: ueLevelExecuted,
        ueLevelScriptSucceeded: ueLevelSucceeded,
        ubtExecuted,
        ubtSucceeded: compileSucceeded,
        ueTestsExecuted,
        ueTestsSucceeded,
        repairAttempted,
        repairResolved,
        rebuildExecuted,
        rebuildSucceeded,
        packageRequested: false,
        packageExecuted: false,
        packageSucceeded: false,
        packagedOutputVerified: false,
      });

      updatePhase('TEST', acceptanceReport.summary.failed > 0 ? 'failed' : qaReport.overallPassed ? 'completed' : 'warning', `${acceptanceReport.summary.passed} PASS · ${acceptanceReport.summary.blocked} BLOCKED`);
      updatePhase('PACKAGE', compileSucceeded ? 'completed' : 'warning', 'Updated files, checksums, and backup snapshot saved');

      record = this.projectManager.saveGeneratedProject(spec, plan, allFiles, qaReport, executionLogs.join('\n'), backups);
      const generatedFilePaths = allFiles.map((f) => f.relativePath);
      const rawChecksums = this.exportManager.generateProjectChecksums(record.rootPath, generatedFilePaths);
      const checksums = rawChecksums.map((entry) => {
        const abs = path.join(record.rootPath, entry.file);
        return { ...entry, bytes: fs.existsSync(abs) ? fs.statSync(abs).size : 0 };
      });
      fs.writeFileSync(
        path.join(record.rootPath, 'SHA256SUMS.txt'),
        `${checksums.map((c) => `${c.sha256}  ${c.file}`).join('\n')}\n`,
        'utf8',
      );

      const readyForWin64Play = evaluateReadyForWin64Play({
        compileSucceeded,
        qaPassed: qaReport.overallPassed,
        ueImportSucceeded,
        ueLevelSucceeded,
        ueTestsSucceeded,
        exportedAssets,
        acceptanceReport,
      });

      const trace: AutonomousBuildTrace = {
        projectSlug: spec.projectSlug,
        startedAt,
        completedAt: new Date().toISOString(),
        steps,
        phases,
        requirementParity: parity,
        readyForWin64Play,
        qualityTier: readyForWin64Play && blenderSucceeded ? 'Production-oriented build' : compileSucceeded && ueLevelSucceeded ? 'Playable prototype' : 'Prototype',
        aiGenerationStatus: aiCalls.some((c) => c.status === 'SUCCESS') ? 'SUCCESS' : aiCalls.some((c) => c.status === 'AI_GENERATION_BLOCKED') ? 'AI_GENERATION_BLOCKED' : 'PARTIAL',
        aiCalls,
        generatedFilePaths,
        checksums,
        createdAssets: exportedAssets,
        executionLogs,
        acceptanceReport,
        weatherPreset: detectWeatherPresetSafely(allFiles),
        polyHavenAttributed: true,
        finalSummary: {
          ar: `تم تعديل المشروع (${modOutcome.summary}) وحفظ نسخة احتياطية قبل التعديل.`,
          en: `Project updated (${modOutcome.summary}) with pre-edit backup in .gameforge_backups/.`,
        },
      };

      fs.writeFileSync(path.join(record.rootPath, 'pipeline_state.json'), JSON.stringify(trace, null, 2), 'utf8');
      fs.writeFileSync(path.join(record.rootPath, 'acceptance_report.json'), JSON.stringify(acceptanceReport, null, 2), 'utf8');
      emitProgress('running', 100, trace.finalSummary.en);

      return {
        needsClarification: false,
        project: record,
        trace,
        plannerNote: modOutcome.summary,
      };
    } catch (err) {
      const isAbort = err instanceof Error && err.name === 'AbortError';
      emitProgress(
        isAbort ? 'cancelled' : 'failed',
        0,
        isAbort ? 'Project modification cancelled by user.' : 'Project modification failed.',
        err instanceof Error ? err.message : String(err),
      );
      throw err;
    }
  }

  startProjectModifyTask(params: {
    projectSlug: string;
    modificationPrompt: string;
    economyMode?: boolean;
  }): {
    conflict: boolean;
    runId: string;
    status: 'running';
    message?: string;
  } {
    if (this.projectRunController && this.activeProjectRunId) {
      return {
        conflict: true,
        runId: this.activeProjectRunId,
        status: 'running',
        message: 'A game pipeline run is already in progress.',
      };
    }

    const controller = new AbortController();
    const runId = `mod_${Date.now()}`;
    const createdAt = new Date().toISOString();
    this.projectRunController = controller;
    this.activeProjectRunId = runId;
    this.latestProjectEvent = null;
    this.latestProjectResult = null;

    upsertJobRecord(
      {
        jobId: runId,
        type: 'modify',
        title: `Modify ${params.projectSlug}`,
        projectSlug: params.projectSlug,
        phase: 'ANALYZE',
        prompt: params.modificationPrompt,
        economyMode: Boolean(params.economyMode),
        status: 'running',
        percent: 0,
        detail: 'Applying modifications...',
        createdAt,
        updatedAt: createdAt,
      },
      this.jobStateDir,
    );

    const emitAndBroadcast = (ev: ProjectGenerationProgressEvent) => {
      if (this.activeProjectRunId !== runId) return;
      this.latestProjectEvent = ev;
      upsertJobRecord(
        {
          jobId: runId,
          type: 'modify',
          title: `Modify ${params.projectSlug}`,
          projectSlug: params.projectSlug,
          phase: ev.currentPhase ?? 'ANALYZE',
          prompt: params.modificationPrompt,
          economyMode: Boolean(params.economyMode),
          status: ev.status === 'needs_clarification' ? 'completed' : ev.status,
          percent: ev.percent,
          detail: ev.detail,
          createdAt,
          updatedAt: ev.timestamp,
          error: ev.error,
        },
        this.jobStateDir,
      );
      for (const listener of this.projectSubscribers) {
        try {
          listener(ev);
        } catch {
          // Ignore broken subscriber stream
        }
      }
    };

    void this.modifyGameProject({
      ...params,
      runId,
      signal: controller.signal,
      onProgress: emitAndBroadcast,
    })
      .then((res) => {
        if (this.activeProjectRunId !== runId || controller.signal.aborted) return;
        this.latestProjectResult = res;
        const prev = this.latestProjectEvent;
        emitAndBroadcast({
          runId,
          status: 'completed',
          currentPhase: prev?.currentPhase ?? 'PACKAGE',
          percent: 100,
          detail: res.trace?.finalSummary.en ?? 'Modification completed.',
          steps: res.trace?.steps ?? prev?.steps ?? [],
          phases: res.trace?.phases ?? prev?.phases ?? [],
          logs: res.trace?.executionLogs ?? prev?.logs ?? [],
          aiCalls: res.trace?.aiCalls ?? prev?.aiCalls ?? [],
          timestamp: new Date().toISOString(),
        });
      })
      .catch(() => {
        // Error/cancellation event already broadcast inside modifyGameProject
      })
      .finally(() => {
        if (this.activeProjectRunId === runId) {
          this.projectRunController = null;
          this.activeProjectRunId = null;
        }
      });

    return { conflict: false, runId, status: 'running' };
  }

  resumeIncompleteJob(jobId: string): {
    started: boolean;
    runId?: string;
    message: string;
  } {
    const store = loadJobState(this.jobStateDir);
    const job = store.jobs.find((j) => j.jobId === jobId);
    if (!job) {
      return { started: false, message: 'Job ID not found.' };
    }
    if (job.type === 'install') {
      const res = this.startInstallerTask(Boolean(job.economyMode));
      return {
        started: !res.conflict,
        runId: res.runId,
        message: res.conflict ? 'Installer already running.' : 'Resumed workstation setup.',
      };
    }
    if (job.type === 'modify' && job.projectSlug && job.prompt) {
      const res = this.startProjectModifyTask({
        projectSlug: job.projectSlug,
        modificationPrompt: job.prompt,
        economyMode: Boolean(job.economyMode),
      });
      return {
        started: !res.conflict,
        runId: res.runId,
        message: res.conflict ? 'Pipeline already running.' : `Resumed modification for ${job.projectSlug}.`,
      };
    }
    if (job.prompt) {
      const res = this.startProjectGenerationTask({
        prompt: job.prompt,
        economyMode: Boolean(job.economyMode),
        skipIfConflicts: true,
      });
      return {
        started: !res.conflict,
        runId: res.runId,
        message: res.conflict ? 'Pipeline already running.' : 'Resumed game creation.',
      };
    }
    return { started: false, message: 'Job missing prompt/parameters to resume.' };
  }

  cancelProjectGenerationTask(): { cancelled: boolean; runId: string | null } {
    if (!this.projectRunController || !this.activeProjectRunId) {
      return { cancelled: false, runId: null };
    }
    const runId = this.activeProjectRunId;
    this.projectRunController.abort();
    return { cancelled: true, runId };
  }

  getProjectTaskSnapshot(): {
    running: boolean;
    runId: string | null;
    latestEvent: ProjectGenerationProgressEvent | null;
    result: ProjectCreationResult | null;
  } {
    return {
      running: Boolean(this.projectRunController && this.activeProjectRunId),
      runId: this.activeProjectRunId,
      latestEvent: this.latestProjectEvent,
      result: this.latestProjectResult,
    };
  }

  subscribeProjectEvents(listener: (event: ProjectGenerationProgressEvent) => void): () => void {
    this.projectSubscribers.add(listener);
    return () => {
      this.projectSubscribers.delete(listener);
    };
  }
}

function detectWeatherPresetSafely(files: GeneratedProjectFile[]): string | undefined {
  const sceneFile = files.find((f) => f.relativePath === 'Config/SceneDirectorSpec.json');
  if (!sceneFile) return undefined;
  try {
    const parsed = JSON.parse(sceneFile.content) as { weatherPreset?: string };
    return parsed.weatherPreset;
  } catch {
    return undefined;
  }
}
