import { matchOllamaModel, type SelectedModelPair } from './aiModelManager';
import type {
  HardwareProfile,
  InstallerStageResult,
  OllamaStatus,
  ReadinessCheckItem,
  ReadinessStatus,
  StructuredReadinessReport,
} from './types';

export interface InstallerStageDefinition {
  id: number;
  key: string;
  title: {
    ar: string;
    en: string;
    fr: string;
  };
  estimatedSizeGb?: number;
  requiresLicenseConsent?: boolean;
}

export const INSTALLER_STAGES: InstallerStageDefinition[] = [
  {
    id: 1,
    key: 'os_check',
    title: {
      ar: 'فحص نظام Windows',
      en: 'Verify Windows Operating System',
      fr: 'Vérifier le système Windows',
    },
  },
  {
    id: 2,
    key: 'cpu_check',
    title: {
      ar: 'اكتشاف المعالج',
      en: 'Detect Processor (CPU)',
      fr: 'Détecter le processeur (CPU)',
    },
  },
  {
    id: 3,
    key: 'ram_check',
    title: {
      ar: 'اكتشاف ذاكرة RAM',
      en: 'Detect System Memory (RAM)',
      fr: 'Détecter la mémoire (RAM)',
    },
  },
  {
    id: 4,
    key: 'gpu_check',
    title: {
      ar: 'اكتشاف بطاقة الرسوميات GPU',
      en: 'Detect Graphics Card (GPU)',
      fr: 'Détecter la carte graphique (GPU)',
    },
  },
  {
    id: 5,
    key: 'vram_check',
    title: {
      ar: 'اكتشاف ذاكرة VRAM',
      en: 'Detect Video Memory (VRAM)',
      fr: 'Détecter la mémoire vidéo (VRAM)',
    },
  },
  {
    id: 6,
    key: 'cuda_check',
    title: {
      ar: 'اكتشاف دعم NVIDIA CUDA',
      en: 'Detect NVIDIA CUDA Support',
      fr: 'Détecter la prise en charge CUDA',
    },
  },
  {
    id: 7,
    key: 'storage_check',
    title: {
      ar: 'فحص مساحة التخزين',
      en: 'Check Available Storage Space',
      fr: 'Vérifier l’espace disque',
    },
  },
  {
    id: 8,
    key: 'hardware_profile',
    title: {
      ar: 'تحديد الإعدادات المناسبة للجهاز',
      en: 'Select Optimal Hardware Configuration',
      fr: 'Sélectionner le profil matériel',
    },
  },
  {
    id: 9,
    key: 'software_prereqs',
    title: {
      ar: 'فحص أذونات الكتابة والمسارات',
      en: 'Verify Write Permissions & Prerequisites',
      fr: 'Vérifier les permissions et prérequis',
    },
    estimatedSizeGb: 0.4,
  },
  {
    id: 10,
    key: 'ollama_install',
    title: {
      ar: 'تثبيت أو اكتشاف Ollama',
      en: 'Detect / Install Ollama Runtime',
      fr: 'Détecter / installer Ollama',
    },
    estimatedSizeGb: 0.6,
  },
  {
    id: 11,
    key: 'planner_model',
    title: {
      ar: 'التحقق من نموذج فهم البرومبت والتخطيط',
      en: 'Verify Open-Source Planning Model',
      fr: 'Vérifier le modèle de planification',
    },
    estimatedSizeGb: 4.7,
  },
  {
    id: 12,
    key: 'coder_model',
    title: {
      ar: 'التحقق من نموذج البرمجة مفتوح المصدر',
      en: 'Verify Open-Source Coding Model',
      fr: 'Vérifier le modèle de programmation',
    },
    estimatedSizeGb: 4.7,
  },
  {
    id: 13,
    key: 'model_integrity',
    title: {
      ar: 'التحقق من سلامة النماذج وتنزيلاتها',
      en: 'Verify Model Integrity & Checksums',
      fr: 'Vérifier l’intégrité des modèles',
    },
  },
  {
    id: 14,
    key: 'unreal_engine',
    title: {
      ar: 'اكتشاف Unreal Engine 5 الرسمي وإضافاته',
      en: 'Detect Official Unreal Engine 5 & Plugins',
      fr: 'Détecter Unreal Engine 5 officiel',
    },
    estimatedSizeGb: 42.0,
    requiresLicenseConsent: true,
  },
  {
    id: 15,
    key: 'blender_install',
    title: {
      ar: 'تثبيت أو اكتشاف Blender',
      en: 'Detect / Install Blender',
      fr: 'Détecter / installer Blender',
    },
    estimatedSizeGb: 0.8,
  },
  {
    id: 16,
    key: 'cpp_toolchain',
    title: {
      ar: 'فحص أدوات C++ وWindows SDK',
      en: 'Verify C++ Build Tools & Windows SDK',
      fr: 'Vérifier MSVC C++ et Windows SDK',
    },
    estimatedSizeGb: 6.5,
  },
  {
    id: 17,
    key: 'project_env',
    title: {
      ar: 'إعداد نظام إنشاء المشاريع',
      en: 'Initialize Project Generation Engine',
      fr: 'Initialiser le générateur de projets',
    },
  },
  {
    id: 18,
    key: 'qa_repair_env',
    title: {
      ar: 'إعداد نظام الاختبار والبناء والإصلاح',
      en: 'Initialize Build, QA & AUTO FIX Systems',
      fr: 'Initialiser Build, QA et AUTO FIX',
    },
  },
  {
    id: 19,
    key: 'connectivity_test',
    title: {
      ar: 'اختبار الاتصال والتوقيع والأمان',
      en: 'Verify Integration & Signing Status',
      fr: 'Tester l’intégration et la sécurité',
    },
  },
  {
    id: 20,
    key: 'readiness_check',
    title: {
      ar: 'تقرير الجاهزية النهائي',
      en: 'Structured System Readiness Report',
      fr: 'Rapport de préparation complet',
    },
  },
];

export function createInitialInstallerStages(): InstallerStageResult[] {
  const now = new Date().toISOString();
  return INSTALLER_STAGES.map((stage) => ({
    id: stage.id,
    key: stage.key,
    title: { ar: stage.title.ar, en: stage.title.en, fr: stage.title.fr },
    status: 'pending',
    progressPercent: 0,
    detail: '',
    sizeRequiredGb: stage.estimatedSizeGb,
    canRetry: true,
    timestamp: now,
  }));
}

export interface ReadinessToolchainInput {
  unrealEngineFound: boolean;
  unrealEnginePath: string | null;
  unrealVersion: string | null;
  ueVersionCompatible: boolean;
  unrealBuildToolPath: string | null;
  unrealEditorCmdPath: string | null;
  runUatPath: string | null;
  hasPythonPlugin: boolean;
  blenderFound: boolean;
  blenderPath: string | null;
  blenderVersion: string | null;
  cppCompilerFound: boolean;
  cppCompilerDetail: string;
  windowsSdkFound: boolean;
  windowsSdkVersion: string | null;
  ollamaBinaryFound: boolean;
  ollamaBinaryVersion: string | null;
}

export interface EvaluateReadinessInput {
  hardware: HardwareProfile;
  ollama: OllamaStatus;
  toolchain: ReadinessToolchainInput;
  modelPair: SelectedModelPair;
  workspaceWritable: boolean;
  workspaceError?: string;
  signingStatus?: 'SIGNED' | 'UNSIGNED';
  webview2Verified?: boolean | null;
}

export function isCompatibleUeVersion(version: string | null): boolean {
  if (!version) return false;
  const match = version.match(/(\d+)\.(\d+)/);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 5 || (major === 5 && minor >= 3);
}

export function evaluateSystemReadiness(
  input: EvaluateReadinessInput,
): StructuredReadinessReport {
  const { hardware, ollama, toolchain, modelPair } = input;
  const checks: ReadinessCheckItem[] = [];

  // 1. Operating System
  checks.push({
    id: 'os_platform',
    label: 'Windows 10/11 x64 Host',
    category: 'system',
    mandatory: true,
    status: hardware.isWindows ? 'PASS' : 'BLOCKED',
    detail: hardware.isWindows
      ? `Windows ${hardware.osRelease} (${hardware.osArch})`
      : `${hardware.osPlatform} ${hardware.osRelease} (${hardware.osArch}) — Windows required for native Win64 UE5 builds.`,
    remediation: hardware.isWindows ? undefined : 'Run installer and UE5 packaging on a Windows 10/11 x64 machine.',
  });

  // 2. RAM capacity
  checks.push({
    id: 'ram_capacity',
    label: 'System Memory (RAM)',
    category: 'system',
    mandatory: true,
    status: hardware.totalRamGb >= 8 ? 'PASS' : 'FAIL',
    detail: `${hardware.freeRamGb.toFixed(1)} GB free / ${hardware.totalRamGb.toFixed(1)} GB total${hardware.totalRamGb <= 14 ? ' (sequential model/UBT scheduling enforced)' : ''}`,
    remediation: hardware.totalRamGb < 8 ? 'At least 8 GB RAM required; 12-16 GB recommended.' : undefined,
  });

  // 3. Disk Space
  checks.push({
    id: 'disk_space',
    label: 'Workspace Disk Space',
    category: 'system',
    mandatory: true,
    status: hardware.diskFreeGb >= 15 ? 'PASS' : 'FAIL',
    detail: `${hardware.diskFreeGb.toFixed(1)} GB free / ${hardware.diskTotalGb.toFixed(1)} GB total`,
    remediation: hardware.diskFreeGb < 15 ? 'Free at least 15 GB (60+ GB recommended when installing UE5 + models).' : undefined,
  });

  // 4. Write Permissions
  checks.push({
    id: 'workspace_permissions',
    label: 'Workspace Write Permissions',
    category: 'security',
    mandatory: true,
    status: input.workspaceWritable ? 'PASS' : 'FAIL',
    detail: input.workspaceWritable
      ? 'Read/write/delete probe succeeded in studio workspace.'
      : `Write permission check failed: ${input.workspaceError ?? 'Access denied'}`,
    remediation: input.workspaceWritable ? undefined : 'Choose a writable user directory for GAMEFORGE AI projects.',
  });

  // 5. Ollama Binary
  const ollamaBinPass = toolchain.ollamaBinaryFound || ollama.installed;
  checks.push({
    id: 'ollama_binary',
    label: 'Ollama CLI Binary',
    category: 'ai',
    mandatory: true,
    status: ollamaBinPass ? 'PASS' : 'NOT_INSTALLED',
    detail: ollamaBinPass
      ? toolchain.ollamaBinaryVersion ?? `Detected via local daemon v${ollama.version ?? 'unknown'}`
      : 'ollama executable not found on PATH or standard Windows install path.',
    remediation: ollamaBinPass ? undefined : 'Install official Ollama runtime via winget (Ollama.Ollama) or ollama.com.',
  });

  // 6. Ollama Service
  checks.push({
    id: 'ollama_service',
    label: 'Ollama Local Service',
    category: 'ai',
    mandatory: true,
    status: ollama.running ? 'PASS' : ollamaBinPass ? 'FAIL' : 'NOT_INSTALLED',
    detail: ollama.running
      ? `Running at ${ollama.endpoint} (v${ollama.version ?? 'unknown'})`
      : ollama.error ?? `Unreachable at ${ollama.endpoint}`,
    remediation: ollama.running ? undefined : 'Start Ollama service locally (`ollama serve`) on port 11434.',
  });

  // 7. Planner Model (strict match, no prefix confusion)
  const plannerMatch = matchOllamaModel(
    ollama.installedModels,
    modelPair.planner.ollamaTag,
    ollama.modelDetails,
  );
  const plannerStatus: ReadinessStatus = !ollama.running
    ? 'BLOCKED'
    : plannerMatch.corrupted
      ? 'FAIL'
      : plannerMatch.installed
        ? 'PASS'
        : 'NOT_INSTALLED';
  checks.push({
    id: 'planner_model',
    label: `Planner Model (${modelPair.planner.ollamaTag})`,
    category: 'ai',
    mandatory: true,
    status: plannerStatus,
    detail: plannerMatch.reason,
    remediation: plannerMatch.installed ? undefined : `Run: ollama pull ${modelPair.planner.ollamaTag}`,
  });

  // 8. Coder Model (strict match — qwen2.5 != qwen2.5-coder)
  const coderMatch = matchOllamaModel(
    ollama.installedModels,
    modelPair.coder.ollamaTag,
    ollama.modelDetails,
  );
  const coderStatus: ReadinessStatus = !ollama.running
    ? 'BLOCKED'
    : coderMatch.corrupted
      ? 'FAIL'
      : coderMatch.installed
        ? 'PASS'
        : 'NOT_INSTALLED';
  checks.push({
    id: 'coder_model',
    label: `Coder Model (${modelPair.coder.ollamaTag})`,
    category: 'ai',
    mandatory: true,
    status: coderStatus,
    detail: coderMatch.reason,
    remediation: coderMatch.installed ? undefined : `Run: ollama pull ${modelPair.coder.ollamaTag}`,
  });

  // 9. Unreal Engine 5 + Version + UBT + RunUAT
  const ueComplete =
    toolchain.unrealEngineFound &&
    toolchain.ueVersionCompatible &&
    Boolean(toolchain.unrealBuildToolPath) &&
    Boolean(toolchain.unrealEditorCmdPath) &&
    Boolean(toolchain.runUatPath);
  const ueStatus: ReadinessStatus = !toolchain.unrealEngineFound
    ? 'NOT_INSTALLED'
    : ueComplete
      ? 'PASS'
      : 'FAIL';
  checks.push({
    id: 'unreal_engine_5',
    label: 'Unreal Engine 5 (5.3+ / UBT / RunUAT)',
    category: 'engine',
    mandatory: true,
    status: ueStatus,
    detail: !toolchain.unrealEngineFound
      ? 'No Unreal Engine 5 installation detected.'
      : `UE ${toolchain.unrealVersion ?? 'unknown'} at ${toolchain.unrealEnginePath}; UBT=${Boolean(toolchain.unrealBuildToolPath)}; EditorCmd=${Boolean(toolchain.unrealEditorCmdPath)}; RunUAT=${Boolean(toolchain.runUatPath)}`,
    remediation: ueComplete
      ? undefined
      : 'Install Unreal Engine 5.3+ via official Epic Games Launcher and ensure Engine/Build/BatchFiles/RunUAT.bat exists.',
  });

  // 10. PythonScriptPlugin
  checks.push({
    id: 'ue5_python_plugin',
    label: 'UE5 PythonScriptPlugin',
    category: 'engine',
    mandatory: true,
    status: !toolchain.unrealEngineFound
      ? 'BLOCKED'
      : toolchain.hasPythonPlugin
        ? 'PASS'
        : 'FAIL',
    detail: !toolchain.unrealEngineFound
      ? 'Blocked until Unreal Engine 5 is installed.'
      : toolchain.hasPythonPlugin
        ? 'Engine/Plugins/Experimental/PythonScriptPlugin verified.'
        : 'PythonScriptPlugin.uplugin not found in Unreal Engine installation.',
    remediation: toolchain.hasPythonPlugin ? undefined : 'Ensure Unreal Engine Python Editor Script Plugin is installed.',
  });

  // 11. Blender
  checks.push({
    id: 'blender',
    label: 'Blender 3D CLI',
    category: 'assets',
    mandatory: true,
    status: toolchain.blenderFound ? 'PASS' : 'NOT_INSTALLED',
    detail: toolchain.blenderFound
      ? `${toolchain.blenderVersion} (${toolchain.blenderPath})`
      : 'Blender CLI executable not detected.',
    remediation: toolchain.blenderFound ? undefined : 'Install Blender 4.2+ via winget (BlenderFoundation.Blender) or blender.org.',
  });

  // 12. Visual Studio C++ Build Tools
  const msvcStatus: ReadinessStatus = hardware.isWindows
    ? toolchain.cppCompilerFound
      ? 'PASS'
      : 'NOT_INSTALLED'
    : 'BLOCKED';
  checks.push({
    id: 'cpp_msvc_toolchain',
    label: 'Visual Studio 2022 C++ Build Tools',
    category: 'toolchain',
    mandatory: true,
    status: msvcStatus,
    detail: toolchain.cppCompilerDetail,
    remediation: msvcStatus === 'PASS' ? undefined : 'Install Visual Studio 2022 Desktop/Game Development with C++ workload.',
  });

  // 13. Windows SDK
  const sdkStatus: ReadinessStatus = hardware.isWindows
    ? toolchain.windowsSdkFound
      ? 'PASS'
      : 'NOT_INSTALLED'
    : 'BLOCKED';
  checks.push({
    id: 'windows_sdk',
    label: 'Windows 10/11 SDK',
    category: 'toolchain',
    mandatory: true,
    status: sdkStatus,
    detail: hardware.isWindows
      ? toolchain.windowsSdkFound
        ? `Windows SDK v${toolchain.windowsSdkVersion ?? '10.0'} verified`
        : 'Windows Kits 10 Include directory not found.'
      : 'Windows SDK only present on Windows hosts.',
    remediation: sdkStatus === 'PASS' ? undefined : 'Install Windows 10/11 SDK component in Visual Studio Installer.',
  });

  // 14. WebView2 Runtime (non-mandatory for Node server mode, checked on Windows)
  checks.push({
    id: 'webview2_runtime',
    label: 'Microsoft Edge WebView2 Runtime',
    category: 'system',
    mandatory: false,
    status:
      input.webview2Verified === true
        ? 'PASS'
        : input.webview2Verified === false
          ? 'NOT_INSTALLED'
          : 'NOT_TESTED',
    detail:
      input.webview2Verified === true
        ? 'WebView2 runtime verified for Tauri v2 desktop window.'
        : input.webview2Verified === false
          ? 'WebView2 runtime missing on Windows host.'
          : 'WebView2 runtime check skipped outside desktop installer shell.',
  });

  // 15. Security / Code Signing transparency (advisory, never faked)
  const signingStatus = input.signingStatus ?? 'UNSIGNED';
  checks.push({
    id: 'code_signing',
    label: 'Windows Binary Code Signing',
    category: 'security',
    mandatory: false,
    status: signingStatus === 'SIGNED' ? 'PASS' : 'BLOCKED',
    detail:
      signingStatus === 'SIGNED'
        ? 'Authenticode signing certificate configured.'
        : 'UNSIGNED: No Authenticode certificate thumbprint configured; Smart App Control / Windows Defender stays active and user approval is preserved.',
  });

  const mandatoryChecks = checks.filter((c) => c.mandatory);
  const hasMandatoryFail = mandatoryChecks.some((c) => c.status === 'FAIL');
  const allMandatoryPass = mandatoryChecks.every((c) => c.status === 'PASS');

  const overallStatus: ReadinessStatus = allMandatoryPass
    ? 'PASS'
    : hasMandatoryFail
      ? 'FAIL'
      : 'BLOCKED';

  const summary = {
    pass: checks.filter((c) => c.status === 'PASS').length,
    fail: checks.filter((c) => c.status === 'FAIL').length,
    blocked: checks.filter((c) => c.status === 'BLOCKED').length,
    notInstalled: checks.filter((c) => c.status === 'NOT_INSTALLED').length,
    notTested: checks.filter((c) => c.status === 'NOT_TESTED').length,
  };

  return {
    evaluatedAt: new Date().toISOString(),
    overallStatus,
    allMandatoryReady: allMandatoryPass,
    signingStatus,
    checks,
    summary,
  };
}
