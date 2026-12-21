export type Language = 'ar' | 'en' | 'fr';

export type GpuVendor = 'NVIDIA' | 'AMD' | 'Intel' | 'Unknown';

export type HardwareTier = 'economy' | 'standard' | 'workstation';

export interface HardwareProfile {
  osPlatform: string;
  osRelease: string;
  osArch: string;
  isWindows: boolean;
  cpuModel: string;
  cpuCores: number;
  totalRamGb: number;
  freeRamGb: number;
  gpuName: string;
  gpuVendor: GpuVendor;
  vramGb: number;
  cudaSupported: boolean;
  diskFreeGb: number;
  diskTotalGb: number;
  recommendedTier: HardwareTier;
  economyModeRecommended: boolean;
  detectedAt: string;
}

export interface OpenSourceModelSpec {
  id: string;
  role: 'planner' | 'coder';
  ollamaTag: string;
  displayName: string;
  family: string;
  parameterSize: string;
  quantization: string;
  license: string;
  sourceUrl: string;
  downloadSizeGb: number;
  minRamGb: number;
  minVramGb: number;
  tier: HardwareTier;
  multilingualArabic: boolean;
  description: {
    ar: string;
    en: string;
  };
}

export interface OllamaModelInventoryEntry {
  name: string;
  size?: number;
  digest?: string;
  modifiedAt?: string;
}

export interface OllamaStatus {
  installed: boolean;
  running: boolean;
  endpoint: string;
  version: string | null;
  installedModels: string[];
  modelDetails?: OllamaModelInventoryEntry[];
  activeLoadedModel: string | null;
  loadedModels?: string[];
  error: string | null;
}

export type ReadinessStatus =
  | 'PASS'
  | 'FAIL'
  | 'BLOCKED'
  | 'NOT_INSTALLED'
  | 'NOT_TESTED';

export interface ReadinessCheckItem {
  id: string;
  label: string;
  category?: 'system' | 'security' | 'ai' | 'engine' | 'assets' | 'toolchain';
  mandatory: boolean;
  status: ReadinessStatus;
  detail: string;
  remediation?: string;
}

export interface StructuredReadinessReport {
  evaluatedAt: string;
  overallStatus: ReadinessStatus;
  allMandatoryReady: boolean;
  signingStatus: 'SIGNED' | 'UNSIGNED';
  checks: ReadinessCheckItem[];
  summary: {
    pass: number;
    fail: number;
    blocked: number;
    notInstalled: number;
    notTested: number;
  };
}

export interface InstallerProgressEvent {
  runId: string;
  phaseId: number;
  phaseKey: string;
  operation: string;
  percent: number;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBytesPerSec: number | null;
  etaSeconds: number | null;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  error?: string;
  timestamp: string;
}

export type InstallerStageStatus =
  | 'pending'
  | 'running'
  | 'completed'
  | 'warning'
  | 'failed'
  | 'skipped';

export interface InstallerStageResult {
  id: number;
  key: string;
  title: {
    ar: string;
    en: string;
    fr?: string;
  };
  status: InstallerStageStatus;
  progressPercent: number;
  detail: string;
  sizeRequiredGb?: number;
  downloadedBytes?: number;
  totalBytes?: number | null;
  speedBytesPerSec?: number | null;
  etaSeconds?: number | null;
  errorReason?: string;
  canRetry: boolean;
  timestamp: string;
}

export interface InstallPathsConfig {
  unrealEnginePath: string;
  modelsDirectory: string;
  projectsDirectory: string;
  blenderPath: string;
  ollamaEndpoint: string;
}

export interface AICallRecord {
  id: string;
  role: 'planner' | 'coder';
  modelTag: string;
  task: string;
  inputPreview: string;
  outputPreview: string;
  status: 'SUCCESS' | 'FAILED' | 'AI_GENERATION_BLOCKED';
  durationMs: number;
  error?: string;
  generatedFilePaths: string[];
  timestamp: string;
}

export type GameSubsystemType =
  | 'PlayerController'
  | 'Character'
  | 'Camera'
  | 'Movement'
  | 'Interaction'
  | 'Combat'
  | 'Mission'
  | 'Inventory'
  | 'Vehicle'
  | 'RaceSystem'
  | 'AI'
  | 'PoliceSystem'
  | 'DayNightCycle'
  | 'SaveSystem'
  | 'UI'
  | 'Audio';

export interface GameCharacterSpec {
  name: string;
  role: 'player' | 'npc' | 'enemy' | 'law_enforcement';
  controllable: boolean;
  behaviors: string[];
}

export interface GameEnvironmentSpec {
  name: string;
  scale: 'compact' | 'medium' | 'open_world';
  biome: string;
  timeOfDay: 'static' | 'day_night_cycle';
  features: string[];
}

export interface GameMissionSpec {
  id: string;
  title: string;
  objectiveType: 'reach' | 'collect' | 'escort' | 'defeat' | 'deliver' | 'evade';
  description: string;
  acceptanceCriteria: string[];
}

export interface GameAssetRequirement {
  id: string;
  name: string;
  category: 'mesh' | 'character' | 'vehicle' | 'environment' | 'material' | 'audio' | 'ui';
  sourceTool: 'blender_bpy' | 'ue5_primitive' | 'external_licensed_required';
  exportFormat: 'fbx' | 'wav' | 'uasset' | 'script';
  blenderScriptPath?: string;
  ueTargetPath: string;
  fallbackNote?: string;
}

export interface ClarificationQuestion {
  id: string;
  field: string;
  question: {
    ar: string;
    en: string;
  };
  reason: {
    ar: string;
    en: string;
  };
  options: {
    value: string;
    label: {
      ar: string;
      en: string;
    };
  }[];
}

export interface GameSpecification {
  schemaVersion: '1.0';
  projectName: string;
  projectSlug: string;
  originalPrompt: string;
  detectedLanguage: string;
  originalRequirements: string[];
  genre: string;
  perspective: 'third_person' | 'first_person' | 'top_down' | 'isometric';
  visualStyle: 'realistic' | 'stylized' | 'low_poly' | 'noir';
  characters: GameCharacterSpec[];
  environments: GameEnvironmentSpec[];
  requiredSubsystems: GameSubsystemType[];
  missions: GameMissionSpec[];
  controls: {
    movement: string;
    camera: string;
    actions: string[];
  };
  physics: {
    gravityScale: number;
    vehiclePhysics: boolean;
    ragdollAndCollisions: boolean;
  };
  audio: {
    ambientSoundscape: boolean;
    sfxEvents: string[];
  };
  ui: {
    hudElements: string[];
    menus: string[];
    rtlSupport: boolean;
  };
  performanceBudget: {
    targetFps: number;
    worldPartition: boolean;
    economyModeCapable: boolean;
  };
  acceptanceCriteria: {
    id: string;
    system: GameSubsystemType;
    description: string;
    testClassName: string;
  }[];
  assets: GameAssetRequirement[];
  projectFiles: string[];
  conflictsOrGaps: ClarificationQuestion[];
}

export interface SystemDependencyNode {
  system: GameSubsystemType;
  cppClassName: string;
  headerPath: string;
  sourcePath: string;
  dependsOn: GameSubsystemType[];
  ueImplementationMethod: 'cpp_core' | 'cpp_plus_blueprint' | 'python_editor_setup';
  acceptanceTestName: string;
}

export interface GameExecutionPlan {
  projectSlug: string;
  generatedByModel: string;
  createdAt: string;
  subsystems: SystemDependencyNode[];
  phases: {
    id: string;
    title: string;
    tasks: {
      id: string;
      description: string;
      targetFiles: string[];
      verifiableCheck: string;
    }[];
  }[];
}

export interface GeneratedProjectFile {
  relativePath: string;
  content: string;
  category: 'uproject' | 'config' | 'cpp_header' | 'cpp_source' | 'build_cs' | 'blender_py' | 'ue_python' | 'spec' | 'test';
  system?: GameSubsystemType | 'Core';
}

export interface QAErrorItem {
  id: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  category: 'uproject' | 'build_config' | 'cpp_syntax' | 'missing_include' | 'dependency' | 'runtime_test' | 'asset';
  filePath: string;
  line?: number;
  message: string;
  suggestedFix: string;
}

export interface RepairAttemptRecord {
  attemptNumber: number;
  timestamp: string;
  targetErrorId: string;
  filePath: string;
  backupPath: string;
  modelUsed: string;
  summary: string;
  resolved: boolean;
  introducedNewErrors: boolean;
}

export interface QAReport {
  projectSlug: string;
  runAt: string;
  overallPassed: boolean;
  compileCheckExecuted: boolean;
  unrealEngineDetected: boolean;
  implementedFeatures: string[];
  testedFeatures: string[];
  passedChecks: { id: string; label: string; detail: string }[];
  failedChecks: QAErrorItem[];
  repairedErrors: RepairAttemptRecord[];
  remainingLimitations: string[];
}

export interface GameProjectRecord {
  id: string;
  name: string;
  slug: string;
  rootPath: string;
  createdAt: string;
  updatedAt: string;
  status: 'planned' | 'generated' | 'qa_passed' | 'qa_issues' | 'exported';
  specification: GameSpecification;
  plan: GameExecutionPlan;
  qaReport: QAReport | null;
  fileCount: number;
  backupCount: number;
  exportLocation: string | null;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  module: string;
  message: string;
  projectSlug?: string;
}

export interface InstallStateRecord {
  schemaVersion: '1.0';
  lastCheckedAt: string;
  allCriticalReady: boolean;
  requiresLicenseApproval: boolean;
  signingStatus?: 'SIGNED' | 'UNSIGNED';
  readinessReport?: StructuredReadinessReport;
  licenseNotice?: {
    ar: string;
    en: string;
    fr?: string;
  };
  stages: InstallerStageResult[];
  summary: string;
}

export type PipelineStepStatus = 'pending' | 'running' | 'completed' | 'warning' | 'failed' | 'skipped';

export interface PipelineStepRecord {
  id: number;
  key: string;
  title: {
    ar: string;
    en: string;
  };
  status: PipelineStepStatus;
  detail: string;
  timestamp: string;
}

export interface RequirementParityItem {
  requirement: string;
  mappedTo: string[];
  covered: boolean;
}

export type AcceptanceTestStatus = 'PASS' | 'FAIL' | 'BLOCKED' | 'NOT_RUN';

export interface AcceptanceTestItem {
  id: string;
  title: string;
  status: AcceptanceTestStatus;
  detail: string;
  evidence?: string;
}

export interface AcceptanceTestReport {
  suiteName: 'GAMEFORGE_AI_END_TO_END_ACCEPTANCE_TEST';
  projectName: string;
  projectSlug: string;
  executedAt: string;
  environment: {
    osPlatform: string;
    unrealEngineDetected: boolean;
    unrealVersion: string | null;
    blenderDetected: boolean;
    ollamaRunning: boolean;
  };
  summary: {
    total: number;
    passed: number;
    failed: number;
    blocked: number;
    notRun: number;
  };
  tests: AcceptanceTestItem[];
}

export type ExecutionPhaseKey =
  | 'ANALYZE'
  | 'PLAN'
  | 'PROJECT'
  | 'ASSETS'
  | 'IMPORT'
  | 'GAMEPLAY'
  | 'BUILD'
  | 'REPAIR'
  | 'TEST'
  | 'PACKAGE';

export interface ExecutionPhaseRecord {
  index: number;
  key: ExecutionPhaseKey;
  title: {
    ar: string;
    en: string;
    fr: string;
  };
  status: PipelineStepStatus;
  detail: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface AssetVerificationRecord {
  fileName: string;
  relativePath: string;
  sizeBytes: number;
  nonEmpty: boolean;
  importedIntoUe5: boolean;
}

export interface AutonomousBuildTrace {
  projectSlug: string;
  startedAt: string;
  completedAt: string;
  steps: PipelineStepRecord[];
  phases?: ExecutionPhaseRecord[];
  requirementParity: RequirementParityItem[];
  readyForWin64Play: boolean;
  qualityTier?: 'Prototype' | 'Playable prototype' | 'Production-oriented build' | 'High-fidelity build';
  aiGenerationStatus?: 'SUCCESS' | 'PARTIAL' | 'AI_GENERATION_BLOCKED';
  aiCalls?: AICallRecord[];
  generatedFilePaths?: string[];
  checksums?: Array<{ file: string; sha256: string; bytes: number }>;
  createdAssets?: AssetVerificationRecord[];
  executionLogs?: string[];
  acceptanceReport?: AcceptanceTestReport;
  assetSourceMode?: 'vault_and_cc0' | 'mixed' | 'procedural_fallback';
  weatherPreset?: string;
  polyHavenAttributed?: boolean;
  cancelled?: boolean;
  finalSummary: {
    ar: string;
    en: string;
  };
}

export interface ProjectGenerationProgressEvent {
  runId: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled' | 'needs_clarification';
  currentPhase: ExecutionPhaseKey | null;
  percent: number;
  detail: string;
  steps: PipelineStepRecord[];
  phases: ExecutionPhaseRecord[];
  logs: string[];
  aiCalls: AICallRecord[];
  error?: string;
  timestamp: string;
}

export type BackgroundJobType = 'install' | 'create' | 'modify' | 'download_assets';

export type BackgroundJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted';

export interface BackgroundJobRecord {
  jobId: string;
  type: BackgroundJobType;
  title: string;
  projectSlug?: string;
  phase: string;
  prompt?: string;
  promptHistory?: string[];
  economyMode?: boolean;
  status: BackgroundJobStatus;
  percent: number;
  detail: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export interface JobStateStore {
  schemaVersion: '1.0';
  updatedAt: string;
  jobs: BackgroundJobRecord[];
}

export interface PolyHavenDownloadProgress {
  bytesDownloaded: number;
  totalBytes: number | null;
  assetName: string;
  percent: number;
  status: 'downloading' | 'completed' | 'failed' | 'cached';
}


