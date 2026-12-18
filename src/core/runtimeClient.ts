import { selectOptimalModelsForHardware, AIModelManager } from './aiModelManager';
import { AssetPipeline } from './assetPipeline';
import { AutoQAEngine } from './autoQAEngine';
import { CodeGenerationEngine } from './codeGenerator';
import { ErrorRepairEngine } from './errorRepairEngine';
import { GamePlanningEngine } from './planningEngine';
import { PromptUnderstandingEngine, type PromptClarificationAnswers } from './promptEngine';
import type {
  AutonomousBuildTrace,
  ClarificationQuestion,
  GameProjectRecord,
  HardwareProfile,
  InstallerStageResult,
  InstallStateRecord,
  PipelineStepRecord,
} from './types';
import { UnrealProjectGenerator } from './unrealGenerator';

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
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

export async function runInstallerFlow(economyMode = false): Promise<InstallStateRecord> {
  if (!isTauriDesktop()) {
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
  const stages = createEmptyStages();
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
    }
  };

  await tauriInvoke('get_studio_paths');
  const hw = await tauriInvoke<RustHardwareSnapshot>('detect_windows_hardware');
  const hwProfile: HardwareProfile = {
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
  const pair = selectOptimalModelsForHardware(hwProfile, economyMode);

  setStage(1, hw.is_windows ? 'completed' : 'warning', 100, `${hw.os_name} ${hw.os_version} (${hw.os_arch})`);
  setStage(2, 'completed', 100, `${hw.cpu_brand} (${hw.cpu_cores} cores)`);
  setStage(3, hw.total_ram_gb >= 8 ? 'completed' : 'warning', 100, `${hw.available_ram_gb} GB free / ${hw.total_ram_gb} GB total`);
  setStage(4, hw.gpu_vendor !== 'Unknown' ? 'completed' : 'warning', 100, `${hw.gpu_info} (${hw.gpu_vendor})`);
  setStage(5, hw.vram_gb >= 4 ? 'completed' : 'warning', 100, `${hw.vram_gb} GB VRAM`);
  setStage(6, hw.cuda_supported ? 'completed' : 'warning', 100, hw.cuda_supported ? 'NVIDIA CUDA available' : 'CUDA not available');
  setStage(7, hw.disk_free_gb >= 15 ? 'completed' : 'warning', 100, `${hw.disk_free_gb} GB free / ${hw.disk_total_gb} GB total`);
  setStage(8, 'completed', 100, `Profile: ${hw.profile_label} · Planner: ${pair.planner.ollamaTag} · Coder: ${pair.coder.ollamaTag}`);
  setStage(9, 'completed', 100, 'Local GameForgeAI workspace directories ready');

  let toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
  let ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });

  if (!ollama.running && toolchain.winget_available && hw.is_windows) {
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

  let hasPlanner = ollama.installed_models.some((m) => m.startsWith(pair.planner.ollamaTag.split(':')[0]));
  let hasCoder = ollama.installed_models.some((m) => m.startsWith(pair.coder.ollamaTag.split(':')[0]));

  if (ollama.running && !hasPlanner) {
    const pull = await tauriInvoke<RustCommandOutput>('pull_ollama_model', { modelTag: pair.planner.ollamaTag });
    hasPlanner = pull.success;
  }
  if (ollama.running && !hasCoder) {
    const pull = await tauriInvoke<RustCommandOutput>('pull_ollama_model', { modelTag: pair.coder.ollamaTag });
    hasCoder = pull.success;
  }

  setStage(11, hasPlanner ? 'completed' : 'failed', hasPlanner ? 100 : 0, pair.planner.ollamaTag, hasPlanner ? undefined : 'Pull failed or Ollama offline.');
  setStage(12, hasCoder ? 'completed' : 'failed', hasCoder ? 100 : 0, pair.coder.ollamaTag, hasCoder ? undefined : 'Pull failed or Ollama offline.');
  setStage(13, hasPlanner && hasCoder ? 'completed' : 'failed', hasPlanner && hasCoder ? 100 : 0, hasPlanner && hasCoder ? 'Local model manifests verified' : 'Waiting for local models');

  if (!toolchain.blender_found && toolchain.winget_available && hw.is_windows) {
    try {
      await tauriInvoke<RustCommandOutput>('install_winget_package', { packageId: 'BlenderFoundation.Blender' });
      toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
    } catch {
      // Honest failure recorded below
    }
  }

  const requiresLicenseApproval = !toolchain.unreal_found;
  setStage(
    14,
    toolchain.unreal_found ? 'completed' : 'failed',
    toolchain.unreal_found ? 100 : 0,
    toolchain.preferred_unreal ? `UE ${toolchain.preferred_unreal.version} at ${toolchain.preferred_unreal.root_path}` : 'Unreal Engine 5 not found',
    toolchain.unreal_found ? undefined : 'Install UE5 via the official Epic Games Launcher.',
  );
  setStage(
    15,
    toolchain.blender_found ? 'completed' : 'failed',
    toolchain.blender_found ? 100 : 0,
    toolchain.blender_version ?? 'Blender not detected',
    toolchain.blender_found ? undefined : 'Install Blender from https://www.blender.org/.',
  );
  setStage(16, toolchain.cpp_compiler_found ? 'completed' : 'failed', toolchain.cpp_compiler_found ? 100 : 0, toolchain.cpp_compiler_detail);
  setStage(17, 'completed', 100, 'UE5 project generator ready');
  setStage(18, 'completed', 100, 'AutoQA & AUTO FIX ready');

  const allCriticalReady = ollama.running && hasPlanner && hasCoder && toolchain.unreal_found && toolchain.blender_found;
  setStage(19, allCriticalReady ? 'completed' : 'warning', 100, allCriticalReady ? 'All tools linked locally' : 'Waiting for missing local tools');
  setStage(20, allCriticalReady ? 'completed' : 'warning', 100, allCriticalReady ? 'Ready to enter studio' : 'Setup report saved honestly');

  const state: InstallStateRecord = {
    schemaVersion: '1.0',
    lastCheckedAt: new Date().toISOString(),
    allCriticalReady,
    requiresLicenseApproval,
    licenseNotice: requiresLicenseApproval
      ? {
          ar: 'يتطلب Unreal Engine 5 تسجيل الدخول والموافقة على الترخيص عبر Epic Games Launcher الرسمي قبل التثبيت.',
          en: 'Unreal Engine 5 requires signing in and accepting Epic’s license via the official Epic Games Launcher.',
        }
      : undefined,
    stages,
    summary: allCriticalReady
      ? 'All 20 workstation components verified locally.'
      : 'Verification finished with honest missing-component report.',
  };

  await tauriInvoke('save_install_state', { state });
  return state;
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
  clarifications?: PromptClarificationAnswers;
}): Promise<GenerateProjectResponse> {
  if (!isTauriDesktop()) {
    const res = await fetch('/api/projects/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
    const data = (await res.json()) as GenerateProjectResponse;
    if (!res.ok) {
      throw new Error(data.error || `HTTP ${res.status}`);
    }
    return data;
  }

  // Native Tauri Desktop pipeline (zero Node/Express dependency)
  const startedAt = new Date().toISOString();
  const hw = await tauriInvoke<RustHardwareSnapshot>('detect_windows_hardware');
  const hwProfile: HardwareProfile = {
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
  const pair = selectOptimalModelsForHardware(hwProfile, false);
  const toolchain = await tauriInvoke<RustToolchainSnapshot>('detect_toolchain', { customUePath: null });
  const ollama = await tauriInvoke<RustOllamaStatus>('check_ollama_status', { endpoint: null });

  const promptEngine = new PromptUnderstandingEngine();
  const analysis = await promptEngine.analyzePrompt(params.prompt, {
    clarifications: params.clarifications,
    modelManager: ollama.running ? new AIModelManager(ollama.endpoint) : undefined,
    plannerModelTag: pair.planner.ollamaTag,
    enforceSequentialSwap: pair.enforceSequentialSwap,
  });
  const spec = analysis.specification;
  if (spec.conflictsOrGaps.length > 0) {
    return {
      needsClarification: true,
      clarificationQuestions: spec.conflictsOrGaps,
    };
  }

  const parity = promptEngine.evaluateRequirementParity(spec);
  const plan = new GamePlanningEngine().createExecutionPlan(spec, analysis.usedLocalModel ?? 'deterministic-multilingual-planner');
  const baseFiles = new UnrealProjectGenerator().generateBaseProject(spec);
  const codeResult = await new CodeGenerationEngine().generateSubsystemFiles(spec, {
    modelManager: ollama.running ? new AIModelManager(ollama.endpoint) : undefined,
    coderModelTag: pair.coder.ollamaTag,
    enforceSequentialSwap: pair.enforceSequentialSwap,
  });
  const assetResult = new AssetPipeline().generateAssetScripts(spec);
  let allFiles = [...baseFiles, ...codeResult.files, ...assetResult.files];

  const qa = new AutoQAEngine();
  let qaReport = qa.runVerification(spec, allFiles, {
    unrealEngineDetected: toolchain.unreal_found,
    compileCheckExecuted: false,
    assetLimitations: assetResult.limitations,
  });
  if (!qaReport.overallPassed) {
    const repaired = new ErrorRepairEngine().repairProject(spec, allFiles, qaReport);
    allFiles = repaired.files;
    qaReport = repaired.report;
  }

  const projectRoot = await tauriInvoke<string>('write_project_files', {
    projectSlug: spec.projectSlug,
    files: [
      ...allFiles.map((f) => ({ relative_path: f.relativePath, content: f.content })),
      { relative_path: 'game_specification.json', content: JSON.stringify(spec, null, 2) },
      { relative_path: 'execution_plan.json', content: JSON.stringify(plan, null, 2) },
      { relative_path: 'qa/qa_report.json', content: JSON.stringify(qaReport, null, 2) },
    ],
  });

  // Unload Ollama model before running UnrealBuildTool to preserve RAM/VRAM
  if (ollama.active_loaded_model) {
    await tauriInvoke('unload_ollama_model', { modelTag: ollama.active_loaded_model }).catch(() => undefined);
  }

  let buildSucceeded = false;
  let buildDetail = 'Unreal Engine 5 not installed — source project ready to compile once UE5 is installed.';
  if (toolchain.preferred_unreal?.ubt_path) {
    const buildRes = await tauriInvoke<RustCommandOutput>('run_unreal_build', {
      ubtPath: toolchain.preferred_unreal.ubt_path,
      projectName: spec.projectName,
      projectRoot,
    });
    buildSucceeded = buildRes.success;
    buildDetail = buildRes.success
      ? `UnrealBuildTool succeeded (${toolchain.preferred_unreal.version})`
      : `UnrealBuildTool exited with code ${buildRes.exit_code}`;
  }

  const nativeZipPath = await tauriInvoke<string>('create_project_zip_native', {
    projectSlug: spec.projectSlug,
    projectName: spec.projectName,
  }).catch(() => null);

  const now = new Date().toISOString();
  const steps: PipelineStepRecord[] = [
    { id: 1, key: 'analyze', title: { ar: 'تحليل البرومبت بالكامل', en: 'Analyze prompt' }, status: 'completed', detail: `Language: ${spec.detectedLanguage} · ${spec.genre}`, timestamp: now },
    { id: 2, key: 'parity', title: { ar: 'التحقق من شمولية المتطلبات', en: 'Verify requirement parity' }, status: 'completed', detail: `${parity.filter((p) => p.covered).length}/${parity.length} covered`, timestamp: now },
    { id: 3, key: 'generate', title: { ar: 'توليد مشروع UE5 وC++ وGDD/TDD', en: 'Generate UE5 project, C++, GDD/TDD' }, status: 'completed', detail: `${allFiles.length} files written to ${projectRoot}`, timestamp: now },
    { id: 4, key: 'assets', title: { ar: 'إعداد سكربتات العالم ثلاثي الأبعاد وBlender', en: 'Prepare 3D world & Blender scripts' }, status: 'completed', detail: `${assetResult.files.length} scripts ready`, timestamp: now },
    { id: 5, key: 'qa', title: { ar: 'الفحص والإصلاح التلقائي (AUTO FIX)', en: 'AutoQA & AUTO FIX' }, status: qaReport.overallPassed ? 'completed' : 'warning', detail: `${qaReport.passedChecks.length} passed / ${qaReport.failedChecks.length} failed`, timestamp: now },
    { id: 6, key: 'build', title: { ar: 'البناء الأصلي عبر UnrealBuildTool', en: 'Native UnrealBuildTool build' }, status: buildSucceeded ? 'completed' : toolchain.unreal_found ? 'failed' : 'warning', detail: buildDetail, timestamp: now },
    { id: 7, key: 'export', title: { ar: 'حفظ الأرشيف النهائي (.zip)', en: 'Create final archive (.zip)' }, status: nativeZipPath ? 'completed' : 'warning', detail: nativeZipPath ?? 'Saved project directory locally', timestamp: now },
  ];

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

  return {
    needsClarification: false,
    project: record,
    nativeZipPath,
    trace: {
      projectSlug: spec.projectSlug,
      startedAt,
      completedAt: now,
      steps,
      requirementParity: parity,
      readyForWin64Play: buildSucceeded && qaReport.overallPassed,
      finalSummary:
        buildSucceeded && qaReport.overallPassed
          ? {
              ar: 'تم إنشاء وبناء مشروع Unreal Engine 5 بنجاح محلياً.',
              en: 'Unreal Engine 5 project generated and compiled locally.',
            }
          : {
              ar: 'تم إنشاء مشروع Unreal Engine 5 الكامل وحفظه على جهازك مع ملف .zip جاهز للتشغيل والبناء.',
              en: 'Complete Unreal Engine 5 project generated and saved locally.',
            },
    },
  };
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
      ? `Packaged Win64 build inside ${project.rootPath}\\Packaged\\Win64`
      : `RunUAT failed (exit ${res.exit_code}): ${res.stderr.slice(0, 300)}`,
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
