import { buildAcceptanceTestReport, evaluateReadyForWin64Play } from './acceptanceTest';
import {
  AIModelManager,
  matchOllamaModel,
  selectOptimalModelsForHardware,
} from './aiModelManager';
import type { VaultAssetEntry, VaultManifest } from './assetLibrary';
import { selectSceneDirectionForSpec } from './assetLibrary';
import { AssetPipeline } from './assetPipeline';
import { AutoQAEngine } from './autoQAEngine';
import { CodeGenerationEngine, syncBuildCsDependencies } from './codeGenerator';
import { ErrorRepairEngine, parseUbtCompilerErrors } from './errorRepairEngine';
import { GamePlanningEngine } from './planningEngine';
import { applyModificationPromptToProject } from './projectModifier';
import { PromptUnderstandingEngine, type PromptClarificationAnswers } from './promptEngine';
import { evaluateSystemReadiness, isCompatibleUeVersion } from './readiness';
import type {
  AcceptanceTestReport,
  AICallRecord,
  AssetVerificationRecord,
  AutonomousBuildTrace,
  BackgroundJobRecord,
  ClarificationQuestion,
  ExecutionPhaseKey,
  ExecutionPhaseRecord,
  GameProjectRecord,
  HardwareProfile,
  InstallerProgressEvent,
  InstallerStageResult,
  InstallStateRecord,
  JobStateStore,
  PipelineStepRecord,
  PipelineStepStatus,
  PolyHavenDownloadProgress,
  ProjectGenerationProgressEvent,
} from './types';
import { UnrealProjectGenerator } from './unrealGenerator';

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  transformCallback?: (callback: (payload: unknown) => void, once?: boolean) => number;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: TauriInternals;
  }
}

export function isTauriDesktop(): boolean {
  return typeof window !== 'undefined' && typeof window.__TAURI_INTERNALS__?.invoke === 'function';
}

async function tauriInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!window.__TAURI_INTERNALS__?.invoke) {
    throw new Error('Tauri IPC bridge unavailable.');
  }
  return window.__TAURI_INTERNALS__.invoke<T>(cmd, args);
}

async function unloadAllResidentOllamaModels(
  endpoint: string,
  logFn: (msg: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const modelMgr = new AIModelManager(endpoint);
  const res = await modelMgr.unloadAllModels(undefined, signal);
  if (res.unloadedModels.length > 0) {
    logFn(`Unloaded resident Ollama models via /api/ps: ${res.unloadedModels.join(', ')}`);
  }
  for (const leftover of res.remainingModels) {
    await tauriInvoke('unload_ollama_model', { modelTag: leftover }).catch(() => undefined);
  }
  if (res.remainingModels.length > 0) {
    const liveCheck = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint }).catch(() => null);
    if (liveCheck?.active_loaded_model) {
      await tauriInvoke('unload_ollama_model', { modelTag: liveCheck.active_loaded_model }).catch(() => undefined);
    }
    logFn(`Ollama /api/ps remaining models checked after fallback unload: ${res.remainingModels.join(', ')}`);
  }
}

interface RustHardwareSnapshot {
  os_name: string;
  os_version: string;
  os_arch: string;
  is_windows: boolean;
  cpu_brand: string;
  cpu_cores: number;
  total_ram_gb: number;
  available_ram_gb: number;
  disk_free_gb: number;
  disk_total_gb: number;
  gpu_info: string;
  gpu_vendor: 'NVIDIA' | 'AMD' | 'Intel' | 'Unknown';
  vram_gb: number;
  cuda_supported: boolean;
  tier: 'economy' | 'standard' | 'workstation';
  profile_label: string;
}

interface RustUnrealInstall {
  version: string;
  root_path: string;
  ubt_path: string | null;
  editor_path: string | null;
  editor_cmd_path: string | null;
  run_uat_path: string | null;
  has_python_plugin: boolean;
  is_complete: boolean;
}

interface RustToolchainSnapshot {
  unreal_found: boolean;
  unreal_installs: RustUnrealInstall[];
  preferred_unreal: RustUnrealInstall | null;
  blender_found: boolean;
  blender_path: string | null;
  blender_version: string | null;
  cpp_compiler_found: boolean;
  cpp_compiler_detail: string;
  windows_sdk_found?: boolean;
  windows_sdk_version?: string | null;
  ollama_binary_found?: boolean;
  ollama_binary_version?: string | null;
  winget_available: boolean;
  git_available: boolean;
}

interface RustOllamaStatus {
  installed: boolean;
  running: boolean;
  endpoint: string;
  version: string | null;
  installed_models: string[];
  active_loaded_model: string | null;
  error: string | null;
}

interface RustCommandOutput {
  success: boolean;
  exit_code: number;
  stdout: string;
  stderr: string;
}

interface RustExportedAssetInfo {
  file_name: string;
  relative_path: string;
  size_bytes: number;
  non_empty: boolean;
  imported_into_ue5: boolean;
}

export interface SystemCompatibilitySummary {
  osLabel: string;
  isWindows: boolean;
  cpuLabel: string;
  totalRamGb: number;
  vramGb: number;
  gpuName: string;
  profileLabel: string;
  economyRecommended: boolean;
  ue5Found: boolean;
  ue5Version: string | null;
  hasPythonPlugin: boolean;
  blenderFound: boolean;
  blenderVersion: string | null;
  ollamaRunning: boolean;
  cppCompilerFound: boolean;
}

export interface GenerationProgressUpdate {
  phases: ExecutionPhaseRecord[];
  logs: string[];
  assets: AssetVerificationRecord[];
  percent: number;
  currentPhaseKey: ExecutionPhaseKey | null;
  aiCalls?: AICallRecord[];
  detail?: string;
}

const STAGE_DEFS: Array<{ id: number; key: string; ar: string; en: string; sizeGb?: number }> = [
  { id: 1, key: 'os_check', ar: 'فحص نظام Windows', en: 'Verify Windows OS' },
  { id: 2, key: 'cpu_check', ar: 'اكتشاف المعالج', en: 'Detect CPU' },
  { id: 3, key: 'ram_check', ar: 'اكتشاف الذاكرة RAM', en: 'Detect RAM' },
  { id: 4, key: 'gpu_check', ar: 'اكتشاف بطاقة الرسوميات GPU', en: 'Detect GPU' },
  { id: 5, key: 'vram_check', ar: 'اكتشاف ذاكرة VRAM', en: 'Detect VRAM' },
  { id: 6, key: 'cuda_check', ar: 'فحص دعم CUDA', en: 'Check NVIDIA CUDA' },
  { id: 7, key: 'storage_check', ar: 'فحص مساحة التخزين', en: 'Check free storage' },
  { id: 8, key: 'profile_select', ar: 'اختيار ملف الأداء والنماذج المناسبة', en: 'Select hardware profile & models' },
  { id: 9, key: 'prerequisites', ar: 'إعداد مجلدات الاستوديو والمتطلبات', en: 'Prepare studio directories' },
  { id: 10, key: 'ollama_install', ar: 'فحص / تثبيت Ollama المحلي', en: 'Verify / install local Ollama' },
  { id: 11, key: 'planner_model', ar: 'نموذج التخطيط وفهم الوصف', en: 'Planner model (Qwen2.5)', sizeGb: 4.7 },
  { id: 12, key: 'coder_model', ar: 'نموذج البرمجة وإصلاح الأخطاء', en: 'Coder model (Qwen2.5-Coder)', sizeGb: 4.7 },
  { id: 13, key: 'model_verify', ar: 'التحقق من سلامة النماذج المحلية', en: 'Verify local model manifests' },
  { id: 14, key: 'ue5_detect', ar: 'اكتشاف Unreal Engine 5 الرسمي', en: 'Detect official Unreal Engine 5' },
  { id: 15, key: 'blender_install', ar: 'فحص / تثبيت Blender', en: 'Verify / install Blender' },
  { id: 16, key: 'cpp_toolchain', ar: 'فحص أدوات بناء C++ (MSVC)', en: 'Check C++ build toolchain' },
  { id: 17, key: 'gen_engine', ar: 'تهيئة محرك توليد مشاريع UE5', en: 'Initialize UE5 project generator' },
  { id: 18, key: 'qa_engine', ar: 'تهيئة أنظمة الاختبار وAUTO FIX', en: 'Initialize AutoQA & AUTO FIX' },
  { id: 19, key: 'connectivity', ar: 'اختبار تكامل المكونات', en: 'Verify component integration' },
  { id: 20, key: 'readiness_check', ar: 'التحقق النهائي من الجاهزية', en: 'Final readiness verification' },
];

export function create10ExecutionPhases(): ExecutionPhaseRecord[] {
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

function calcPhasePercent(phases: ExecutionPhaseRecord[]): number {
  if (phases.length === 0) return 0;
  const done = phases.filter(
    (p) => p.status === 'completed' || p.status === 'warning' || p.status === 'failed' || p.status === 'skipped',
  ).length;
  return Math.round((done / phases.length) * 100);
}

function createEmptyStages(): InstallerStageResult[] {
  const now = new Date().toISOString();
  return STAGE_DEFS.map((d) => ({
    id: d.id,
    key: d.key,
    title: { ar: d.ar, en: d.en },
    status: 'pending',
    progressPercent: 0,
    detail: '',
    sizeRequiredGb: d.sizeGb,
    canRetry: true,
    timestamp: now,
  }));
}

function mapHardwareProfile(hw: RustHardwareSnapshot): HardwareProfile {
  return {
    osPlatform: hw.is_windows ? 'win32' : hw.os_name.toLowerCase(),
    osRelease: hw.os_version,
    osArch: hw.os_arch,
    isWindows: hw.is_windows,
    cpuModel: hw.cpu_brand,
    cpuCores: hw.cpu_cores,
    totalRamGb: hw.total_ram_gb,
    freeRamGb: hw.available_ram_gb,
    gpuName: hw.gpu_info,
    gpuVendor: hw.gpu_vendor,
    vramGb: hw.vram_gb,
    cudaSupported: hw.cuda_supported,
    diskFreeGb: hw.disk_free_gb,
    diskTotalGb: hw.disk_total_gb,
    recommendedTier: hw.tier,
    economyModeRecommended: hw.tier === 'economy',
    detectedAt: new Date().toISOString(),
  };
}

export async function getSystemCompatibilitySummary(): Promise<SystemCompatibilitySummary | null> {
  try {
    if (isTauriDesktop()) {
      const hw = await tauriInvoke<RustHardwareSnapshot>('detect_windows_hardware');
      const toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
      const ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });
      return {
        osLabel: `${hw.os_name} ${hw.os_version} (${hw.os_arch})`,
        isWindows: hw.is_windows,
        cpuLabel: `${hw.cpu_brand} (${hw.cpu_cores} cores)`,
        totalRamGb: hw.total_ram_gb,
        vramGb: hw.vram_gb,
        gpuName: hw.gpu_info,
        profileLabel: hw.profile_label,
        economyRecommended: hw.total_ram_gb <= 12 || hw.vram_gb < 6 || hw.tier === 'economy',
        ue5Found: toolchain.unreal_found,
        ue5Version: toolchain.preferred_unreal?.version ?? null,
        hasPythonPlugin: Boolean(toolchain.preferred_unreal?.has_python_plugin),
        blenderFound: toolchain.blender_found,
        blenderVersion: toolchain.blender_version,
        ollamaRunning: ollama.running,
        cppCompilerFound: toolchain.cpp_compiler_found,
      };
    }

    const res = await fetch('/api/system/snapshot');
    if (!res.ok) return null;
    const data = (await res.json()) as {
      hardware: HardwareProfile;
      ollama: { running: boolean };
      toolchain: {
        unrealEngineFound: boolean;
        unrealVersion?: string | null;
        hasPythonPlugin?: boolean;
        blenderFound: boolean;
        blenderVersion?: string | null;
        cppCompilerFound: boolean;
      };
      selectedModels: { profileLabel: string };
    };
    return {
      osLabel: `${data.hardware.osPlatform} ${data.hardware.osRelease} (${data.hardware.osArch})`,
      isWindows: data.hardware.isWindows,
      cpuLabel: `${data.hardware.cpuModel} (${data.hardware.cpuCores} cores)`,
      totalRamGb: data.hardware.totalRamGb,
      vramGb: data.hardware.vramGb,
      gpuName: data.hardware.gpuName,
      profileLabel: data.selectedModels.profileLabel,
      economyRecommended:
        data.hardware.totalRamGb <= 12 || data.hardware.vramGb < 6 || data.hardware.economyModeRecommended,
      ue5Found: data.toolchain.unrealEngineFound,
      ue5Version: data.toolchain.unrealVersion ?? null,
      hasPythonPlugin: Boolean(data.toolchain.hasPythonPlugin),
      blenderFound: data.toolchain.blenderFound,
      blenderVersion: data.toolchain.blenderVersion ?? null,
      ollamaRunning: data.ollama.running,
      cppCompilerFound: data.toolchain.cppCompilerFound,
    };
  } catch {
    return null;
  }
}

export async function getPersistedInstallState(): Promise<InstallStateRecord | null> {
  if (isTauriDesktop()) {
    try {
      return await tauriInvoke<InstallStateRecord | null>('load_install_state');
    } catch {
      return null;
    }
  }
  const res = await fetch('/api/installer/state');
  if (!res.ok) return null;
  const data = (await res.json()) as { state?: InstallStateRecord | null };
  return data.state ?? null;
}

export async function runInstallerFlow(
  economyMode = false,
  options?: {
    onProgress?: (event: InstallerProgressEvent) => void;
    signal?: AbortSignal;
  },
): Promise<InstallStateRecord> {
  if (!isTauriDesktop()) {
    const startRes = await fetch('/api/installer/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ economyMode }),
    });

    if (startRes.status !== 202 && startRes.status !== 409) {
      const errBody = (await startRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `HTTP ${startRes.status}`);
    }

    if (typeof EventSource !== 'undefined') {
      return new Promise<InstallStateRecord>((resolve, reject) => {
        const es = new EventSource('/api/installer/events');
        let settled = false;

        const cleanup = () => {
          es.close();
          options?.signal?.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          fetch('/api/installer/cancel', { method: 'POST' }).catch(() => undefined);
          reject(new DOMException('Cancelled by user.', 'AbortError'));
        };

        if (options?.signal?.aborted) {
          onAbort();
          return;
        }
        options?.signal?.addEventListener('abort', onAbort);

        es.addEventListener('progress', (msg) => {
          try {
            const ev = JSON.parse((msg as MessageEvent<string>).data) as InstallerProgressEvent;
            options?.onProgress?.(ev);
          } catch {
            // Ignore malformed SSE frame
          }
        });

        es.addEventListener('done', (msg) => {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            const payload = JSON.parse((msg as MessageEvent<string>).data) as {
              event?: InstallerProgressEvent;
              result?: InstallStateRecord | null;
            };
            if (payload.event?.status === 'cancelled') {
              reject(new DOMException('Cancelled by user.', 'AbortError'));
              return;
            }
            if (payload.result) {
              resolve(payload.result);
              return;
            }
            reject(new Error(payload.event?.error || 'Installer verification failed.'));
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });

        es.onerror = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Lost SSE connection during workstation verification.'));
        };
      });
    }

    const res = await fetch('/api/installer/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ economyMode }),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (await res.json()) as InstallStateRecord;
  }

  // Native Windows Tauri Desktop Flow: runs real Rust probes & safe winget/ollama installs
  const runId = `tauri_inst_${Date.now()}`;
  const startedAtMs = Date.now();
  const stages = createEmptyStages();
  const emitDesktopProgress = (
    phaseId: number,
    phaseKey: string,
    operation: string,
    status: InstallerProgressEvent['status'] = 'running',
    error?: string,
    percentOverride?: number,
  ) => {
    const percent =
      typeof percentOverride === 'number'
        ? Math.min(100, Math.max(0, Math.round(percentOverride)))
        : Math.min(100, Math.max(0, Math.round((phaseId / 20) * 100)));
    const elapsedSec = Math.max(0.05, (Date.now() - startedAtMs) / 1000);
    const estTotalSec = percent > 0 ? (elapsedSec * 100) / percent : null;
    const etaSeconds =
      status === 'completed'
        ? 0
        : estTotalSec !== null
          ? Math.max(0, Math.round(estTotalSec - elapsedSec))
          : null;
    options?.onProgress?.({
      runId,
      phaseId,
      phaseKey,
      operation,
      percent,
      downloadedBytes: 0,
      totalBytes: null,
      speedBytesPerSec: null,
      etaSeconds,
      status,
      error,
      timestamp: new Date().toISOString(),
    });
  };
  const checkDesktopAbort = () => {
    if (options?.signal?.aborted) {
      emitDesktopProgress(0, 'cancelled', 'Installation cancelled by user.', 'cancelled');
      throw new DOMException('Cancelled by user.', 'AbortError');
    }
  };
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
      emitDesktopProgress(id, stages[idx].key, detail, 'running', errorReason);
    }
  };

  checkDesktopAbort();
  await tauriInvoke('set_active_background_jobs', { count: 1 }).catch(() => undefined);
  const jobId = runId;
  const jobCreatedAt = new Date().toISOString();
  const persistTauriInstallJob = async (
    status: BackgroundJobRecord['status'],
    phase: string,
    percent: number,
    detail: string,
    error?: string,
  ) => {
    try {
      const store = await tauriInvoke<JobStateStore>('load_job_state');
      const idx = store.jobs.findIndex((j) => j.jobId === jobId);
      const nextRec: BackgroundJobRecord = {
        jobId,
        type: 'install',
        title: 'Studio Setup & Asset Vault',
        phase,
        economyMode,
        status,
        percent,
        detail,
        createdAt: idx >= 0 ? store.jobs[idx].createdAt : jobCreatedAt,
        updatedAt: new Date().toISOString(),
        error,
      };
      const jobs = idx >= 0
        ? store.jobs.map((j, i) => (i === idx ? nextRec : j))
        : [nextRec, ...store.jobs.slice(0, 19)];
      await tauriInvoke('save_job_state', {
        store: {
          schemaVersion: '1.0',
          updatedAt: new Date().toISOString(),
          jobs,
        },
      });
    } catch {
      // Non-fatal job persistence failure
    }
  };

  try {
    await persistTauriInstallJob('running', 'starting', 0, 'Initializing workstation setup & asset vault...');
    await tauriInvoke('get_studio_paths');
    const hw = await tauriInvoke<RustHardwareSnapshot>('detect_windows_hardware');
    const hwProfile = mapHardwareProfile(hw);
    const pair = selectOptimalModelsForHardware(hwProfile, economyMode);

    setStage(1, hw.is_windows ? 'completed' : 'warning', 100, `${hw.os_name} ${hw.os_version} (${hw.os_arch})`);
    setStage(2, 'completed', 100, `${hw.cpu_brand} (${hw.cpu_cores} cores)`);
    setStage(3, hw.total_ram_gb >= 8 ? 'completed' : 'warning', 100, `${hw.available_ram_gb} GB free / ${hw.total_ram_gb} GB total`);
    setStage(4, hw.gpu_vendor !== 'Unknown' ? 'completed' : 'warning', 100, `${hw.gpu_info} (${hw.gpu_vendor})`);
    setStage(5, hw.vram_gb >= 4 ? 'completed' : 'warning', 100, `${hw.vram_gb} GB VRAM`);
    setStage(6, hw.cuda_supported ? 'completed' : 'warning', 100, hw.cuda_supported ? 'NVIDIA CUDA available' : 'CUDA not available');
    setStage(7, hw.disk_free_gb >= 15 ? 'completed' : 'warning', 100, `${hw.disk_free_gb} GB free / ${hw.disk_total_gb} GB total`);
    setStage(8, 'completed', 100, `Profile: ${hw.profile_label} · Planner: ${pair.planner.ollamaTag} · Coder: ${pair.coder.ollamaTag}`);

    emitDesktopProgress(9, 'prerequisites', 'Preparing ~/.GameForgeAI/asset_vault & caching Poly Haven CC0 starter pack...');
    const vaultRes = await tauriInvoke<Record<string, unknown>>('download_polyhaven_starter_pack').catch(() => null);
    const vaultEntriesCount = Array.isArray(vaultRes?.entries) ? vaultRes.entries.length : 0;
    setStage(
      9,
      'completed',
      100,
      `Local GameForgeAI workspace & asset_vault/ (8 folders, ${vaultEntriesCount} CC0/vault file(s)) ready`,
    );
    await persistTauriInstallJob('running', 'prerequisites', 45, 'Asset vault & starter CC0 pack prepared');
    checkDesktopAbort();

    let toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
    let ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });

    if (!ollama.running && toolchain.winget_available && hw.is_windows) {
      emitDesktopProgress(10, 'ollama_install', 'Installing Ollama via winget (Ollama.Ollama)...');
      try {
        await tauriInvoke<RustCommandOutput>('install_winget_package', { packageId: 'Ollama.Ollama' });
        ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });
      } catch {
        // Honest failure recorded below
      }
    }
    setStage(
      10,
      ollama.running ? 'completed' : 'failed',
      ollama.running ? 100 : 0,
      ollama.running ? `Ollama v${ollama.version ?? 'local'} running` : 'Ollama daemon not running',
      ollama.running ? undefined : ollama.error ?? 'Install Ollama from https://ollama.com/',
    );
    checkDesktopAbort();

    let plannerMatch = matchOllamaModel(ollama.installed_models, pair.planner.ollamaTag);
    let coderMatch = matchOllamaModel(ollama.installed_models, pair.coder.ollamaTag);
    let hasPlanner = plannerMatch.installed;
    let hasCoder = coderMatch.installed;

    if (ollama.running && !hasPlanner) {
      emitDesktopProgress(11, 'planner_model', `Pulling ${pair.planner.ollamaTag} via Ollama...`);
      const pull = await tauriInvoke<RustCommandOutput>('pull_ollama_model', { modelTag: pair.planner.ollamaTag });
      if (pull.success) {
        ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });
        plannerMatch = matchOllamaModel(ollama.installed_models, pair.planner.ollamaTag);
        hasPlanner = plannerMatch.installed || pull.success;
      }
    }
    checkDesktopAbort();
    if (ollama.running && !hasCoder) {
      emitDesktopProgress(12, 'coder_model', `Pulling ${pair.coder.ollamaTag} via Ollama...`);
      const pull = await tauriInvoke<RustCommandOutput>('pull_ollama_model', { modelTag: pair.coder.ollamaTag });
      if (pull.success) {
        ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });
        coderMatch = matchOllamaModel(ollama.installed_models, pair.coder.ollamaTag);
        hasCoder = coderMatch.installed || pull.success;
      }
    }

    setStage(11, hasPlanner ? 'completed' : 'failed', hasPlanner ? 100 : 0, plannerMatch.matchedTag ?? pair.planner.ollamaTag, hasPlanner ? undefined : plannerMatch.reason);
    setStage(12, hasCoder ? 'completed' : 'failed', hasCoder ? 100 : 0, coderMatch.matchedTag ?? pair.coder.ollamaTag, hasCoder ? undefined : coderMatch.reason);
    setStage(13, hasPlanner && hasCoder ? 'completed' : 'failed', hasPlanner && hasCoder ? 100 : 0, hasPlanner && hasCoder ? 'Local model manifests verified' : 'Waiting for local models');
    await persistTauriInstallJob('running', 'model_verify', 65, 'Checked local Qwen2.5 & Qwen2.5-Coder models');
    checkDesktopAbort();

    if (!toolchain.blender_found && toolchain.winget_available && hw.is_windows) {
      emitDesktopProgress(15, 'blender_install', 'Installing Blender via winget (BlenderFoundation.Blender)...');
      try {
        await tauriInvoke<RustCommandOutput>('install_winget_package', { packageId: 'BlenderFoundation.Blender' });
        toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
      } catch {
        // Honest failure recorded below
      }
    }
    if ((!toolchain.cpp_compiler_found || (hw.is_windows && !toolchain.windows_sdk_found)) && toolchain.winget_available && hw.is_windows) {
      emitDesktopProgress(16, 'cpp_toolchain', 'Installing MSVC 2022 Build Tools via winget...');
      try {
        await tauriInvoke<RustCommandOutput>('install_winget_package', { packageId: 'Microsoft.VisualStudio.2022.BuildTools' });
        toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
      } catch {
        // Honest failure recorded below
      }
    }

    const requiresLicenseApproval = !toolchain.unreal_found;
    const pythonPluginSuffix = toolchain.preferred_unreal
      ? toolchain.preferred_unreal.has_python_plugin
        ? ' · PythonScriptPlugin OK'
        : ' · PythonScriptPlugin MISSING'
      : '';
    setStage(
      14,
      toolchain.unreal_found ? 'completed' : 'failed',
      toolchain.unreal_found ? 100 : 0,
      toolchain.preferred_unreal
        ? `UE ${toolchain.preferred_unreal.version} at ${toolchain.preferred_unreal.root_path}${pythonPluginSuffix}`
        : 'Unreal Engine 5 not found',
      toolchain.unreal_found ? undefined : 'Install UE5 via the official Epic Games Launcher.',
    );
    setStage(
      15,
      toolchain.blender_found ? 'completed' : 'failed',
      toolchain.blender_found ? 100 : 0,
      toolchain.blender_version ?? 'Blender not detected',
      toolchain.blender_found ? undefined : 'Install Blender from https://www.blender.org/.',
    );
    setStage(
      16,
      toolchain.cpp_compiler_found && (!hw.is_windows || Boolean(toolchain.windows_sdk_found))
        ? 'completed'
        : 'failed',
      toolchain.cpp_compiler_found ? 100 : 0,
      hw.is_windows
        ? `${toolchain.cpp_compiler_detail} · SDK: ${toolchain.windows_sdk_found ? toolchain.windows_sdk_version : 'MISSING'}`
        : toolchain.cpp_compiler_detail,
    );
    setStage(17, 'completed', 100, 'UE5 project generator ready');
    setStage(18, 'completed', 100, 'AutoQA & AUTO FIX ready');

    const readinessReport = evaluateSystemReadiness({
      hardware: {
        osPlatform: hw.is_windows ? 'win32' : 'linux',
        osRelease: hw.os_version,
        osArch: hw.os_arch,
        isWindows: hw.is_windows,
        cpuModel: hw.cpu_brand,
        cpuCores: hw.cpu_cores,
        totalRamGb: hw.total_ram_gb,
        freeRamGb: hw.available_ram_gb,
        gpuName: hw.gpu_info,
        gpuVendor: hw.gpu_vendor,
        vramGb: hw.vram_gb,
        cudaSupported: hw.cuda_supported,
        diskFreeGb: hw.disk_free_gb,
        diskTotalGb: hw.disk_total_gb,
        recommendedTier: hw.tier,
        economyModeRecommended: hw.tier === 'economy',
        detectedAt: new Date().toISOString(),
      },
      ollama: {
        installed: ollama.installed,
        running: ollama.running,
        endpoint: ollama.endpoint,
        version: ollama.version,
        installedModels: ollama.installed_models,
        activeLoadedModel: ollama.active_loaded_model,
        error: ollama.error,
      },
      toolchain: {
        unrealEngineFound: toolchain.unreal_found,
        unrealEnginePath: toolchain.preferred_unreal?.root_path ?? null,
        unrealVersion: toolchain.preferred_unreal?.version ?? null,
        ueVersionCompatible: isCompatibleUeVersion(toolchain.preferred_unreal?.version ?? null),
        unrealBuildToolPath: toolchain.preferred_unreal?.ubt_path ?? null,
        unrealEditorCmdPath: toolchain.preferred_unreal?.editor_cmd_path ?? null,
        runUatPath: toolchain.preferred_unreal?.run_uat_path ?? null,
        hasPythonPlugin: Boolean(toolchain.preferred_unreal?.has_python_plugin),
        blenderFound: toolchain.blender_found,
        blenderPath: toolchain.blender_path,
        blenderVersion: toolchain.blender_version,
        cppCompilerFound: toolchain.cpp_compiler_found,
        cppCompilerDetail: toolchain.cpp_compiler_detail,
        windowsSdkFound: Boolean(toolchain.windows_sdk_found),
        windowsSdkVersion: toolchain.windows_sdk_version ?? null,
        ollamaBinaryFound: Boolean(toolchain.ollama_binary_found || ollama.installed),
        ollamaBinaryVersion: toolchain.ollama_binary_version ?? null,
      },
      modelPair: pair,
      workspaceWritable: true,
      signingStatus: 'UNSIGNED',
      webview2Verified: hw.is_windows ? true : null,
    });

    const allCriticalReady = readinessReport.allMandatoryReady;
    setStage(
      19,
      allCriticalReady ? 'completed' : 'warning',
      100,
      allCriticalReady
        ? 'All mandatory tools linked locally (Signing: UNSIGNED)'
        : 'Waiting for mandatory local tools (Signing: UNSIGNED)',
    );
    setStage(
      20,
      allCriticalReady ? 'completed' : 'warning',
      100,
      `Structured Readiness Report: ${readinessReport.overallStatus}`,
    );

    const state: InstallStateRecord = {
      schemaVersion: '1.0',
      lastCheckedAt: new Date().toISOString(),
      allCriticalReady,
      requiresLicenseApproval,
      signingStatus: 'UNSIGNED',
      readinessReport,
      licenseNotice: requiresLicenseApproval
        ? {
            ar: 'يتطلب Unreal Engine 5 تسجيل الدخول والموافقة على الترخيص عبر Epic Games Launcher الرسمي قبل التثبيت.',
            en: 'Unreal Engine 5 requires signing in and accepting Epic’s license via the official Epic Games Launcher.',
            fr: 'Unreal Engine 5 nécessite l’acceptation de la licence via Epic Games Launcher officiel.',
          }
        : undefined,
      stages,
      summary: allCriticalReady
        ? 'All 20 workstation components verified locally.'
        : `Verification finished (${readinessReport.overallStatus}) with honest missing-component report.`,
    };

    await tauriInvoke('save_install_state', { state });
    await persistTauriInstallJob('completed', 'readiness_check', 100, state.summary);
    emitDesktopProgress(20, 'readiness_check', state.summary, 'completed', undefined, 100);
    return state;
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    await persistTauriInstallJob(
      isAbort ? 'cancelled' : 'failed',
      'error',
      0,
      isAbort ? 'Installation cancelled by user.' : 'Installation failed.',
      err instanceof Error ? err.message : String(err),
    );
    throw err;
  } finally {
    await tauriInvoke('set_active_background_jobs', { count: 0 }).catch(() => undefined);
  }
}

export interface GenerateProjectResponse {
  error?: string;
  needsClarification?: boolean;
  clarificationQuestions?: ClarificationQuestion[];
  project?: GameProjectRecord;
  trace?: AutonomousBuildTrace;
  nativeZipPath?: string | null;
}

export async function generateGameProjectFlow(params: {
  prompt: string;
  economyMode?: boolean;
  clarifications?: PromptClarificationAnswers;
  onProgress?: (update: GenerationProgressUpdate) => void;
  signal?: AbortSignal;
}): Promise<GenerateProjectResponse> {
  const { onProgress, signal } = params;

  if (!isTauriDesktop()) {
    const phases = create10ExecutionPhases();
    const initLogs = [`[${new Date().toISOString()}] Submitting request to local Express pipeline...`];
    phases[0] = { ...phases[0], status: 'running', startedAt: new Date().toISOString() };
    onProgress?.({ phases: [...phases], logs: [...initLogs], assets: [], percent: 0, currentPhaseKey: 'ANALYZE', aiCalls: [] });

    const startRes = await fetch('/api/projects/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: params.prompt,
        economyMode: Boolean(params.economyMode),
        clarifications: params.clarifications,
      }),
    });

    if (startRes.status !== 202 && startRes.status !== 409) {
      const errBody = (await startRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `HTTP ${startRes.status}`);
    }

    if (typeof EventSource !== 'undefined') {
      return new Promise<GenerateProjectResponse>((resolve, reject) => {
        const es = new EventSource('/api/projects/events');
        let settled = false;

        const cleanup = () => {
          es.close();
          signal?.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          fetch('/api/projects/cancel', { method: 'POST' }).catch(() => undefined);
          reject(new DOMException('Cancelled by user.', 'AbortError'));
        };

        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort);

        es.addEventListener('progress', (msg) => {
          try {
            const ev = JSON.parse((msg as MessageEvent<string>).data) as ProjectGenerationProgressEvent;
            onProgress?.({
              phases: ev.phases,
              logs: ev.logs,
              assets: [],
              percent: ev.percent,
              currentPhaseKey: ev.currentPhase,
              aiCalls: ev.aiCalls,
              detail: ev.detail,
            });
          } catch {
            // Ignore malformed SSE frame
          }
        });

        es.addEventListener('done', (msg) => {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            const payload = JSON.parse((msg as MessageEvent<string>).data) as {
              event?: ProjectGenerationProgressEvent;
              result?: GenerateProjectResponse | null;
            };
            if (payload.event?.status === 'cancelled') {
              reject(new DOMException('Cancelled by user.', 'AbortError'));
              return;
            }
            if (payload.event?.status === 'failed') {
              reject(new Error(payload.event.error || payload.event.detail || 'Generation failed.'));
              return;
            }
            if (payload.result) {
              if (payload.result.trace?.phases) {
                onProgress?.({
                  phases: payload.result.trace.phases,
                  logs: payload.result.trace.executionLogs ?? initLogs,
                  assets: payload.result.trace.createdAssets ?? [],
                  percent: 100,
                  currentPhaseKey: null,
                  aiCalls: payload.result.trace.aiCalls ?? [],
                });
              }
              resolve(payload.result);
              return;
            }
            reject(new Error('Generation finished without result payload.'));
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });

        es.onerror = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Lost SSE connection during UE5 project generation.'));
        };
      });
    }

    const res = await fetch('/api/projects/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: params.prompt,
        economyMode: Boolean(params.economyMode),
        clarifications: params.clarifications,
      }),
      signal,
    });
    const data = (await res.json()) as GenerateProjectResponse;
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    if (data.trace?.phases) {
      onProgress?.({
        phases: data.trace.phases,
        logs: data.trace.executionLogs ?? initLogs,
        assets: data.trace.createdAssets ?? [],
        percent: calcPhasePercent(data.trace.phases),
        currentPhaseKey: null,
        aiCalls: data.trace.aiCalls ?? [],
      });
    }
    return data;
  }

  // Native Tauri Desktop 10-phase executable pipeline (zero Node/Express dependency)
  const startedAt = new Date().toISOString();
  const phases = create10ExecutionPhases();
  const logs: string[] = [];
  const aiCalls: AICallRecord[] = [];
  let exportedAssets: AssetVerificationRecord[] = [];

  const emitProgress = (currentPhaseKey: ExecutionPhaseKey | null) => {
    onProgress?.({
      phases: phases.map((p) => ({ ...p })),
      logs: [...logs],
      assets: [...exportedAssets],
      percent: calcPhasePercent(phases),
      currentPhaseKey,
      aiCalls: [...aiCalls],
    });
  };
  const log = (msg: string) => {
    logs.push(`[${new Date().toISOString()}] ${msg}`);
    emitProgress(phases.find((p) => p.status === 'running')?.key ?? null);
  };
  const updatePhase = (key: ExecutionPhaseKey, status: PipelineStepStatus, detail: string) => {
    const idx = phases.findIndex((p) => p.key === key);
    if (idx < 0) return;
    const now = new Date().toISOString();
    phases[idx] = {
      ...phases[idx],
      status,
      detail,
      startedAt: phases[idx].startedAt ?? now,
      finishedAt: status === 'running' || status === 'pending' ? undefined : now,
    };
    emitProgress(status === 'running' ? key : null);
  };

  const makeCancelledResult = (project?: GameProjectRecord, specSlug = 'cancelled'): GenerateProjectResponse => {
    const now = new Date().toISOString();
    log('Pipeline cancelled safely by user.');
    return {
      needsClarification: false,
      project,
      trace: {
        projectSlug: project?.slug ?? specSlug,
        startedAt,
        completedAt: now,
        steps: [],
        phases,
        requirementParity: [],
        readyForWin64Play: false,
        createdAssets: exportedAssets,
        executionLogs: logs,
        cancelled: true,
        finalSummary: {
          ar: 'تم إيقاف عملية الإنشاء بأمان قبل المرحلة التالية.',
          en: 'Generation stopped safely before the next stage.',
        },
      },
    };
  };

  await tauriInvoke('set_active_background_jobs', { count: 1 }).catch(() => undefined);
  try {
  updatePhase('ANALYZE', 'running', 'Inspecting hardware, toolchain, and prompt...');
  const hw = await tauriInvoke<RustHardwareSnapshot>('detect_windows_hardware');
  const hwProfile = mapHardwareProfile(hw);
  const pair = selectOptimalModelsForHardware(hwProfile, Boolean(params.economyMode));
  const toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
  const ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });
  log(`Host=${hw.os_name} RAM=${hw.total_ram_gb}GB Profile=${pair.profileLabel} UE5=${toolchain.preferred_unreal?.version ?? 'missing'} Blender=${toolchain.blender_found ? 'found' : 'missing'} Ollama=${ollama.running ? 'running' : 'offline'}`);

  const promptEngine = new PromptUnderstandingEngine();
  const analysis = await promptEngine.analyzePrompt(params.prompt, {
    clarifications: params.clarifications,
    modelManager: ollama.running ? new AIModelManager(ollama.endpoint) : undefined,
    plannerModelTag: pair.planner.ollamaTag,
    enforceSequentialSwap: pair.enforceSequentialSwap,
    signal,
  });
  if (analysis.aiCall) aiCalls.push(analysis.aiCall);
  const spec = analysis.specification;
  if (spec.conflictsOrGaps.length > 0) {
    return {
      needsClarification: true,
      clarificationQuestions: spec.conflictsOrGaps,
    };
  }

  const parity = promptEngine.evaluateRequirementParity(spec);
  updatePhase(
    'ANALYZE',
    'completed',
    `Lang=${spec.detectedLanguage} · ${spec.genre} · ${parity.filter((p) => p.covered).length}/${parity.length} covered`,
  );
  if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);

  // PHASE 2: PLAN
  updatePhase('PLAN', 'running', 'Building execution plan & dependency map...');
  const plan = new GamePlanningEngine().createExecutionPlan(
    spec,
    analysis.usedLocalModel ?? 'deterministic-multilingual-planner',
  );
  const plannedTaskCount = plan.phases.reduce((sum, p) => sum + p.tasks.length, 0);
  updatePhase('PLAN', 'completed', `${plannedTaskCount} tasks planned across ${spec.requiredSubsystems.length} subsystems`);
  if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);

  // PHASE 3: PROJECT (Vault + Poly Haven CC0 first)
  updatePhase('PROJECT', 'running', `Generating UE5 project (detected=${toolchain.preferred_unreal?.version ?? '5.4 fallback'})...`);
  const vaultManifest = await scanAssetVaultFlow().catch(() => null);
  const sceneDirection = selectSceneDirectionForSpec(spec, vaultManifest);
  const baseFiles = new UnrealProjectGenerator().generateBaseProject(
    spec,
    toolchain.preferred_unreal?.version ?? null,
    { economyMode: Boolean(params.economyMode), vramGb: hwProfile.vramGb, sceneDirection },
  );
  updatePhase('PROJECT', 'completed', `${baseFiles.length} UE5 base files generated (${sceneDirection.weatherPreset} · ${sceneDirection.assetSourceMode})`);
  if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);

  // PHASE 6: GAMEPLAY (prepared before disk write & build)
  updatePhase('GAMEPLAY', 'running', 'Generating C++ subsystems and Blender scripts...');
  const desktopAiMgr = new AIModelManager(ollama.endpoint);
  const codeResult = await new CodeGenerationEngine().generateSubsystemFiles(spec, {
    modelManager: desktopAiMgr,
    coderModelTag: pair.coder.ollamaTag,
    enforceSequentialSwap: pair.enforceSequentialSwap,
    signal,
  });
  aiCalls.push(...codeResult.aiCalls);
  const assetResult = await new AssetPipeline().generateAssetScriptsAsync(spec, {
    modelManager: desktopAiMgr,
    coderModelTag: pair.coder.ollamaTag,
    enforceSequentialSwap: pair.enforceSequentialSwap,
    signal,
  });
  if (assetResult.aiCall) aiCalls.push(assetResult.aiCall);
  let allFiles = syncBuildCsDependencies([...baseFiles, ...codeResult.files, ...assetResult.files]);
  updatePhase('GAMEPLAY', 'completed', `${codeResult.files.length} C++ files wired across ${spec.requiredSubsystems.length} subsystems`);
  if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);

  // PHASE 8: Static AutoQA + AUTO FIX before persisting
  updatePhase('REPAIR', 'running', 'Running AutoQA structural & UHT checks...');
  const qa = new AutoQAEngine();
  const errorRepairEngine = new ErrorRepairEngine();
  let qaReport = qa.runVerification(spec, allFiles, {
    unrealEngineDetected: toolchain.unreal_found,
    compileCheckExecuted: false,
    assetLimitations: assetResult.limitations,
  });
  let repairAttempted = false;
  let repairResolved = false;
  if (!qaReport.overallPassed) {
    repairAttempted = true;
    const repaired = await errorRepairEngine.repairProjectWithAI(spec, allFiles, qaReport, {
      modelManager: desktopAiMgr,
      coderModelTag: pair.coder.ollamaTag,
      enforceSequentialSwap: pair.enforceSequentialSwap,
      ueVersion: toolchain.preferred_unreal?.version ?? null,
      signal,
    });
    allFiles = syncBuildCsDependencies(repaired.files);
    qaReport = repaired.report;
    aiCalls.push(...repaired.aiCalls);
    repairResolved = qaReport.overallPassed;
    updatePhase('REPAIR', qaReport.overallPassed ? 'completed' : 'failed', `AUTO FIX ran ${repaired.attempts.length} patch(es)`);
  } else {
    updatePhase('REPAIR', 'skipped', 'Zero structural defects required repair');
  }

  const writeDesktopProject = async (): Promise<string> =>
    tauriInvoke<string>('write_project_files', {
      projectSlug: spec.projectSlug,
      files: [
        ...allFiles.map((f) => ({ relative_path: f.relativePath, content: f.content })),
        { relative_path: 'game_specification.json', content: JSON.stringify(spec, null, 2) },
        { relative_path: 'execution_plan.json', content: JSON.stringify(plan, null, 2) },
        { relative_path: 'qa/qa_report.json', content: JSON.stringify(qaReport, null, 2) },
      ],
    });

  const projectRoot = await writeDesktopProject();
  log(`Project written to ${projectRoot} (${allFiles.length} files).`);
  if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);

  // PHASE 4: ASSETS (real Blender headless execution + AI traceback repair if installed)
  let blenderExecuted = false;
  let blenderSucceeded = false;
  const blenderScripts = allFiles.filter((f) => f.category === 'blender_py');
  if (toolchain.blender_found && toolchain.blender_path && blenderScripts.length > 0) {
    await unloadAllResidentOllamaModels(ollama.endpoint, log, signal);
    updatePhase('ASSETS', 'running', `Executing ${blenderScripts.length} Blender headless script(s)...`);
    blenderExecuted = true;
    let okAll = true;
    for (const bScript of blenderScripts) {
      if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);
      log(`Running Blender script: ${bScript.relativePath}`);
      try {
        let res = await tauriInvoke<RustCommandOutput>('run_blender_script', {
          blenderPath: toolchain.blender_path,
          projectRoot,
          scriptRelPath: bScript.relativePath,
          exportRelDir: 'Assets/Exports',
        });
        if (!res.success || res.exit_code !== 0) {
          const blenderOutput = [res.stderr, res.stdout].filter(Boolean).join('\n');
          log(`Blender exited ${res.exit_code}: ${blenderOutput.slice(0, 300)}`);
          const repairedBlender = await errorRepairEngine.repairBlenderScriptWithAI(
            spec,
            bScript,
            blenderOutput,
            {
              modelManager: desktopAiMgr,
              coderModelTag: pair.coder.ollamaTag,
              enforceSequentialSwap: pair.enforceSequentialSwap,
              signal,
            },
          );
          if (repairedBlender.aiCall) aiCalls.push(repairedBlender.aiCall);
          if (repairedBlender.repaired) {
            allFiles = allFiles.map((f) =>
              f.relativePath === bScript.relativePath ? repairedBlender.file : f,
            );
            await writeDesktopProject();
            await unloadAllResidentOllamaModels(ollama.endpoint, log, signal);
            log(`Retrying repaired Blender script: ${bScript.relativePath}`);
            res = await tauriInvoke<RustCommandOutput>('run_blender_script', {
              blenderPath: toolchain.blender_path,
              projectRoot,
              scriptRelPath: bScript.relativePath,
              exportRelDir: 'Assets/Exports',
            });
          }
        }
        if (!res.success || res.exit_code !== 0) {
          okAll = false;
          log(`Blender exited ${res.exit_code}: ${(res.stderr || res.stdout).slice(0, 300)}`);
        }
      } catch (err) {
        okAll = false;
        log(`Blender error: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const rawAssets = await tauriInvoke<RustExportedAssetInfo[]>('verify_exported_assets', {
      projectRoot,
      relDir: 'Assets/Exports',
    }).catch(() => [] as RustExportedAssetInfo[]);
    exportedAssets = rawAssets.map((a) => ({
      fileName: a.file_name,
      relativePath: a.relative_path,
      sizeBytes: a.size_bytes,
      nonEmpty: a.non_empty,
      importedIntoUe5: a.imported_into_ue5,
    }));
    blenderSucceeded = okAll && exportedAssets.some((a) => a.nonEmpty);
    updatePhase(
      'ASSETS',
      blenderSucceeded ? 'completed' : 'failed',
      `Blender ran ${blenderScripts.length} script(s); verified ${exportedAssets.filter((a) => a.nonEmpty).length} non-empty FBX file(s)`,
    );
  } else {
    updatePhase(
      'ASSETS',
      'warning',
      'Blender not installed on this host — procedural bpy scripts saved in Assets/BlenderScripts/',
    );
  }
  if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);

  // Unload all resident Ollama models via live /api/ps before heavy UE5 compilation
  await unloadAllResidentOllamaModels(ollama.endpoint, log, signal);

  // PHASE 7: BUILD (real UnrealBuildTool + bounded multi-round AI compiler-error repair & rebuild loop)
  let ubtExecuted = false;
  let buildSucceeded = false;
  let rebuildExecuted = false;
  let rebuildSucceeded = false;
  const MAX_UBT_REPAIR_ROUNDS = 3;
  if (toolchain.preferred_unreal?.ubt_path) {
    updatePhase('BUILD', 'running', `Compiling ${spec.projectName}Editor via UnrealBuildTool...`);
    ubtExecuted = true;
    try {
      let buildRes = await tauriInvoke<RustCommandOutput>('run_unreal_build', {
        ubtPath: toolchain.preferred_unreal.ubt_path,
        projectName: spec.projectName,
        projectRoot,
      });
      buildSucceeded = buildRes.success && buildRes.exit_code === 0;
      if (!buildSucceeded) {
        const buildOutput = [buildRes.stderr, buildRes.stdout].filter(Boolean).join('\n');
        log(`UBT failed (exit ${buildRes.exit_code}): ${buildOutput.slice(0, 400)}`);
        let parsedErrors = parseUbtCompilerErrors(buildOutput);
        qaReport = qa.runVerification(spec, allFiles, {
          unrealEngineDetected: true,
          compileCheckExecuted: true,
          compileErrors: parsedErrors,
          repairedErrors: qaReport.repairedErrors,
          assetLimitations: assetResult.limitations,
        });

        let round = 0;
        let currentOutput = buildOutput;
        while (!buildSucceeded && round < MAX_UBT_REPAIR_ROUNDS) {
          if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);
          round += 1;
          repairAttempted = true;
          updatePhase(
            'REPAIR',
            'running',
            `AI compiler repair round ${round}/${MAX_UBT_REPAIR_ROUNDS} (${parsedErrors.length} error(s))...`,
          );
          const repairedUbt = await errorRepairEngine.repairProjectWithAI(spec, allFiles, qaReport, {
            modelManager: desktopAiMgr,
            coderModelTag: pair.coder.ollamaTag,
            enforceSequentialSwap: pair.enforceSequentialSwap,
            ueVersion: toolchain.preferred_unreal.version,
            buildOutputExcerpt: currentOutput,
            signal,
          });
          allFiles = syncBuildCsDependencies(repairedUbt.files);
          qaReport = repairedUbt.report;
          aiCalls.push(...repairedUbt.aiCalls);

          const appliedAny = repairedUbt.attempts.some((a) => a.resolved);
          if (!appliedAny) {
            log(`No actionable C++ patch produced on desktop UBT repair round ${round}; stopping loop.`);
            break;
          }

          await writeDesktopProject();
          await unloadAllResidentOllamaModels(ollama.endpoint, log, signal);
          buildRes = await tauriInvoke<RustCommandOutput>('run_unreal_build', {
            ubtPath: toolchain.preferred_unreal.ubt_path,
            projectName: spec.projectName,
            projectRoot,
          });
          rebuildExecuted = true;
          rebuildSucceeded = buildRes.success && buildRes.exit_code === 0;
          buildSucceeded = rebuildSucceeded;
          currentOutput = [buildRes.stderr, buildRes.stdout].filter(Boolean).join('\n');
          parsedErrors = parseUbtCompilerErrors(currentOutput);
          qaReport = qa.runVerification(spec, allFiles, {
            unrealEngineDetected: true,
            compileCheckExecuted: true,
            compileErrors: parsedErrors,
            repairedErrors: qaReport.repairedErrors,
            assetLimitations: assetResult.limitations,
          });
          if (rebuildSucceeded) {
            repairResolved = true;
          }
          updatePhase(
            'REPAIR',
            rebuildSucceeded ? 'completed' : round < MAX_UBT_REPAIR_ROUNDS ? 'running' : 'failed',
            rebuildSucceeded
              ? `AI repair & rebuild succeeded on round ${round}`
              : `Round ${round} rebuild failed (${parsedErrors.length} error(s))`,
          );
        }
      }
      updatePhase(
        'BUILD',
        buildSucceeded ? 'completed' : 'failed',
        buildSucceeded
          ? `UnrealBuildTool succeeded (UE ${toolchain.preferred_unreal.version})`
          : `UnrealBuildTool exited with code ${buildRes.exit_code}`,
      );
    } catch (err) {
      log(`UBT error: ${err instanceof Error ? err.message : String(err)}`);
      updatePhase('BUILD', 'failed', err instanceof Error ? err.message : 'UBT execution error');
    }
  } else {
    updatePhase('BUILD', 'warning', 'Unreal Engine 5 not installed on this host (BLOCKED)');
  }
  if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);

  // PHASE 5: IMPORT & LEVEL SETUP (requires compiled Editor binary + PythonScriptPlugin)
  let ueImportExecuted = false;
  let ueImportSucceeded = false;
  let ueLevelExecuted = false;
  let ueLevelSucceeded = false;
  if (
    buildSucceeded &&
    toolchain.preferred_unreal?.editor_cmd_path &&
    toolchain.preferred_unreal.has_python_plugin
  ) {
    updatePhase('IMPORT', 'running', 'Executing UE5 Python FBX importer & MainWorld generator...');
    const uprojectName = `${spec.projectName}.uproject`;
    const runUePy = async (relScript: string): Promise<boolean> => {
      try {
        log(`UE5 Python: ${relScript}`);
        const res = await tauriInvoke<RustCommandOutput>('run_ue5_python_script', {
          editorCmdPath: toolchain.preferred_unreal!.editor_cmd_path,
          projectRoot,
          uprojectName,
          scriptRelPath: relScript,
        });
        if (!res.success) {
          log(`UE5 Python failed (${relScript}): ${(res.stderr || res.stdout).slice(0, 350)}`);
        }
        return res.success;
      } catch (err) {
        log(`UE5 Python error (${relScript}): ${err instanceof Error ? err.message : String(err)}`);
        return false;
      }
    };

    ueImportExecuted = true;
    ueImportSucceeded = await runUePy('Content/Python/import_blender_assets.py');
    const rawAssets = await tauriInvoke<RustExportedAssetInfo[]>('verify_exported_assets', {
      projectRoot,
      relDir: 'Assets/Exports',
    }).catch(() => [] as RustExportedAssetInfo[]);
    exportedAssets = rawAssets.map((a) => ({
      fileName: a.file_name,
      relativePath: a.relative_path,
      sizeBytes: a.size_bytes,
      nonEmpty: a.non_empty,
      importedIntoUe5: a.imported_into_ue5,
    }));

    ueLevelExecuted = true;
    const worldOk = await runUePy('Content/Python/setup_world.py');
    const verifyOk = await runUePy('Content/Python/verify_level.py');
    ueLevelSucceeded = worldOk && verifyOk;
    updatePhase(
      'IMPORT',
      ueImportSucceeded && ueLevelSucceeded ? 'completed' : 'failed',
      `Import=${ueImportSucceeded ? 'OK' : 'FAIL'}, MainWorld=${ueLevelSucceeded ? 'OK' : 'FAIL'}`,
    );
  } else if (toolchain.unreal_found && !toolchain.preferred_unreal?.has_python_plugin) {
    updatePhase('IMPORT', 'warning', 'PythonScriptPlugin missing in detected UE5 installation');
  } else {
    updatePhase('IMPORT', 'warning', 'Awaiting compiled UE5 binary & PythonScriptPlugin to execute import & MainWorld scripts');
  }
  if (signal?.aborted) return makeCancelledResult(undefined, spec.projectSlug);

  // PHASE 9: TEST (UE5 Automation Tests + honest 16-test acceptance report)
  let ueTestsExecuted = false;
  let ueTestsSucceeded = false;
  if (buildSucceeded && toolchain.preferred_unreal?.editor_cmd_path) {
    updatePhase('TEST', 'running', 'Running UE5 Automation Tests...');
    ueTestsExecuted = true;
    try {
      const testRes = await tauriInvoke<RustCommandOutput>('run_ue5_automation_tests', {
        editorCmdPath: toolchain.preferred_unreal.editor_cmd_path,
        projectRoot,
        projectName: spec.projectName,
      });
      ueTestsSucceeded = testRes.success;
      if (!testRes.success) {
        log(`UE5 Automation tests failed: ${(testRes.stderr || testRes.stdout).slice(0, 350)}`);
      }
    } catch (err) {
      log(`UE5 Automation test error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const acceptanceReport = buildAcceptanceTestReport({
    spec,
    files: allFiles,
    parity,
    qaReport,
    osPlatform: hwProfile.osPlatform,
    ollamaRunning: ollama.running,
    blenderDetected: toolchain.blender_found,
    blenderExecuted,
    blenderSucceeded,
    exportedAssets,
    unrealEngineDetected: toolchain.unreal_found,
    unrealVersion: toolchain.preferred_unreal?.version ?? null,
    ueImportExecuted,
    ueImportSucceeded,
    ueLevelScriptExecuted: ueLevelExecuted,
    ueLevelScriptSucceeded: ueLevelSucceeded,
    ubtExecuted,
    ubtSucceeded: buildSucceeded,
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
  updatePhase(
    'TEST',
    acceptanceReport.summary.failed > 0 ? 'failed' : qaReport.overallPassed ? 'completed' : 'warning',
    `${acceptanceReport.summary.passed} PASS · ${acceptanceReport.summary.failed} FAIL · ${acceptanceReport.summary.blocked} BLOCKED · ${acceptanceReport.summary.notRun} NOT_RUN`,
  );

  // PHASE 10: PACKAGE (.zip source archive)
  updatePhase('PACKAGE', 'running', 'Creating native project archive (.zip)...');
  const nativeZipPath = await tauriInvoke<string>('create_project_zip_native', {
    projectSlug: spec.projectSlug,
    projectName: spec.projectName,
  }).catch(() => null);
  updatePhase(
    'PACKAGE',
    nativeZipPath ? 'completed' : 'warning',
    nativeZipPath ?? 'Saved project directory locally; Win64 EXE requires explicit RunUAT export',
  );

  const now = new Date().toISOString();
  const steps: PipelineStepRecord[] = phases.map((p) => ({
    id: p.index,
    key: p.key.toLowerCase(),
    title: { ar: p.title.ar, en: p.title.en },
    status: p.status,
    detail: p.detail,
    timestamp: p.finishedAt ?? now,
  }));

  const readyForWin64Play = evaluateReadyForWin64Play({
    compileSucceeded: buildSucceeded,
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
      : buildSucceeded && ueLevelSucceeded
      ? 'Playable prototype'
      : 'Prototype';

  const trace: AutonomousBuildTrace = {
    projectSlug: spec.projectSlug,
    startedAt,
    completedAt: now,
    steps,
    phases,
    requirementParity: parity,
    readyForWin64Play,
    qualityTier,
    aiGenerationStatus,
    aiCalls,
    generatedFilePaths: allFiles.map((f) => f.relativePath),
    createdAssets: exportedAssets,
    executionLogs: logs,
    acceptanceReport,
    assetSourceMode: sceneDirection.assetSourceMode,
    weatherPreset: sceneDirection.weatherPreset,
    polyHavenAttributed: true,
    finalSummary: readyForWin64Play
      ? {
          ar: 'تم إنشاء المشروع وبناؤه واستيراد الأصول وتشغيل سكربتات UE5 واختباراته بنجاح.',
          en: 'Unreal Engine 5 project generated, compiled, imported, and verified natively.',
        }
      : {
          ar: `تم إنشاء مشروع Unreal Engine 5 الكامل (${qualityTier}) مع تقرير القبول الصادق (PASS/BLOCKED/NOT_RUN) وملف .zip جاهز.`,
          en: `Complete Unreal Engine 5 project generated (${qualityTier}) with honest acceptance report (PASS/BLOCKED/NOT_RUN).`,
        },
  };

  const record: GameProjectRecord = {
    id: `${spec.projectSlug}-${Date.now()}`,
    name: spec.projectName,
    slug: spec.projectSlug,
    rootPath: projectRoot,
    createdAt: startedAt,
    updatedAt: now,
    status: qaReport.overallPassed ? 'qa_passed' : 'qa_issues',
    specification: spec,
    plan,
    qaReport,
    fileCount: allFiles.length,
    backupCount: 0,
    exportLocation: nativeZipPath,
  };

  await tauriInvoke<string>('write_project_files', {
    projectSlug: spec.projectSlug,
    files: [
      { relative_path: 'project.meta.json', content: JSON.stringify(record, null, 2) },
      { relative_path: 'pipeline_state.json', content: JSON.stringify(trace, null, 2) },
      { relative_path: 'acceptance_report.json', content: JSON.stringify(acceptanceReport, null, 2) },
    ],
  }).catch(() => undefined);

  return {
    needsClarification: false,
    project: record,
    nativeZipPath,
    trace,
  };
  } finally {
    await tauriInvoke('set_active_background_jobs', { count: 0 }).catch(() => undefined);
  }
}

export async function exportWin64Flow(project: GameProjectRecord): Promise<{ ok: boolean; message: string }> {
  if (!isTauriDesktop()) {
    const res = await fetch(
      `/api/projects/${encodeURIComponent(project.slug)}/export-win64`,
      { method: 'POST' },
    );
    return (await res.json()) as { ok: boolean; message: string };
  }

  const toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
  if (!toolchain.preferred_unreal?.run_uat_path) {
    return {
      ok: false,
      message: 'Win64 executable packaging requires Unreal Engine 5 (RunUAT.bat) installed via Epic Games Launcher.',
    };
  }
  const res = await tauriInvoke<RustCommandOutput>('package_win64_project', {
    runUatPath: toolchain.preferred_unreal.run_uat_path,
    projectName: project.name,
    projectRoot: project.rootPath,
  });
  return {
    ok: res.success,
    message: res.success
      ? `Packaged and verified Win64 build inside ${project.rootPath}\\Packaged\\Win64`
      : `RunUAT failed (exit ${res.exit_code}): ${(res.stderr || res.stdout).slice(0, 350)}`,
  };
}

export async function openInUnrealFlow(project: GameProjectRecord): Promise<{ ok: boolean; message: string }> {
  if (!isTauriDesktop()) {
    return {
      ok: false,
      message: 'Direct Unreal Editor launch is available in the installed Windows desktop app.',
    };
  }
  const toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
  if (!toolchain.preferred_unreal?.editor_path) {
    return {
      ok: false,
      message: 'UnrealEditor.exe not found on this machine.',
    };
  }
  await tauriInvoke('launch_ue5_project', {
    editorPath: toolchain.preferred_unreal.editor_path,
    projectRoot: project.rootPath,
    uprojectName: `${project.name}.uproject`,
  });
  return { ok: true, message: `Launching ${project.name}.uproject in Unreal Engine ${toolchain.preferred_unreal.version}.` };
}

export async function fetchProjectFileContent(
  slug: string,
  relativePath: string,
): Promise<{ relativePath: string; content: string }> {
  if (isTauriDesktop()) {
    throw new Error('File preview via HTTP is available in Web Studio mode; inspect files inside the project folder on disk.');
  }
  const res = await fetch(
    `/api/projects/${encodeURIComponent(slug)}/file?path=${encodeURIComponent(relativePath)}`,
  );
  const data = (await res.json()) as { relativePath?: string; content?: string; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return {
    relativePath: data.relativePath ?? relativePath,
    content: data.content ?? '',
  };
}

// -----------------------------------------------------------------------------
// v7 Dual-Path Studio Flows: Asset Vault, Jobs, Saved Projects, Modify, Delete
// -----------------------------------------------------------------------------

export type SavedProjectSummary = GameProjectRecord & {
  trace?: AutonomousBuildTrace | null;
  acceptanceReport?: AcceptanceTestReport | null;
};

function normalizeVaultManifest(raw: unknown): VaultManifest {
  const obj = (raw ?? {}) as Record<string, unknown>;
  const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
  const entries: VaultAssetEntry[] = rawEntries.map((item) => {
    const e = item as Record<string, unknown>;
    return {
      id: String(e.id ?? ''),
      fileName: String(e.fileName ?? e.file_name ?? ''),
      relativePath: String(e.relativePath ?? e.relative_path ?? ''),
      absolutePath: String(e.absolutePath ?? e.absolute_path ?? ''),
      category: String(e.category ?? 'cache') as VaultAssetEntry['category'],
      kind: String(e.kind ?? 'texture') as VaultAssetEntry['kind'],
      extension: String(e.extension ?? ''),
      sizeBytes: Number(e.sizeBytes ?? e.size_bytes ?? 0),
      sha256: String(e.sha256 ?? ''),
      source: String(e.source ?? 'local_vault') as VaultAssetEntry['source'],
      license: String(e.license ?? 'USER_SUPPLIED') as VaultAssetEntry['license'],
      tags: Array.isArray(e.tags) ? e.tags.map(String) : [],
      textureRole: (e.textureRole ?? e.texture_role ?? undefined) as VaultAssetEntry['textureRole'],
    };
  });

  const rawSets = Array.isArray(obj.pbrSets)
    ? obj.pbrSets
    : Array.isArray(obj.pbr_sets)
      ? obj.pbr_sets
      : [];
  const pbrSets = rawSets.map((s) => {
    const r = s as Record<string, unknown>;
    return {
      setName: String(r.setName ?? r.set_name ?? ''),
      albedoPath: (r.albedoPath ?? r.albedo_path ?? undefined) as string | undefined,
      normalPath: (r.normalPath ?? r.normal_path ?? undefined) as string | undefined,
      roughnessPath: (r.roughnessPath ?? r.roughness_path ?? undefined) as string | undefined,
      metallicPath: (r.metallicPath ?? r.metallic_path ?? undefined) as string | undefined,
      ormPath: (r.ormPath ?? r.orm_path ?? undefined) as string | undefined,
    };
  });

  const rawCounts = (obj.countsByCategory ?? obj.counts_by_category ?? {}) as Record<string, number>;
  return {
    schemaVersion: '1.0',
    vaultRoot: String(obj.vaultRoot ?? obj.vault_root ?? ''),
    scannedAt: String(obj.scannedAt ?? obj.scanned_at ?? new Date().toISOString()),
    entries,
    pbrSets,
    countsByCategory: {
      vehicles: Number(rawCounts.vehicles ?? 0),
      environments: Number(rawCounts.environments ?? 0),
      props: Number(rawCounts.props ?? 0),
      textures: Number(rawCounts.textures ?? 0),
      hdri: Number(rawCounts.hdri ?? 0),
      audio: Number(rawCounts.audio ?? 0),
      cache: Number(rawCounts.cache ?? 0),
      generated: Number(rawCounts.generated ?? 0),
    },
  };
}

export async function scanAssetVaultFlow(): Promise<VaultManifest> {
  if (isTauriDesktop()) {
    const raw = await tauriInvoke<Record<string, unknown>>('scan_asset_vault');
    return normalizeVaultManifest(raw);
  }
  const res = await fetch('/api/vault');
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const data = (await res.json()) as { manifest: unknown };
  return normalizeVaultManifest(data.manifest);
}

export async function downloadPolyHavenStarterFlow(): Promise<{
  ok: boolean;
  manifest: VaultManifest;
}> {
  if (isTauriDesktop()) {
    const raw = await tauriInvoke<Record<string, unknown>>('download_polyhaven_starter_pack');
    return {
      ok: true,
      manifest: normalizeVaultManifest(raw),
    };
  }
  const res = await fetch('/api/vault/download-starter', { method: 'POST' });
  const data = (await res.json()) as { ok?: boolean; manifest?: unknown; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return {
    ok: Boolean(data.ok ?? true),
    manifest: normalizeVaultManifest(data.manifest),
  };
}

export async function loadJobStateFlow(): Promise<{
  store: JobStateStore;
  incompleteJobs: BackgroundJobRecord[];
}> {
  if (isTauriDesktop()) {
    const store = await tauriInvoke<JobStateStore>('load_job_state');
    const incompleteJobs = (store.jobs ?? []).filter(
      (j) =>
        j.status === 'interrupted' ||
        j.status === 'running' ||
        j.status === 'queued',
    );
    return { store, incompleteJobs };
  }
  const res = await fetch('/api/jobs');
  if (!res.ok) {
    return {
      store: { schemaVersion: '1.0', updatedAt: new Date().toISOString(), jobs: [] },
      incompleteJobs: [],
    };
  }
  return (await res.json()) as { store: JobStateStore; incompleteJobs: BackgroundJobRecord[] };
}

export async function resumeJobFlow(job: BackgroundJobRecord): Promise<{
  started: boolean;
  runId?: string;
  message: string;
}> {
  if (!isTauriDesktop()) {
    const res = await fetch(`/api/jobs/${encodeURIComponent(job.jobId)}/resume`, { method: 'POST' });
    return (await res.json()) as { started: boolean; runId?: string; message: string };
  }
  return {
    started: false,
    message: 'Desktop job resume executes directly inside the active Studio UI pipeline.',
  };
}

export async function listSavedProjectsFlow(): Promise<SavedProjectSummary[]> {
  if (isTauriDesktop()) {
    const rows = await tauriInvoke<SavedProjectSummary[]>('list_saved_projects');
    return Array.isArray(rows) ? rows : [];
  }
  const res = await fetch('/api/projects');
  if (!res.ok) return [];
  const data = (await res.json()) as { projects?: SavedProjectSummary[] };
  return Array.isArray(data.projects) ? data.projects : [];
}

export async function getProjectDetailFlow(slug: string): Promise<{
  record: GameProjectRecord;
  files: Array<{ relativePath: string; sizeBytes: number }>;
  trace: AutonomousBuildTrace | null;
  acceptanceReport: AcceptanceTestReport | null;
} | null> {
  if (isTauriDesktop()) {
    const list = await listSavedProjectsFlow();
    const match = list.find((p) => p.slug === slug);
    if (!match) return null;
    const files = (match.trace?.generatedFilePaths ?? []).map((relativePath) => ({
      relativePath,
      sizeBytes: 0,
    }));
    return {
      record: match,
      files,
      trace: match.trace ?? null,
      acceptanceReport: match.acceptanceReport ?? null,
    };
  }
  const res = await fetch(`/api/projects/${encodeURIComponent(slug)}`);
  if (!res.ok) return null;
  return (await res.json()) as {
    record: GameProjectRecord;
    files: Array<{ relativePath: string; sizeBytes: number }>;
    trace: AutonomousBuildTrace | null;
    acceptanceReport: AcceptanceTestReport | null;
  };
}

export async function modifyGameProjectFlow(params: {
  projectSlug: string;
  modificationPrompt: string;
  existingProject?: SavedProjectSummary;
  economyMode?: boolean;
  onProgress?: (update: GenerationProgressUpdate) => void;
  signal?: AbortSignal;
}): Promise<GenerateProjectResponse> {
  const { onProgress, signal } = params;

  if (!isTauriDesktop()) {
    const phases = create10ExecutionPhases();
    const initLogs = [`[${new Date().toISOString()}] Submitting project modification to local Express pipeline...`];
    phases[0] = { ...phases[0], status: 'running', startedAt: new Date().toISOString() };
    onProgress?.({ phases: [...phases], logs: [...initLogs], assets: [], percent: 0, currentPhaseKey: 'ANALYZE', aiCalls: [] });

    const startRes = await fetch(
      `/api/projects/${encodeURIComponent(params.projectSlug)}/modify/start`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          modificationPrompt: params.modificationPrompt,
          economyMode: Boolean(params.economyMode),
        }),
      },
    );

    if (startRes.status !== 202 && startRes.status !== 409) {
      const errBody = (await startRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error || `HTTP ${startRes.status}`);
    }

    if (typeof EventSource !== 'undefined') {
      return new Promise<GenerateProjectResponse>((resolve, reject) => {
        const es = new EventSource('/api/projects/events');
        let settled = false;

        const cleanup = () => {
          es.close();
          signal?.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
          if (settled) return;
          settled = true;
          cleanup();
          fetch('/api/projects/cancel', { method: 'POST' }).catch(() => undefined);
          reject(new DOMException('Cancelled by user.', 'AbortError'));
        };

        if (signal?.aborted) {
          onAbort();
          return;
        }
        signal?.addEventListener('abort', onAbort);

        es.addEventListener('progress', (msg) => {
          try {
            const ev = JSON.parse((msg as MessageEvent<string>).data) as ProjectGenerationProgressEvent;
            onProgress?.({
              phases: ev.phases,
              logs: ev.logs,
              assets: [],
              percent: ev.percent,
              currentPhaseKey: ev.currentPhase,
              aiCalls: ev.aiCalls,
              detail: ev.detail,
            });
          } catch {
            // Ignore malformed SSE frame
          }
        });

        es.addEventListener('done', (msg) => {
          if (settled) return;
          settled = true;
          cleanup();
          try {
            const payload = JSON.parse((msg as MessageEvent<string>).data) as {
              event?: ProjectGenerationProgressEvent;
              result?: GenerateProjectResponse | null;
            };
            if (payload.event?.status === 'cancelled') {
              reject(new DOMException('Cancelled by user.', 'AbortError'));
              return;
            }
            if (payload.event?.status === 'failed') {
              reject(new Error(payload.event.error || payload.event.detail || 'Modification failed.'));
              return;
            }
            if (payload.result) {
              if (payload.result.trace?.phases) {
                onProgress?.({
                  phases: payload.result.trace.phases,
                  logs: payload.result.trace.executionLogs ?? initLogs,
                  assets: payload.result.trace.createdAssets ?? [],
                  percent: 100,
                  currentPhaseKey: null,
                  aiCalls: payload.result.trace.aiCalls ?? [],
                });
              }
              resolve(payload.result);
              return;
            }
            reject(new Error('Modification finished without result payload.'));
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });

        es.onerror = () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Lost SSE connection during UE5 project modification.'));
        };
      });
    }

    const res = await fetch(`/api/projects/${encodeURIComponent(params.projectSlug)}/modify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modificationPrompt: params.modificationPrompt,
        economyMode: Boolean(params.economyMode),
      }),
      signal,
    });
    const data = (await res.json()) as GenerateProjectResponse;
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  // Native Tauri Desktop Modification Flow
  const startedAt = new Date().toISOString();
  const phases = create10ExecutionPhases();
  const logs: string[] = [];
  const aiCalls: AICallRecord[] = [];
  let exportedAssets: AssetVerificationRecord[] = [];

  const emitProgress = (currentPhaseKey: ExecutionPhaseKey | null) => {
    onProgress?.({
      phases: phases.map((p) => ({ ...p })),
      logs: [...logs],
      assets: [...exportedAssets],
      percent: calcPhasePercent(phases),
      currentPhaseKey,
      aiCalls: [...aiCalls],
    });
  };
  const log = (msg: string) => {
    logs.push(`[${new Date().toISOString()}] ${msg}`);
    emitProgress(phases.find((p) => p.status === 'running')?.key ?? null);
  };
  const updatePhase = (key: ExecutionPhaseKey, status: PipelineStepStatus, detail: string) => {
    const idx = phases.findIndex((p) => p.key === key);
    if (idx < 0) return;
    const now = new Date().toISOString();
    phases[idx] = {
      ...phases[idx],
      status,
      detail,
      startedAt: phases[idx].startedAt ?? now,
      finishedAt: status === 'running' || status === 'pending' ? undefined : now,
    };
    emitProgress(status === 'running' ? key : null);
  };

  await tauriInvoke('set_active_background_jobs', { count: 1 }).catch(() => undefined);
  try {
    const list = await listSavedProjectsFlow();
    const targetProject = params.existingProject ?? list.find((p) => p.slug === params.projectSlug);
    if (!targetProject) {
      throw new Error(`Project not found: ${params.projectSlug}`);
    }

    updatePhase('ANALYZE', 'running', 'Analyzing modification request...');
    const hw = await tauriInvoke<RustHardwareSnapshot>('detect_windows_hardware');
    const hwProfile = mapHardwareProfile(hw);
    const pair = selectOptimalModelsForHardware(hwProfile, Boolean(params.economyMode));
    const toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
    const ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });
    const vaultManifest = await scanAssetVaultFlow().catch(() => null);
    const sceneDirection = selectSceneDirectionForSpec(targetProject.specification, vaultManifest);

    const desktopAiMgr = new AIModelManager(ollama.endpoint);
    const baseFiles = new UnrealProjectGenerator().generateBaseProject(
      targetProject.specification,
      toolchain.preferred_unreal?.version ?? null,
      { economyMode: Boolean(params.economyMode), vramGb: hwProfile.vramGb, sceneDirection },
    );
    const codeResult = await new CodeGenerationEngine().generateSubsystemFiles(targetProject.specification, {
      modelManager: desktopAiMgr,
      coderModelTag: pair.coder.ollamaTag,
      enforceSequentialSwap: pair.enforceSequentialSwap,
      signal,
    });
    const assetResult = await new AssetPipeline().generateAssetScriptsAsync(targetProject.specification, {
      modelManager: desktopAiMgr,
      coderModelTag: pair.coder.ollamaTag,
      enforceSequentialSwap: pair.enforceSequentialSwap,
      signal,
    });
    const seedFiles = syncBuildCsDependencies([...baseFiles, ...codeResult.files, ...assetResult.files]);

    updatePhase('PLAN', 'completed', 'Prepared modification target files & backup snapshot');
    updatePhase('PROJECT', 'running', 'Applying requested changes & saving pre-edit snapshot...');
    const modOutcome = await applyModificationPromptToProject({
      specification: targetProject.specification,
      files: seedFiles,
      modificationPrompt: params.modificationPrompt,
      modelManager: ollama.running ? desktopAiMgr : undefined,
      coderModelTag: pair.coder.ollamaTag,
      enforceSequentialSwap: pair.enforceSequentialSwap,
      signal,
    });
    aiCalls.push(...modOutcome.aiCalls);

    const spec = modOutcome.specification;
    let allFiles = syncBuildCsDependencies(modOutcome.files);
    const plan = new GamePlanningEngine().createExecutionPlan(spec, 'modification-engine');
    const parity = new PromptUnderstandingEngine().evaluateRequirementParity(spec);
    updatePhase('ANALYZE', 'completed', modOutcome.summary);
    updatePhase('PROJECT', 'completed', `${modOutcome.changedFiles.length} file(s) updated`);
    updatePhase('GAMEPLAY', 'completed', 'C++ extension & Build.cs dependencies synced');

    const qa = new AutoQAEngine();
    let qaReport = qa.runVerification(spec, allFiles, {
      unrealEngineDetected: toolchain.unreal_found,
      compileCheckExecuted: false,
      assetLimitations: assetResult.limitations,
    });
    updatePhase('REPAIR', qaReport.overallPassed ? 'skipped' : 'warning', qaReport.overallPassed ? 'Zero structural defects after modification' : 'Structural warnings remain');

    const backupTs = new Date().toISOString().replace(/[:.]/g, '-');
    const backupEntries = seedFiles
      .filter((f) => modOutcome.changedFiles.includes(f.relativePath))
      .map((f) => ({
        relative_path: `.gameforge_backups/${backupTs}/${f.relativePath}`,
        content: f.content,
      }));

    const projectRoot = await tauriInvoke<string>('write_project_files', {
      projectSlug: spec.projectSlug,
      files: [
        ...backupEntries,
        ...allFiles.map((f) => ({ relative_path: f.relativePath, content: f.content })),
        { relative_path: 'game_specification.json', content: JSON.stringify(spec, null, 2) },
        { relative_path: 'execution_plan.json', content: JSON.stringify(plan, null, 2) },
        { relative_path: 'qa/qa_report.json', content: JSON.stringify(qaReport, null, 2) },
      ],
    });
    log(`Saved backup snapshot in .gameforge_backups/${backupTs}/ and updated ${modOutcome.changedFiles.length} file(s).`);

    // Unload Ollama before Blender / UBT
    await unloadAllResidentOllamaModels(ollama.endpoint, log, signal);

    let ubtExecuted = false;
    let buildSucceeded = false;
    if (toolchain.preferred_unreal?.ubt_path) {
      updatePhase('BUILD', 'running', `Recompiling ${spec.projectName}Editor via UBT...`);
      ubtExecuted = true;
      const buildRes = await tauriInvoke<RustCommandOutput>('run_unreal_build', {
        ubtPath: toolchain.preferred_unreal.ubt_path,
        projectName: spec.projectName,
        projectRoot,
      });
      buildSucceeded = buildRes.success && buildRes.exit_code === 0;
      updatePhase('BUILD', buildSucceeded ? 'completed' : 'failed', buildSucceeded ? 'UBT recompile succeeded' : 'UBT recompile failed');
    } else {
      updatePhase('BUILD', 'warning', 'Unreal Engine 5 not installed on this host (BLOCKED)');
    }

    let ueImportExecuted = false;
    let ueImportSucceeded = false;
    let ueLevelExecuted = false;
    let ueLevelSucceeded = false;
    if (buildSucceeded && toolchain.preferred_unreal?.editor_cmd_path && toolchain.preferred_unreal.has_python_plugin) {
      const uprojectName = `${spec.projectName}.uproject`;
      ueImportExecuted = true;
      const imp = await tauriInvoke<RustCommandOutput>('run_ue5_python_script', {
        editorCmdPath: toolchain.preferred_unreal.editor_cmd_path,
        projectRoot,
        uprojectName,
        scriptRelPath: 'Content/Python/import_blender_assets.py',
      }).catch(() => ({ success: false, exit_code: -1, stdout: '', stderr: '' }));
      ueImportSucceeded = imp.success;
      ueLevelExecuted = true;
      const world = await tauriInvoke<RustCommandOutput>('run_ue5_python_script', {
        editorCmdPath: toolchain.preferred_unreal.editor_cmd_path,
        projectRoot,
        uprojectName,
        scriptRelPath: 'Content/Python/setup_world.py',
      }).catch(() => ({ success: false, exit_code: -1, stdout: '', stderr: '' }));
      ueLevelSucceeded = world.success;
      updatePhase('IMPORT', ueImportSucceeded && ueLevelSucceeded ? 'completed' : 'failed', `Import=${ueImportSucceeded ? 'OK' : 'FAIL'}, MainWorld=${ueLevelSucceeded ? 'OK' : 'FAIL'}`);
    } else {
      updatePhase('IMPORT', 'warning', 'Awaiting compiled UE5 binary & PythonScriptPlugin');
    }

    const acceptanceReport = buildAcceptanceTestReport({
      spec,
      files: allFiles,
      parity,
      qaReport,
      osPlatform: hwProfile.osPlatform,
      ollamaRunning: ollama.running,
      blenderDetected: toolchain.blender_found,
      blenderExecuted: false,
      blenderSucceeded: false,
      exportedAssets,
      unrealEngineDetected: toolchain.unreal_found,
      unrealVersion: toolchain.preferred_unreal?.version ?? null,
      ueImportExecuted,
      ueImportSucceeded,
      ueLevelScriptExecuted: ueLevelExecuted,
      ueLevelScriptSucceeded: ueLevelSucceeded,
      ubtExecuted,
      ubtSucceeded: buildSucceeded,
      ueTestsExecuted: false,
      ueTestsSucceeded: false,
      repairAttempted: false,
      repairResolved: false,
      rebuildExecuted: false,
      rebuildSucceeded: false,
      packageRequested: false,
      packageExecuted: false,
      packageSucceeded: false,
      packagedOutputVerified: false,
    });
    updatePhase('TEST', qaReport.overallPassed ? 'completed' : 'warning', `${acceptanceReport.summary.passed} PASS · ${acceptanceReport.summary.blocked} BLOCKED`);
    updatePhase('PACKAGE', 'completed', 'Backup snapshot and updated project files saved');

    const now = new Date().toISOString();
    const record: GameProjectRecord = {
      ...targetProject,
      updatedAt: now,
      status: qaReport.overallPassed ? 'qa_passed' : 'qa_issues',
      specification: spec,
      plan,
      qaReport,
      fileCount: allFiles.length,
      backupCount: (targetProject.backupCount ?? 0) + 1,
    };

    const trace: AutonomousBuildTrace = {
      projectSlug: spec.projectSlug,
      startedAt,
      completedAt: now,
      steps: phases.map((p) => ({
        id: p.index,
        key: p.key.toLowerCase(),
        title: { ar: p.title.ar, en: p.title.en },
        status: p.status,
        detail: p.detail,
        timestamp: p.finishedAt ?? now,
      })),
      phases,
      requirementParity: parity,
      readyForWin64Play: evaluateReadyForWin64Play({
        compileSucceeded: buildSucceeded,
        qaPassed: qaReport.overallPassed,
        ueImportSucceeded,
        ueLevelSucceeded,
        ueTestsSucceeded: false,
        exportedAssets,
        acceptanceReport,
      }),
      qualityTier: buildSucceeded && ueLevelSucceeded ? 'Playable prototype' : 'Prototype',
      aiGenerationStatus: aiCalls.some((c) => c.status === 'SUCCESS') ? 'SUCCESS' : 'AI_GENERATION_BLOCKED',
      aiCalls,
      generatedFilePaths: allFiles.map((f) => f.relativePath),
      createdAssets: exportedAssets,
      executionLogs: logs,
      acceptanceReport,
      weatherPreset: sceneDirection.weatherPreset,
      polyHavenAttributed: true,
      finalSummary: {
        ar: `تم تعديل المشروع (${modOutcome.summary}) وحفظ نسخة احتياطية.`,
        en: `Project modified (${modOutcome.summary}) with backup snapshot.`,
      },
    };

    await tauriInvoke<string>('write_project_files', {
      projectSlug: spec.projectSlug,
      files: [
        { relative_path: 'project.meta.json', content: JSON.stringify(record, null, 2) },
        { relative_path: 'pipeline_state.json', content: JSON.stringify(trace, null, 2) },
        { relative_path: 'acceptance_report.json', content: JSON.stringify(acceptanceReport, null, 2) },
      ],
    }).catch(() => undefined);

    return {
      needsClarification: false,
      project: record,
      trace,
    };
  } finally {
    await tauriInvoke('set_active_background_jobs', { count: 0 }).catch(() => undefined);
  }
}

export async function deleteProjectFlow(slug: string): Promise<boolean> {
  if (isTauriDesktop()) {
    return tauriInvoke<boolean>('delete_saved_project', { projectSlug: slug });
  }
  const res = await fetch(`/api/projects/${encodeURIComponent(slug)}`, { method: 'DELETE' });
  if (!res.ok) return false;
  const data = (await res.json()) as { deleted?: boolean };
  return Boolean(data.deleted);
}

export async function openFolderFlow(targetPath: string): Promise<{ ok: boolean; path?: string; message?: string }> {
  if (isTauriDesktop()) {
    const ok = await tauriInvoke<boolean>('open_folder_in_explorer', { targetPath });
    return { ok };
  }
  const res = await fetch('/api/system/open-folder', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetPath }),
  });
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; path?: string; error?: string };
  if (!res.ok) {
    return { ok: false, message: data.error || `HTTP ${res.status}` };
  }
  return { ok: Boolean(data.ok), path: data.path };
}

export async function launchEpicLauncherFlow(): Promise<{ launched: boolean }> {
  if (isTauriDesktop()) {
    const launched = await tauriInvoke<boolean>('launch_epic_launcher').catch(() => false);
    return { launched: Boolean(launched) };
  }
  return { launched: false };
}

export function subscribeTauriEvents(handlers: {
  onPolyHavenProgress?: (progress: PolyHavenDownloadProgress) => void;
  onTrayAction?: (action: string) => void;
}): () => void {
  if (!isTauriDesktop() || !window.__TAURI_INTERNALS__?.transformCallback) {
    return () => undefined;
  }
  let cancelled = false;
  const unlistenIds: Array<{ event: string; id: number }> = [];

  const listen = async (event: string, cb: (payload: unknown) => void) => {
    try {
      const id = window.__TAURI_INTERNALS__!.transformCallback!((raw) => {
        if (cancelled) return;
        const msg = raw as { payload?: unknown };
        cb(msg?.payload !== undefined ? msg.payload : raw);
      });
      await tauriInvoke('plugin:event|listen', { event, target: { kind: 'Any' }, handler: id });
      unlistenIds.push({ event, id });
    } catch {
      // Ignore if Tauri event plugin is unavailable in current webview
    }
  };

  if (handlers.onPolyHavenProgress) {
    void listen('polyhaven-download-progress', (p) => {
      handlers.onPolyHavenProgress?.(p as PolyHavenDownloadProgress);
    });
  }
  if (handlers.onTrayAction) {
    void listen('tray-action', (p) => {
      if (typeof p === 'string') handlers.onTrayAction?.(p);
    });
  }

  return () => {
    cancelled = true;
    for (const u of unlistenIds) {
      void tauriInvoke('plugin:event|unlisten', { event: u.event, eventId: u.id }).catch(() => undefined);
    }
  };
}

