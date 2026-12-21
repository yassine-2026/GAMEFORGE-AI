import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import { evaluateReadyForWin64Play } from './acceptanceTest';
import {
  AIModelManager,
  matchOllamaModel,
  MemoryAwareScheduler,
  probeOptInLocal3DGenerator,
  resolveOptInCloudProvider,
  selectOptimalModelsForHardware,
  VERIFIED_OPEN_SOURCE_MODELS,
} from './aiModelManager';
import { ApplicationCore } from './appCore';
import {
  POLY_HAVEN_ATTRIBUTION,
  POLY_HAVEN_USER_AGENT,
  PolyHavenClient,
  selectSceneDirectionForSpec,
  validatePolyHavenUrl,
} from './assetLibrary';
import { AssetPipeline, validateBlenderPythonScript } from './assetPipeline';
import {
  cacheStarterPolyHavenPack,
  ensureAssetVaultStructure,
  resolveVaultSafePath,
  scanAssetVault,
} from './assetVaultFs';
import { AutoQAEngine } from './autoQAEngine';
import { BuildManager } from './buildManager';
import {
  CodeGenerationEngine,
  inferRequiredUeModulesFromFiles,
  syncBuildCsDependencies,
} from './codeGenerator';
import {
  ErrorRepairEngine,
  MAX_REPAIR_ATTEMPTS,
  parseUbtCompilerErrors,
} from './errorRepairEngine';
import { ExportManager, findPackagedWin64Exe, validateSafeWindowsArg } from './exportManager';
import {
  createInitialInstallerStages,
  INSTALLER_STAGES,
  loadInstallState,
  saveInstallState,
} from './installerManager';
import {
  detectIncompleteJobs,
  loadJobState,
  markInterruptedJobsOnBoot,
  saveJobState,
  upsertJobRecord,
} from './jobStateFs';
import { GamePlanningEngine } from './planningEngine';
import { ProjectManager, resolveInsideBase } from './projectManager';
import { PromptUnderstandingEngine } from './promptEngine';
import { evaluateSystemReadiness } from './readiness';
import { isTrustedOrigin } from './security';
import type { HardwareProfile } from './types';
import { INSTALLER_UI_COPY, STUDIO_UI_COPY } from './uiCopy';
import { resolveUeVersionSettings, UnrealProjectGenerator } from './unrealGenerator';

const ARABIC_OPEN_WORLD_PROMPT =
  'أنشئ لعبة عالم مفتوح ثلاثية الأبعاد، تحتوي على مدينة ضخمة وسيارات وشخصيات يمكن التحكم فيها، ومهمات متنوعة، ونظام شرطة، وذكاء اصطناعي للشخصيات، ورسوميات واقعية، ونظام ليل ونهار.';

const FRENCH_OPEN_WORLD_PROMPT =
  'Crée un jeu en monde ouvert avec une ville réaliste, des voitures, un système de police, des missions, une IA pour les personnages, un cycle jour et nuit et une sauvegarde.';

test('Installer defines all 20 required setup stages and persists state on disk', () => {
  assert.equal(INSTALLER_STAGES.length, 20);
  assert.equal(INSTALLER_STAGES[0].key, 'os_check');
  assert.equal(INSTALLER_STAGES[19].key, 'readiness_check');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-install-'));
  try {
    const stateFile = path.join(tempDir, 'install_state.json');
    saveInstallState(stateFile, {
      schemaVersion: '1.0',
      lastCheckedAt: new Date().toISOString(),
      allCriticalReady: false,
      requiresLicenseApproval: true,
      stages: createInitialInstallerStages(),
      summary: 'Test state',
    });
    const loaded = loadInstallState(stateFile);
    assert.ok(loaded);
    assert.equal(loaded.stages.length, 20);
    assert.equal(loaded.requiresLicenseApproval, true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('Open-source model registry contains only verified open-source Qwen models (no cloud APIs)', () => {
  assert.ok(VERIFIED_OPEN_SOURCE_MODELS.length >= 6);
  for (const model of VERIFIED_OPEN_SOURCE_MODELS) {
    assert.ok(model.ollamaTag.startsWith('qwen2.5'));
    assert.ok(model.license.length > 0);
  }
});

test('Hardware-based model selector switches to Economy Mode 3B Q4_K_M on low-spec PCs', () => {
  const lowSpec: HardwareProfile = {
    osPlatform: 'win32',
    osRelease: '10.0.22631',
    osArch: 'x64',
    isWindows: true,
    cpuModel: 'Core i5',
    cpuCores: 6,
    totalRamGb: 8,
    freeRamGb: 4.5,
    gpuName: 'Intel UHD',
    gpuVendor: 'Intel',
    vramGb: 2,
    cudaSupported: false,
    diskFreeGb: 120,
    diskTotalGb: 512,
    recommendedTier: 'economy',
    economyModeRecommended: true,
    detectedAt: new Date().toISOString(),
  };

  const selected = selectOptimalModelsForHardware(lowSpec, false);
  assert.equal(selected.tier, 'economy');
  assert.equal(selected.planner.parameterSize, '3B');
  assert.equal(selected.coder.parameterSize, '3B');
  assert.equal(selected.enforceSequentialSwap, true);
});

test('PromptUnderstandingEngine supports Arabic & French and checks requirement parity', async () => {
  const engine = new PromptUnderstandingEngine();

  const ar = await engine.analyzePrompt(ARABIC_OPEN_WORLD_PROMPT, {
    clarifications: { combatMode: 'non_combat' },
  });
  assert.equal(ar.specification.detectedLanguage, 'ar');
  assert.equal(ar.specification.visualStyle, 'realistic');
  assert.ok(ar.specification.requiredSubsystems.includes('Vehicle'));
  assert.ok(ar.specification.requiredSubsystems.includes('PoliceSystem'));
  assert.ok(ar.specification.requiredSubsystems.includes('DayNightCycle'));
  assert.equal(ar.specification.requiredSubsystems.includes('Combat'), false);
  const parity = engine.evaluateRequirementParity(ar.specification);
  assert.ok(parity.length >= 4);
  assert.ok(parity.every((item) => item.covered));

  const fr = await engine.analyzePrompt(FRENCH_OPEN_WORLD_PROMPT, {
    clarifications: { combatMode: 'non_combat' },
  });
  assert.equal(fr.specification.detectedLanguage, 'fr');
  assert.ok(fr.specification.requiredSubsystems.includes('Vehicle'));
  assert.ok(fr.specification.requiredSubsystems.includes('PoliceSystem'));
  assert.ok(fr.specification.requiredSubsystems.includes('Mission'));
  assert.ok(fr.specification.requiredSubsystems.includes('DayNightCycle'));
  assert.ok(fr.specification.requiredSubsystems.includes('SaveSystem'));
});

test('PromptUnderstandingEngine asks at most ONE specific clarification question', async () => {
  const engine = new PromptUnderstandingEngine();
  const { specification } = await engine.analyzePrompt(
    'Create a first-person and top-down tactical police game with vehicles and missions.',
  );
  assert.equal(specification.conflictsOrGaps.length, 1);
  assert.equal(specification.conflictsOrGaps[0].field, 'perspective');
});

test('Full 17-step autonomous pipeline writes UE5 project and pipeline_state.json', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-pipe-'));
  try {
    const core = new ApplicationCore(tempRoot);
    const res = await core.createAndVerifyGameProject({
      prompt: ARABIC_OPEN_WORLD_PROMPT,
      clarifications: { combatMode: 'non_combat' },
    });
    assert.equal(res.needsClarification, false);
    assert.ok(res.project);
    assert.ok(res.trace);
    assert.equal(res.trace.steps.length, 17);
    assert.ok(res.trace.requirementParity.length >= 4);
    assert.ok(fs.existsSync(path.join(res.project.rootPath, 'pipeline_state.json')));
    assert.ok(fs.existsSync(path.join(res.project.rootPath, `${res.project.name}.uproject`)));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('AutoQA catches injected Build.cs defects and ErrorRepairEngine repairs safely with backup', async () => {
  const promptEngine = new PromptUnderstandingEngine();
  const { specification } = await promptEngine.analyzePrompt(ARABIC_OPEN_WORLD_PROMPT, {
    clarifications: { combatMode: 'non_combat' },
  });

  const baseFiles = new UnrealProjectGenerator().generateBaseProject(specification);
  const { files: codeFiles } = await new CodeGenerationEngine().generateSubsystemFiles(specification);
  const { files: assetFiles, limitations } = new AssetPipeline().generateAssetScripts(specification);
  const allFiles = [...baseFiles, ...codeFiles, ...assetFiles];

  const qa = new AutoQAEngine();
  const initialReport = qa.runVerification(specification, allFiles, {
    unrealEngineDetected: false,
    compileCheckExecuted: false,
    assetLimitations: limitations,
  });
  assert.equal(initialReport.overallPassed, true);

  const brokenFiles = allFiles.map((f) =>
    f.relativePath.endsWith('.Build.cs')
      ? { ...f, content: f.content.replace('"ChaosVehicles",', '') }
      : f,
  );
  const brokenReport = qa.runVerification(specification, brokenFiles);
  assert.equal(brokenReport.overallPassed, false);

  const repairEngine = new ErrorRepairEngine();
  const repaired = repairEngine.repairProject(specification, brokenFiles, brokenReport);
  assert.ok(repaired.attempts.length >= 1 && repaired.attempts.length <= MAX_REPAIR_ATTEMPTS);
  assert.ok(repaired.backups.length >= 1);
  assert.equal(repaired.report.overallPassed, true);
});

test('ProjectManager blocks path traversal', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gameforge-test-'));
  try {
    const pm = new ProjectManager(tempRoot);
    assert.throws(() => resolveInsideBase(tempRoot, '../../etc/passwd'));
    const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
      'Build a simple 3D exploration game with day and night cycle.',
    );
    const plan = new GamePlanningEngine().createExecutionPlan(spec);
    const files = new UnrealProjectGenerator().generateBaseProject(spec);
    const qaReport = new AutoQAEngine().runVerification(spec, files);
    const record = pm.saveGeneratedProject(spec, plan, files, qaReport, 'Test log');
    assert.ok(fs.existsSync(path.join(record.rootPath, `${spec.projectName}.uproject`)));
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Multi-genre prompts generate GDD.md, TDD.md, and procedural nature scripts', async () => {
  const engine = new PromptUnderstandingEngine();
  const { specification } = await engine.analyzePrompt(
    'Create a 3D survival horror game with mountains, forest trees, rocks, water lake, weather fog, and inventory.',
  );
  assert.equal(specification.genre, '3D Survival Horror');
  assert.ok(specification.requiredSubsystems.includes('Inventory'));
  assert.ok(specification.requiredSubsystems.includes('DayNightCycle'));

  const baseFiles = new UnrealProjectGenerator().generateBaseProject(specification);
  assert.ok(baseFiles.some((f) => f.relativePath === 'docs/GDD.md'));
  assert.ok(baseFiles.some((f) => f.relativePath === 'docs/TDD.md'));

  const { files: assetFiles } = new AssetPipeline().generateAssetScripts(specification);
  assert.ok(assetFiles.some((f) => f.relativePath === 'Assets/BlenderScripts/generate_nature_assets.py'));

  const racing = await engine.analyzePrompt('أنشئ لعبة سباق سيارات ثلاثية الأبعاد سريعة.');
  assert.equal(racing.specification.genre, '3D Racing');
  assert.ok(racing.specification.requiredSubsystems.includes('Vehicle'));
});

test('Hardware profiles map to LIMITED, STANDARD, and ADVANCED labels', () => {
  const base: HardwareProfile = {
    osPlatform: 'win32',
    osRelease: '10.0.22631',
    osArch: 'x64',
    isWindows: true,
    cpuModel: 'Test CPU',
    cpuCores: 8,
    totalRamGb: 8,
    freeRamGb: 4,
    gpuName: 'Test GPU',
    gpuVendor: 'NVIDIA',
    vramGb: 2,
    cudaSupported: true,
    diskFreeGb: 100,
    diskTotalGb: 512,
    recommendedTier: 'economy',
    economyModeRecommended: true,
    detectedAt: new Date().toISOString(),
  };
  assert.equal(selectOptimalModelsForHardware(base).profileLabel, 'LIMITED');
  assert.equal(
    selectOptimalModelsForHardware({ ...base, totalRamGb: 16, vramGb: 8, recommendedTier: 'standard' }).profileLabel,
    'STANDARD',
  );
  const adv = selectOptimalModelsForHardware({ ...base, totalRamGb: 32, vramGb: 12, recommendedTier: 'workstation' });
  assert.equal(adv.profileLabel, 'ADVANCED');
  assert.equal(adv.reviewer.role, 'coder');
});

test('Committed GameForgeTest3D UE5 project, Tauri v2 prerequisites, and CI workflows exist and are valid', () => {
  const repoRoot = path.resolve(process.cwd());
  const ueRoot = path.join(repoRoot, 'ue5-test-project', 'GameForgeTest3D');
  const uproj = JSON.parse(fs.readFileSync(path.join(ueRoot, 'GameForgeTest3D.uproject'), 'utf8')) as {
    FileVersion: number;
    Modules: Array<{ Name: string }>;
  };
  assert.equal(uproj.FileVersion, 3);
  assert.ok(uproj.Modules.some((m) => m.Name === 'GameForgeTest3D'));

  // Check balanced braces and .generated.h in GameForgeTest3D headers
  const headers = [
    'Source/GameForgeTest3D/Public/Test3DGameMode.h',
    'Source/GameForgeTest3D/Public/Test3DCharacter.h',
    'Source/GameForgeTest3D/Public/Test3DFunctionalTest.h',
  ];
  for (const rel of headers) {
    const content = fs.readFileSync(path.join(ueRoot, rel), 'utf8');
    const base = path.basename(rel, '.h');
    assert.ok(content.includes(`#include "${base}.generated.h"`), `${rel} missing .generated.h`);
    assert.ok(content.includes('GENERATED_BODY()'), `${rel} missing GENERATED_BODY()`);
  }

  // Check Tauri v2 build prerequisites
  const cargoToml = fs.readFileSync(path.join(repoRoot, 'windows-studio/src-tauri/Cargo.toml'), 'utf8');
  assert.ok(cargoToml.includes('name = "gameforge_ai_lib"'));
  assert.ok(fs.existsSync(path.join(repoRoot, 'windows-studio/src-tauri/build.rs')));
  assert.ok(fs.existsSync(path.join(repoRoot, 'windows-studio/src-tauri/capabilities/default.json')));
  assert.ok(fs.existsSync(path.join(repoRoot, 'windows-studio/src-tauri/icons/icon.ico')));

  // Check GitHub Actions workflows
  assert.ok(fs.existsSync(path.join(repoRoot, '.github/workflows/windows-build.yml')));
  assert.ok(fs.existsSync(path.join(repoRoot, '.github/workflows/release.yml')));
  assert.ok(fs.existsSync(path.join(repoRoot, '.github/workflows/ue5-self-hosted-test.yml')));
});

test('Dynamic UE5 version resolver maps 5.3, 5.4, and 5.5+ accurately', () => {
  const v53 = resolveUeVersionSettings('5.3.2');
  assert.equal(v53.engineAssociation, '5.3');
  assert.equal(v53.buildSettingsVersion, 'BuildSettingsVersion.V4');
  assert.equal(v53.includeOrderVersion, 'EngineIncludeOrderVersion.Unreal5_3');

  const v54 = resolveUeVersionSettings('5.4');
  assert.equal(v54.engineAssociation, '5.4');
  assert.equal(v54.buildSettingsVersion, 'BuildSettingsVersion.V5');
  assert.equal(v54.includeOrderVersion, 'EngineIncludeOrderVersion.Unreal5_4');

  const v55 = resolveUeVersionSettings('UE_5.5.1');
  assert.equal(v55.engineAssociation, '5.5');
  assert.equal(v55.buildSettingsVersion, 'BuildSettingsVersion.V5');
  assert.equal(v55.includeOrderVersion, 'EngineIncludeOrderVersion.Unreal5_5');
});

test('10-phase pipeline writes honest 16-test acceptance_report.json (no fake PASS)', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-accept-'));
  try {
    const core = new ApplicationCore(tempRoot);
    const res = await core.createAndVerifyGameProject({
      prompt: ARABIC_OPEN_WORLD_PROMPT,
      clarifications: { combatMode: 'non_combat' },
    });
    assert.ok(res.project && res.trace);
    assert.equal(res.trace.phases?.length, 10);
    assert.equal(res.trace.acceptanceReport?.suiteName, 'GAMEFORGE_AI_END_TO_END_ACCEPTANCE_TEST');
    assert.equal(res.trace.acceptanceReport?.tests.length, 16);

    const reportPath = path.join(res.project.rootPath, 'acceptance_report.json');
    assert.ok(fs.existsSync(reportPath));
    const report = res.trace.acceptanceReport!;
    assert.equal(
      report.summary.passed + report.summary.failed + report.summary.blocked + report.summary.notRun,
      16,
    );

    // On this Linux container without UE5/Blender, native steps must be BLOCKED or NOT_RUN (never fake PASS)
    const test6 = report.tests.find((t) => t.id === 'TEST_6');
    const test11 = report.tests.find((t) => t.id === 'TEST_11');
    const test15 = report.tests.find((t) => t.id === 'TEST_15');
    if (!report.environment.blenderDetected) {
      assert.equal(test6?.status, 'BLOCKED');
    }
    if (!report.environment.unrealEngineDetected) {
      assert.equal(test11?.status, 'BLOCKED');
    }
    assert.equal(test15?.status, 'NOT_RUN');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Multiplayer requests are honestly flagged covered: false in requirement parity', async () => {
  const engine = new PromptUnderstandingEngine();
  const { specification } = await engine.analyzePrompt(
    'Build a 3D open world multiplayer game with city roads, traffic, vehicles, and missions.',
  );
  const parity = engine.evaluateRequirementParity(specification);
  const mp = parity.find((p) => p.requirement.toLowerCase().includes('multiplayer'));
  assert.ok(mp, 'Expected multiplayer requirement entry in parity list');
  assert.equal(mp.covered, false);
});

test('Windows RunUAT argument validator blocks shell metacharacters and finds non-empty packaged EXE', () => {
  assert.equal(
    validateSafeWindowsArg('C:\\Program Files\\Epic Games\\UE_5.4\\Engine\\Build\\BatchFiles\\RunUAT.bat'),
    'C:\\Program Files\\Epic Games\\UE_5.4\\Engine\\Build\\BatchFiles\\RunUAT.bat',
  );
  assert.throws(() => validateSafeWindowsArg('Demo & calc.exe'));
  assert.throws(() => validateSafeWindowsArg('Demo|whoami'));
  assert.throws(() => validateSafeWindowsArg('%COMSPEC%'));
  assert.throws(() => validateSafeWindowsArg('Demo"quote'));

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-win64-exe-'));
  try {
    const winDir = path.join(tmp, 'Windows');
    fs.mkdirSync(winDir, { recursive: true });
    const exe = path.join(winDir, 'MetroForge.exe');
    fs.writeFileSync(exe, '');
    assert.equal(findPackagedWin64Exe(tmp, 'MetroForge'), null);
    fs.writeFileSync(exe, Buffer.from('MZtest-pe-header'));
    assert.equal(findPackagedWin64Exe(tmp, 'MetroForge'), exe);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('evaluateReadyForWin64Play stays false if any critical build, import, or test step is incomplete', () => {
  const baseReport = {
    suiteName: 'GAMEFORGE_AI_END_TO_END_ACCEPTANCE_TEST' as const,
    projectName: 'Demo',
    projectSlug: 'demo',
    executedAt: new Date().toISOString(),
    environment: {
      osPlatform: 'win32',
      unrealEngineDetected: true,
      unrealVersion: '5.4',
      blenderDetected: true,
      ollamaRunning: true,
    },
    summary: { total: 16, passed: 16, failed: 0, blocked: 0, notRun: 0 },
    tests: [],
  };
  const importedAsset = {
    fileName: 'SM_CityTowerBase.fbx',
    relativePath: 'Assets/Exports/SM_CityTowerBase.fbx',
    sizeBytes: 4096,
    nonEmpty: true,
    importedIntoUe5: true,
  };
  const unimportedAsset = { ...importedAsset, importedIntoUe5: false };

  assert.equal(
    evaluateReadyForWin64Play({
      compileSucceeded: true,
      qaPassed: true,
      ueImportSucceeded: true,
      ueLevelSucceeded: true,
      ueTestsSucceeded: true,
      exportedAssets: [importedAsset],
      acceptanceReport: baseReport,
    }),
    true,
  );
  // Missing UE5 automation tests -> false
  assert.equal(
    evaluateReadyForWin64Play({
      compileSucceeded: true,
      qaPassed: true,
      ueImportSucceeded: true,
      ueLevelSucceeded: true,
      ueTestsSucceeded: false,
      exportedAssets: [importedAsset],
      acceptanceReport: baseReport,
    }),
    false,
  );
  // Non-empty exported FBX not imported -> false
  assert.equal(
    evaluateReadyForWin64Play({
      compileSucceeded: true,
      qaPassed: true,
      ueImportSucceeded: false,
      ueLevelSucceeded: true,
      ueTestsSucceeded: true,
      exportedAssets: [unimportedAsset],
      acceptanceReport: baseReport,
    }),
    false,
  );
  // Any failed acceptance check -> false
  assert.equal(
    evaluateReadyForWin64Play({
      compileSucceeded: true,
      qaPassed: true,
      ueImportSucceeded: true,
      ueLevelSucceeded: true,
      ueTestsSucceeded: true,
      exportedAssets: [importedAsset],
      acceptanceReport: {
        ...baseReport,
        summary: { ...baseReport.summary, passed: 15, failed: 1 },
      },
    }),
    false,
  );
});

test('Ollama strict model matcher never conflates qwen2.5 and qwen2.5-coder and detects corruption', () => {
  // Exact & documented alias matches
  const m7 = matchOllamaModel(['qwen2.5:7b-instruct-q4_K_M', 'qwen2.5-coder:7b'], 'qwen2.5:7b-instruct-q4_K_M');
  assert.equal(m7.installed, true);
  assert.equal(m7.matchKind, 'exact');

  const c7 = matchOllamaModel(['qwen2.5:7b-instruct-q4_K_M', 'qwen2.5-coder:7b'], 'qwen2.5-coder:7b-instruct-q4_K_M');
  assert.equal(c7.installed, true);
  assert.equal(c7.matchKind, 'documented_alias');
  assert.equal(c7.matchedTag, 'qwen2.5-coder:7b');

  // Critical regression: qwen2.5:7b installed must NOT satisfy qwen2.5-coder:7b or vice versa
  const wrongFamily1 = matchOllamaModel(['qwen2.5:7b-instruct-q4_K_M'], 'qwen2.5-coder:7b-instruct-q4_K_M');
  assert.equal(wrongFamily1.installed, false);
  const wrongFamily2 = matchOllamaModel(['qwen2.5-coder:7b-instruct-q4_K_M'], 'qwen2.5:7b-instruct-q4_K_M');
  assert.equal(wrongFamily2.installed, false);

  // 3B models & missing & incorrect tags
  assert.equal(matchOllamaModel(['qwen2.5:3b', 'qwen2.5-coder:3b'], 'qwen2.5:3b-instruct-q4_K_M').installed, true);
  assert.equal(matchOllamaModel(['qwen2.5:3b', 'qwen2.5-coder:3b'], 'qwen2.5-coder:3b-instruct-q4_K_M').installed, true);
  assert.equal(matchOllamaModel([], 'qwen2.5:7b').installed, false);
  assert.equal(matchOllamaModel(['qwen2.5:14b'], 'qwen2.5:7b').installed, false);
  assert.equal(matchOllamaModel(['qwen2.5:7b', 'qwen2.5:14b', 'qwen2.5-coder:7b'], 'qwen2.5-coder:7b').matchedTag, 'qwen2.5-coder:7b');

  // Corrupted 0-byte or missing digest detection
  const zeroByte = matchOllamaModel(
    ['qwen2.5:7b-instruct-q4_K_M'],
    'qwen2.5:7b-instruct-q4_K_M',
    [{ name: 'qwen2.5:7b-instruct-q4_K_M', size: 0, digest: 'sha256:abc12345' }],
  );
  assert.equal(zeroByte.installed, false);
  assert.equal(zeroByte.corrupted, true);
});

test('MemoryAwareScheduler prevents concurrent Blender/UBT and AIModelManager confirms unload via /api/ps', async () => {
  const scheduler = new MemoryAwareScheduler({ totalRamGb: 12, vramGb: 6 });
  assert.equal(scheduler.limits.allowSimultaneousModels, false);
  assert.equal(scheduler.canScheduleHeavyTask('ubt', 1.2).allowed, false);
  assert.equal(scheduler.canScheduleHeavyTask('ubt', 3.2).allowed, true);

  scheduler.beginHeavyTask('blender');
  const blockedUbt = scheduler.canScheduleHeavyTask('ubt', 6.0);
  assert.equal(blockedUbt.allowed, false);
  scheduler.endHeavyTask('blender');
  assert.equal(scheduler.canScheduleHeavyTask('ubt', 6.0).allowed, true);

  // Local HTTP mock implementing Ollama /api/version, /api/tags, /api/ps, /api/generate
  let residentModels = ['qwen2.5:7b-instruct-q4_K_M'];
  const server = http.createServer((req, res) => {
    if (req.url === '/api/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: '0.6.5-mock' }));
      return;
    }
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [{ name: 'qwen2.5:7b-instruct-q4_K_M', size: 4_700_000_000, digest: 'sha256:deadbeef' }],
        }),
      );
      return;
    }
    if (req.url === '/api/ps') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: residentModels.map((name) => ({ name })) }));
      return;
    }
    if (req.url === '/api/generate' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        const parsed = JSON.parse(body) as { model?: string; keep_alive?: number };
        if (parsed.keep_alive === 0 && parsed.model) {
          residentModels = residentModels.filter((m) => m !== parsed.model);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ done: true }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address() as { port: number };
    const mgr = new AIModelManager(`http://127.0.0.1:${addr.port}`);
    const prep = await scheduler.prepareForUnrealBuild(mgr, 4.5);
    assert.equal(prep.ok, true);
    assert.deepEqual(prep.unloadedModels, ['qwen2.5:7b-instruct-q4_K_M']);
    assert.deepEqual(prep.remainingModels, []);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('evaluateSystemReadiness classifies PASS vs FAIL vs BLOCKED strictly and never fakes readiness', () => {
  const hw: HardwareProfile = {
    osPlatform: 'win32',
    osRelease: '10.0.22631',
    osArch: 'x64',
    isWindows: true,
    cpuModel: 'Ryzen 5',
    cpuCores: 12,
    totalRamGb: 12,
    freeRamGb: 6.5,
    gpuName: 'NVIDIA RTX 3060',
    gpuVendor: 'NVIDIA',
    vramGb: 6,
    cudaSupported: true,
    diskFreeGb: 120,
    diskTotalGb: 500,
    recommendedTier: 'standard',
    economyModeRecommended: false,
    detectedAt: new Date().toISOString(),
  };
  const pair = selectOptimalModelsForHardware(hw, false);

  const fullPass = evaluateSystemReadiness({
    hardware: hw,
    ollama: {
      installed: true,
      running: true,
      endpoint: 'http://127.0.0.1:11434',
      version: '0.6.5',
      installedModels: ['qwen2.5:7b-instruct-q4_K_M', 'qwen2.5-coder:7b-instruct-q4_K_M'],
      activeLoadedModel: null,
      error: null,
    },
    toolchain: {
      unrealEngineFound: true,
      unrealEnginePath: 'C:\\Program Files\\Epic Games\\UE_5.4',
      unrealVersion: '5.4.4',
      ueVersionCompatible: true,
      unrealBuildToolPath: 'C:\\Program Files\\Epic Games\\UE_5.4\\Engine\\Binaries\\DotNET\\UnrealBuildTool\\UnrealBuildTool.exe',
      unrealEditorCmdPath: 'C:\\Program Files\\Epic Games\\UE_5.4\\Engine\\Binaries\\Win64\\UnrealEditor-Cmd.exe',
      runUatPath: 'C:\\Program Files\\Epic Games\\UE_5.4\\Engine\\Build\\BatchFiles\\RunUAT.bat',
      hasPythonPlugin: true,
      blenderFound: true,
      blenderPath: 'C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe',
      blenderVersion: 'Blender 4.2.1',
      cppCompilerFound: true,
      cppCompilerDetail: 'MSVC Build Tools 2022',
      windowsSdkFound: true,
      windowsSdkVersion: '10.0.22621.0',
      ollamaBinaryFound: true,
      ollamaBinaryVersion: 'ollama version 0.6.5',
    },
    modelPair: pair,
    workspaceWritable: true,
    signingStatus: 'UNSIGNED',
    webview2Verified: true,
  });

  assert.equal(fullPass.overallStatus, 'PASS');
  assert.equal(fullPass.allMandatoryReady, true);
  assert.equal(fullPass.signingStatus, 'UNSIGNED');
  assert.equal(fullPass.checks.find((c) => c.id === 'code_signing')?.status, 'BLOCKED');

  const missingCritical = evaluateSystemReadiness({
    hardware: hw,
    ollama: {
      installed: true,
      running: true,
      endpoint: 'http://127.0.0.1:11434',
      version: '0.6.5',
      installedModels: ['qwen2.5:7b-instruct-q4_K_M'],
      activeLoadedModel: null,
      error: null,
    },
    toolchain: {
      unrealEngineFound: true,
      unrealEnginePath: 'C:\\Program Files\\Epic Games\\UE_5.4',
      unrealVersion: '5.4.4',
      ueVersionCompatible: true,
      unrealBuildToolPath: 'UBT.exe',
      unrealEditorCmdPath: 'Editor-Cmd.exe',
      runUatPath: null,
      hasPythonPlugin: false,
      blenderFound: false,
      blenderPath: null,
      blenderVersion: null,
      cppCompilerFound: true,
      cppCompilerDetail: 'MSVC 2022',
      windowsSdkFound: false,
      windowsSdkVersion: null,
      ollamaBinaryFound: true,
      ollamaBinaryVersion: 'ollama 0.6.5',
    },
    modelPair: pair,
    workspaceWritable: true,
    signingStatus: 'UNSIGNED',
    webview2Verified: null,
  });
  assert.equal(missingCritical.allMandatoryReady, false);
  assert.equal(missingCritical.overallStatus, 'FAIL');
  assert.equal(missingCritical.checks.find((c) => c.id === 'coder_model')?.status, 'NOT_INSTALLED');
  assert.equal(missingCritical.checks.find((c) => c.id === 'ue5_python_plugin')?.status, 'FAIL');
  assert.equal(missingCritical.checks.find((c) => c.id === 'windows_sdk')?.status, 'NOT_INSTALLED');
});

test('Qwen2.5-Coder HTTP mock drives C++ extension, Blender bpy asset script, AI repair, and records AICallRecords', async () => {
  const calls: string[] = [];
  const server = http.createServer((req, res) => {
    if (req.url === '/api/version') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: '0.6.5-mock' }));
      return;
    }
    if (req.url === '/api/tags') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          models: [
            { name: 'qwen2.5:7b-instruct-q4_K_M', size: 4_700_000_000, digest: 'sha256:plan111' },
            { name: 'qwen2.5-coder:7b-instruct-q4_K_M', size: 4_800_000_000, digest: 'sha256:code222' },
          ],
        }),
      );
      return;
    }
    if (req.url === '/api/ps') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ models: [] }));
      return;
    }
    if ((req.url === '/api/chat' || req.url === '/api/generate') && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => {
        const parsed = JSON.parse(body) as {
          model?: string;
          prompt?: string;
          system?: string;
          messages?: Array<{ role: string; content: string }>;
        };
        const sysMsg = parsed.system ?? parsed.messages?.find((m) => m.role === 'system')?.content ?? '';
        const usrMsg = parsed.prompt ?? parsed.messages?.find((m) => m.role === 'user')?.content ?? '';
        calls.push(parsed.model ?? 'unknown');

        let contentStr = '{}';
        if (sysMsg.includes('compiler repair')) {
          const codeBody = usrMsg.split('Current code:\n')[1] ?? '';
          const fixed = codeBody.includes('#include "CoreMinimal.h"') && !codeBody.includes('ForgePromptGameplayExtension.generated.h')
            ? codeBody.replace('#include "Components/ActorComponent.h"\n', '#include "Components/ActorComponent.h"\n#include "ForgePromptGameplayExtension.generated.h"\n')
            : codeBody;
          contentStr = JSON.stringify({ patchedContent: fixed });
        } else if (sysMsg.includes('Blender 4.x')) {
          contentStr = `import bpy, os, sys\nbpy.ops.mesh.primitive_cube_add(size=2.0)\nobj = bpy.context.active_object\nobj.name = "SM_PromptProp"\nbpy.ops.export_scene.fbx(filepath=os.path.join("./Exports", "SM_PromptProp.fbx"), use_selection=True)\n`;
        } else if (sysMsg.includes('Unreal Engine 5 C++ engineer')) {
          const headerCode = `#pragma once\n\n#include "CoreMinimal.h"\n#include "Components/ActorComponent.h"\n#include "ForgePromptGameplayExtension.generated.h"\n\nUCLASS(ClassGroup=(Custom), meta=(BlueprintSpawnableComponent))\nclass UForgePromptGameplayExtension : public UActorComponent\n{\n\tGENERATED_BODY()\npublic:\n\tUForgePromptGameplayExtension();\n\tUFUNCTION(BlueprintCallable, Category="GameForge")\n\tvoid TriggerPromptAction();\n};\n`;
          const cppCode = `#include "ForgePromptGameplayExtension.h"\n\nUForgePromptGameplayExtension::UForgePromptGameplayExtension()\n{\n\tPrimaryComponentTick.bCanEverTick = false;\n}\n\nvoid UForgePromptGameplayExtension::TriggerPromptAction()\n{\n}\n`;
          contentStr = JSON.stringify({ headerCode, cppCode });
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.url === '/api/chat') {
          res.end(JSON.stringify({ message: { role: 'assistant', content: contentStr }, done: true }));
        } else {
          res.end(JSON.stringify({ response: contentStr, done: true }));
        }
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address() as { port: number };
    const mgr = new AIModelManager(`http://127.0.0.1:${addr.port}`);
    const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
      'Create a playable 3D racing game with realistic cars, race track, and checkpoints.',
    );

    const codeRes = await new CodeGenerationEngine().generateSubsystemFiles(spec, {
      modelManager: mgr,
      coderModelTag: 'qwen2.5-coder:7b-instruct-q4_K_M',
      enforceSequentialSwap: false,
    });
    assert.equal(codeRes.aiGenerationStatus, 'AI_GENERATED');
    assert.ok(codeRes.aiCalls.some((c) => c.status === 'SUCCESS' && c.modelTag.includes('qwen2.5-coder')));
    assert.ok(codeRes.files.some((f) => f.relativePath.endsWith('ForgePromptGameplayExtension.h')));

    const assetRes = await new AssetPipeline().generateAssetScriptsAsync(spec, {
      modelManager: mgr,
      coderModelTag: 'qwen2.5-coder:7b-instruct-q4_K_M',
      enforceSequentialSwap: false,
    });
    assert.equal(assetRes.aiCall?.status, 'SUCCESS');
    assert.ok(assetRes.files.some((f) => f.relativePath === 'Assets/BlenderScripts/generate_prompt_custom_prop.py'));

    // Also verify ErrorRepairEngine.repairProjectWithAI invokes Qwen2.5-Coder on non-trivial defects
    const baseFiles = new UnrealProjectGenerator().generateBaseProject(spec);
    const brokenHeader = codeRes.files.map((f) =>
      f.relativePath.endsWith('ForgePromptGameplayExtension.h')
        ? { ...f, content: f.content.replace('#include "ForgePromptGameplayExtension.generated.h"\n', '') }
        : f,
    );
    const qaBroken = new AutoQAEngine().runVerification(spec, [...baseFiles, ...brokenHeader]);
    const repairedAi = await new ErrorRepairEngine().repairProjectWithAI(spec, [...baseFiles, ...brokenHeader], qaBroken, {
      modelManager: mgr,
      coderModelTag: 'qwen2.5-coder:7b-instruct-q4_K_M',
      enforceSequentialSwap: false,
    });
    assert.equal(repairedAi.report.overallPassed, true);
    assert.ok(calls.some((m) => m.includes('qwen2.5-coder')));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Controlled E2E Racing prompt builds RaceSystem, Chaos vehicle controls, track scripts, checksums, ZIP, and honest BLOCKED report', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-racing-e2e-'));
  try {
    const core = new ApplicationCore(tempRoot);
    core.updateInstallPaths({ ollamaEndpoint: 'http://127.0.0.1:59999' });

    const racingPrompt =
      'Create a playable 3D racing game with a detailed environment, a controllable vehicle, realistic driving behavior, a camera system, a race track, checkpoints, and a working start and finish system.';

    const res = await core.createAndVerifyGameProject({
      prompt: racingPrompt,
      skipIfConflicts: true,
    });

    assert.equal(res.needsClarification, false);
    assert.ok(res.project && res.trace);
    assert.equal(res.project.specification.genre, '3D Racing');
    assert.ok(res.project.specification.requiredSubsystems.includes('Vehicle'));
    assert.ok(res.project.specification.requiredSubsystems.includes('RaceSystem'));

    // Verify AI generation blocked honestly when Ollama daemon is down
    assert.equal(res.trace.aiGenerationStatus, 'AI_GENERATION_BLOCKED');
    assert.ok((res.trace.aiCalls?.length ?? 0) >= 2);
    assert.ok(res.trace.aiCalls?.every((c) => c.status === 'AI_GENERATION_BLOCKED'));

    // Verify racing C++, input config, Blender race track, and UE5 level placement scripts exist
    const files = res.trace.generatedFilePaths ?? [];
    assert.ok(files.some((f) => f.endsWith('ForgeVehiclePawn.h')));
    assert.ok(files.some((f) => f.endsWith('ForgeVehiclePawn.cpp')));
    assert.ok(files.some((f) => f.endsWith('ForgeRaceCheckpoint.h')));
    assert.ok(files.some((f) => f.endsWith('ForgeRaceManager.h')));
    assert.ok(files.includes('Assets/BlenderScripts/generate_race_track.py'));
    assert.ok(files.includes('Content/Python/setup_world.py'));

    const pawnCpp = core.projectManager.readProjectFile(
      res.project.slug,
      `Source/${res.project.name}/Private/ForgeVehiclePawn.cpp`,
    );
    assert.ok(pawnCpp.includes('SetThrottleInput'));
    assert.ok(pawnCpp.includes('SetBrakeInput'));
    assert.ok(pawnCpp.includes('SetSteeringInput'));
    assert.ok(pawnCpp.includes('ToggleVehicleCamera'));

    const inputIni = core.projectManager.readProjectFile(res.project.slug, 'Config/DefaultInput.ini');
    assert.ok(inputIni.includes('Throttle') && inputIni.includes('Steer') && inputIni.includes('SwitchCamera'));

    const setupWorldPy = core.projectManager.readProjectFile(res.project.slug, 'Content/Python/setup_world.py');
    assert.ok(setupWorldPy.includes('ForgeRaceCheckpoint') && setupWorldPy.includes('ForgeRaceManager'));

    // Verify SHA-256 checksums, honest Prototype tier, and zip archive creation
    assert.equal(res.trace.qualityTier, 'Prototype');
    assert.ok((res.trace.checksums?.length ?? 0) > 5);
    assert.ok(fs.existsSync(path.join(res.project.rootPath, 'SHA256SUMS.txt')));

    const zipRes = await new ExportManager().createProjectZipBundle(res.project.slug, core.projectManager);
    assert.equal(zipRes.ok, true);
    assert.ok((zipRes.zipBuffer?.byteLength ?? 0) > 1000);
    assert.ok((zipRes.checksums?.[0]?.sha256.length ?? 0) === 64);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

async function waitFor(predicate: () => boolean, timeoutMs = 2000, intervalMs = 15): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition.`);
}

test('Origin security policy, installer duplicate-run lock, and cancellation work reliably', async () => {
  assert.equal(isTrustedOrigin('http://localhost:3000', 'localhost:3000'), true);
  assert.equal(isTrustedOrigin('http://127.0.0.1:3000', '127.0.0.1:3000'), true);
  assert.equal(isTrustedOrigin('https://tauri.localhost', 'localhost:3000'), true);
  assert.equal(isTrustedOrigin('https://evil-attacker.example.com', 'localhost:3000'), false);

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-lock-'));
  try {
    const core = new ApplicationCore(tempRoot);
    core.updateInstallPaths({ ollamaEndpoint: 'http://127.0.0.1:59999' });

    const first = core.startInstallerTask(true);
    assert.equal(first.conflict, false);
    const second = core.startInstallerTask(true);
    assert.equal(second.conflict, true);

    const cancelled = core.cancelInstallerTask();
    assert.equal(cancelled.cancelled, true);

    await waitFor(() => !core.getInstallerTaskSnapshot().running, 1500);
    const snap = core.getInstallerTaskSnapshot();
    assert.equal(snap.running, false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Origin security rejects cloud preview domains by default and always in desktop mode', () => {
  const previewOrigins = [
    'https://preview-abc.run.app',
    'https://worker-xyz.googleusercontent.com',
    'https://app-123.ai.studio',
  ];
  for (const origin of previewOrigins) {
    assert.equal(isTrustedOrigin(origin, 'localhost:3000'), false);
    assert.equal(
      isTrustedOrigin(origin, 'localhost:3000', { allowCloudPreviewOrigins: true, isDesktopRuntime: true }),
      false,
    );
    assert.equal(
      isTrustedOrigin(origin, 'localhost:3000', { allowCloudPreviewOrigins: true, isDesktopRuntime: false }),
      true,
    );
  }
});

test('Cooperative installer cancellation clears lock rapidly even when hardware probe stalls', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-abort-'));
  try {
    const core = new ApplicationCore(tempRoot);
    core.updateInstallPaths({ ollamaEndpoint: 'http://127.0.0.1:59999' });
    (core.hardwareDetector as unknown as {
      detect: (dir: string, signal?: AbortSignal) => Promise<HardwareProfile>;
    }).detect = (_dir, signal) =>
      new Promise<HardwareProfile>((_resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timeout')), 5000);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true },
        );
      });

    const t0 = Date.now();
    const started = core.startInstallerTask(true);
    assert.equal(started.conflict, false);
    const cancelled = core.cancelInstallerTask();
    assert.equal(cancelled.cancelled, true);

    await waitFor(() => !core.getInstallerTaskSnapshot().running, 500);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 250, `Expected cooperative abort <250ms, took ${elapsed}ms`);
    assert.equal(core.getInstallerTaskSnapshot().latestEvent?.status, 'cancelled');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('AIModelManager.unloadAllModels unloads all live /api/ps models and re-verifies', async () => {
  let residentModels = ['qwen2.5:14b-instruct', 'qwen2.5-coder:14b'];
  const unloadedRequests: string[] = [];

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c.toString();
    });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/ps') {
        res.end(JSON.stringify({ models: residentModels.map((name) => ({ name })) }));
        return;
      }
      if (req.url === '/api/tags') {
        res.end(JSON.stringify({ models: residentModels.map((name) => ({ name, size: 1024 })) }));
        return;
      }
      if (req.url === '/api/generate') {
        const parsed = JSON.parse(body || '{}') as { model?: string; keep_alive?: number };
        if (parsed.keep_alive === 0 && parsed.model) {
          unloadedRequests.push(parsed.model);
          residentModels = residentModels.filter((m) => m !== parsed.model);
        }
        res.end(JSON.stringify({ response: '', done: true }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const endpoint = `http://127.0.0.1:${addr.port}`;

  try {
    const mgr = new AIModelManager(endpoint);
    const result = await mgr.unloadAllModels();
    assert.deepEqual(result.unloadedModels.sort(), ['qwen2.5-coder:14b', 'qwen2.5:14b-instruct']);
    assert.deepEqual(result.remainingModels, []);
    assert.equal(unloadedRequests.length, 2);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('CodeGenerationEngine validates multi-file additionalSystems, wires controller, and rejects stub output', async () => {
  const promptEngine = new PromptUnderstandingEngine();
  const { specification: spec } = await promptEngine.analyzePrompt(
    'Create a 3D tactical city game with stealth radar, missions, and HUD.',
  );

  let returnStub = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c.toString();
    });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/version') {
        res.end(JSON.stringify({ version: '0.6.5-mock' }));
        return;
      }
      if (req.url === '/api/tags') {
        res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b', size: 4_800_000_000, digest: 'sha256:code222' }] }));
        return;
      }
      if (req.url === '/api/ps') {
        res.end(JSON.stringify({ models: [] }));
        return;
      }
      if (req.url === '/api/chat' || req.url === '/api/generate') {
        const parsed = JSON.parse(body || '{}') as {
          prompt?: string;
          system?: string;
          messages?: Array<{ role: string; content: string }>;
        };
        const sysMsg = parsed.system ?? parsed.messages?.find((m) => m.role === 'system')?.content ?? '';
        const modMacro = `${spec.projectName.toUpperCase()}_API`;
        let contentStr = '{}';
        if (sysMsg.includes('Unreal Engine 5 C++ engineer')) {
          const payload = returnStub
            ? {
                headerCode: `#pragma once\n// TODO: implement later`,
                cppCode: `void Stub() {}`,
              }
            : {
                headerCode: `#pragma once\n#include "CoreMinimal.h"\n#include "Components/ActorComponent.h"\n#include "ForgePromptGameplayExtension.generated.h"\n\nUCLASS(ClassGroup=(Custom), meta=(BlueprintSpawnableComponent))\nclass ${modMacro} UForgePromptGameplayExtension : public UActorComponent\n{\n\tGENERATED_BODY()\npublic:\n\tUForgePromptGameplayExtension();\n\tvirtual void BeginPlay() override;\n};\n`,
                cppCode: `#include "ForgePromptGameplayExtension.h"\n\nUForgePromptGameplayExtension::UForgePromptGameplayExtension() { PrimaryComponentTick.bCanEverTick = false; }\nvoid UForgePromptGameplayExtension::BeginPlay() { Super::BeginPlay(); }\n`,
                additionalSystems: [
                  {
                    fileBase: 'ForgeStealthRadarComponent',
                    headerCode: `#pragma once\n#include "CoreMinimal.h"\n#include "Components/ActorComponent.h"\n#include "ForgeStealthRadarComponent.generated.h"\n\nUCLASS(ClassGroup=(Custom))\nclass ${modMacro} UForgeStealthRadarComponent : public UActorComponent\n{\n\tGENERATED_BODY()\npublic:\n\tUForgeStealthRadarComponent();\n};\n`,
                    cppCode: `#include "ForgeStealthRadarComponent.h"\n\nUForgeStealthRadarComponent::UForgeStealthRadarComponent() { PrimaryComponentTick.bCanEverTick = false; }\n`,
                  },
                ],
              };
          contentStr = JSON.stringify(payload);
        }
        res.end(
          req.url === '/api/chat'
            ? JSON.stringify({ message: { role: 'assistant', content: contentStr }, done: true })
            : JSON.stringify({ response: contentStr, done: true }),
        );
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const mgr = new AIModelManager(`http://127.0.0.1:${addr.port}`);

  try {
    const codeGen = new CodeGenerationEngine();
    const okRes = await codeGen.generateSubsystemFiles(spec, {
      modelManager: mgr,
      coderModelTag: 'qwen2.5-coder:7b',
      enforceSequentialSwap: false,
    });
    assert.equal(okRes.aiCalls[0]?.status, 'SUCCESS');
    assert.ok(okRes.files.some((f) => f.relativePath.endsWith('Public/ForgeStealthRadarComponent.h')));
    assert.ok(okRes.files.some((f) => f.relativePath.endsWith('Private/ForgeStealthRadarComponent.cpp')));
    const pcCpp = okRes.files.find((f) => f.relativePath.endsWith('Private/ForgePlayerController.cpp'))?.content ?? '';
    assert.ok(pcCpp.includes('#include "ForgePromptGameplayExtension.h"'));
    assert.ok(pcCpp.includes('UForgePromptGameplayExtension'));

    returnStub = true;
    const stubRes = await codeGen.generateSubsystemFiles(spec, {
      modelManager: mgr,
      coderModelTag: 'qwen2.5-coder:7b',
      enforceSequentialSwap: false,
    });
    assert.equal(stubRes.aiCalls[0]?.status, 'FAILED');
    const stubPcCpp = stubRes.files.find((f) => f.relativePath.endsWith('Private/ForgePlayerController.cpp'))?.content ?? '';
    assert.ok(!stubPcCpp.includes('ForgePromptGameplayExtension.h'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('UBT compiler error parser, AI line-excerpt repair, and Blender traceback repair work reliably', async () => {
  const sampleUbtLog = [
    `C:\\Projects\\Demo\\Source\\Demo\\Private\\ForgeHUDWidget.cpp(14): error C2065: 'MissingVar': undeclared identifier`,
    `C:/Projects/Demo/Source/Demo/Public/ForgeHUDWidget.h(8): error: Unrecognized type 'UFakeType' - type must be a UCLASS`,
    `ForgeVehiclePawn.cpp.obj : error LNK2019: unresolved external symbol "void __cdecl MissingHelper(void)"`,
  ].join('\n');

  const parsedByRepairEngine = parseUbtCompilerErrors(sampleUbtLog);
  const parsedByBuildManager = new BuildManager().parseCompilerErrors(sampleUbtLog);
  assert.equal(parsedByRepairEngine.length, 3);
  assert.equal(parsedByBuildManager.length, 3);
  assert.ok(parsedByRepairEngine.some((e) => e.line === 14 && e.filePath.includes('ForgeHUDWidget.cpp')));
  assert.ok(parsedByRepairEngine.some((e) => e.message.includes('LNK2019')));

  const spec = new PromptUnderstandingEngine().extractDeterministicSpecification('Create a 3D city driving game.');
  const files = [
    {
      relativePath: `Source/${spec.projectName}/Private/ForgeHUDWidget.cpp`,
      category: 'cpp_source' as const,
      system: 'UI' as const,
      content: `#include "ForgeHUDWidget.h"\nvoid UForgeHUDWidget::NativeConstruct() {\n  Super::NativeConstruct();\n  int x = MissingVar;\n}\n`,
    },
  ];
  const qa = new AutoQAEngine().runVerification(spec, files, {
    unrealEngineDetected: true,
    compileCheckExecuted: true,
    compileErrors: [parsedByRepairEngine[0]],
  });

  let sawLineExcerpt = false;
  let repairedBlenderCalled = false;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => {
      body += c.toString();
    });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/version') {
        res.end(JSON.stringify({ version: '0.6.5-mock' }));
        return;
      }
      if (req.url === '/api/tags') {
        res.end(JSON.stringify({ models: [{ name: 'qwen2.5-coder:7b', size: 4_800_000_000, digest: 'sha256:code222' }] }));
        return;
      }
      if (req.url === '/api/ps') {
        res.end(JSON.stringify({ models: [] }));
        return;
      }
      if (req.url === '/api/chat' || req.url === '/api/generate') {
        const parsed = JSON.parse(body || '{}') as {
          prompt?: string;
          system?: string;
          messages?: Array<{ role: string; content: string }>;
        };
        const sysMsg = parsed.system ?? parsed.messages?.find((m) => m.role === 'system')?.content ?? '';
        const usrMsg = parsed.prompt ?? parsed.messages?.find((m) => m.role === 'user')?.content ?? '';
        let contentStr = '{}';
        if (sysMsg.includes('compiler repair')) {
          if (usrMsg.includes('Error Context:')) {
            sawLineExcerpt = true;
          }
          contentStr = JSON.stringify({
            explanation: 'Initialize variable cleanly',
            patchedContent: `#include "ForgeHUDWidget.h"\nvoid UForgeHUDWidget::NativeConstruct() {\n  Super::NativeConstruct();\n  int x = 0;\n}\n`,
          });
        } else if (sysMsg.includes('Blender 4.x')) {
          repairedBlenderCalled = true;
          contentStr = JSON.stringify({
            explanation: 'Fix bpy import and export path',
            patchedContent: `import bpy, os, sys\nbpy.ops.mesh.primitive_cube_add(size=1.0)\nbpy.ops.export_scene.fbx(filepath=os.path.join('./Exports', 'SM_Fixed.fbx'), use_selection=True)\n`,
          });
        }
        res.end(
          req.url === '/api/chat'
            ? JSON.stringify({ message: { role: 'assistant', content: contentStr }, done: true })
            : JSON.stringify({ response: contentStr, done: true }),
        );
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const mgr = new AIModelManager(`http://127.0.0.1:${addr.port}`);

  try {
    const repairEngine = new ErrorRepairEngine();
    const ubtRepair = await repairEngine.repairProjectWithAI(spec, files, qa, {
      modelManager: mgr,
      coderModelTag: 'qwen2.5-coder:7b',
      enforceSequentialSwap: false,
      ueVersion: '5.4',
      buildOutputExcerpt: sampleUbtLog,
    });
    assert.equal(sawLineExcerpt, true);
    assert.equal(ubtRepair.attempts.some((a) => a.resolved), true);
    assert.ok(ubtRepair.files[0].content.includes('int x = 0;'));

    const brokenBlenderFile = {
      relativePath: 'Assets/BlenderScripts/generate_prompt_custom_prop.py',
      category: 'blender_py' as const,
      system: 'Core' as const,
      content: 'import bpy\nraise RuntimeError("bad")\n',
    };
    const blenderRepair = await repairEngine.repairBlenderScriptWithAI(
      spec,
      brokenBlenderFile,
      'Traceback (most recent call last): RuntimeError: bad',
      {
        modelManager: mgr,
        coderModelTag: 'qwen2.5-coder:7b',
        enforceSequentialSwap: false,
      },
    );
    assert.equal(repairedBlenderCalled, true);
    assert.equal(blenderRepair.repaired, true);
    assert.ok(blenderRepair.file.content.includes('export_scene.fbx'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Generated Blender bpy and UE5 Python scripts pass Python ast.parse syntax validation', () => {
  const promptEngine = new PromptUnderstandingEngine();
  const spec = promptEngine.extractDeterministicSpecification(
    'Create an open-world 3D city racing and police chase game with mountain trees, rocks, water, missions, and realistic weather.',
  );
  const ueFiles = new UnrealProjectGenerator().generateBaseProject(spec, '5.4');
  const assetRes = new AssetPipeline().generateAssetScripts(spec);
  const allPyFiles = [...ueFiles, ...assetRes.files].filter(
    (f) => f.category === 'blender_py' || f.category === 'ue_python',
  );
  assert.ok(allPyFiles.length >= 6);

  for (const f of allPyFiles) {
    if (f.category === 'blender_py') {
      const check = validateBlenderPythonScript(f.content);
      assert.equal(check.valid, true, `${f.relativePath}: ${check.reason ?? ''}`);
      assert.ok(f.content.includes('ShaderNodeTexNoise') || f.relativePath.includes('vehicle'));
    }
    execFileSync('python3', ['-c', 'import ast, sys; ast.parse(sys.stdin.read())'], {
      input: f.content,
      encoding: 'utf8',
    });
  }

  const setupWorld = ueFiles.find((f) => f.relativePath === 'Content/Python/setup_world.py')?.content ?? '';
  const verifyLevel = ueFiles.find((f) => f.relativePath === 'Content/Python/verify_level.py')?.content ?? '';
  assert.ok(setupWorld.includes('unreal.SkyLight'));
  assert.ok(setupWorld.includes('unreal.PostProcessVolume'));
  assert.ok(setupWorld.includes('NavMeshBoundsVolume'));
  assert.ok(setupWorld.includes('ComponentMobility.MOVABLE'));
  assert.ok(verifyLevel.includes('sys.exit(1)'));
});

test('DefaultEngine.ini configures Lumen, Nanite, and VSM by default and falls back cleanly on Economy/low-VRAM', () => {
  const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
    'Create a 3D tactical city game with cars and missions.',
  );
  const gen = new UnrealProjectGenerator();

  const stdIni =
    gen.generateBaseProject(spec, '5.4', { economyMode: false, vramGb: 12 })
      .find((f) => f.relativePath === 'Config/DefaultEngine.ini')?.content ?? '';
  assert.ok(stdIni.includes('r.DynamicGlobalIlluminationMethod=1'));
  assert.ok(stdIni.includes('r.ReflectionMethod=1'));
  assert.ok(stdIni.includes('r.Nanite=1'));
  assert.ok(stdIni.includes('r.Shadow.Virtual.Enable=1'));
  assert.ok(stdIni.includes(`GlobalDefaultGameMode=/Script/${spec.projectName}.${spec.projectName}GameMode`));

  const econIni =
    gen.generateBaseProject(spec, '5.4', { economyMode: true, vramGb: 12 })
      .find((f) => f.relativePath === 'Config/DefaultEngine.ini')?.content ?? '';
  assert.ok(econIni.includes('r.DynamicGlobalIlluminationMethod=0'));
  assert.ok(econIni.includes('r.ReflectionMethod=2'));
  assert.ok(econIni.includes('r.Nanite=0'));
  assert.ok(econIni.includes('r.Shadow.Virtual.Enable=0'));

  const lowVramIni =
    gen.generateBaseProject(spec, '5.4', { economyMode: false, vramGb: 4 })
      .find((f) => f.relativePath === 'Config/DefaultEngine.ini')?.content ?? '';
  assert.ok(lowVramIni.includes('r.Nanite=0'));
  assert.ok(lowVramIni.includes('r.DynamicGlobalIlluminationMethod=0'));
});

test('UE5 Python scripts remove deprecated EditorLevelLibrary, wire WorldSettings, and verify ground collision', () => {
  const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
    'Create a 3D urban action game with AI enemies and missions.',
  );
  const ueFiles = new UnrealProjectGenerator().generateBaseProject(spec, '5.5');
  const assetFiles = new AssetPipeline().generateAssetScripts(spec).files;
  const uePyFiles = [...ueFiles, ...assetFiles].filter((f) => f.category === 'ue_python');

  assert.equal(uePyFiles.length, 3);
  for (const py of uePyFiles) {
    assert.ok(!py.content.includes('EditorLevelLibrary'), `Deprecated EditorLevelLibrary found in ${py.relativePath}`);
  }

  const setupWorld = uePyFiles.find((f) => f.relativePath === 'Content/Python/setup_world.py')?.content ?? '';
  assert.ok(setupWorld.includes('LevelEditorSubsystem'));
  assert.ok(setupWorld.includes('EditorActorSubsystem'));
  assert.ok(setupWorld.includes('default_game_mode'));
  assert.ok(setupWorld.includes('set_collision_profile_name("BlockAll")'));
  assert.ok(setupWorld.includes('VolumetricCloud'));
  assert.ok(setupWorld.includes('ExponentialHeightFog'));

  const verifyLevel = uePyFiles.find((f) => f.relativePath === 'Content/Python/verify_level.py')?.content ?? '';
  assert.ok(verifyLevel.includes('groundHasBlockingCollision'));
  assert.ok(verifyLevel.includes('groundUnderPlayerStart'));
  assert.ok(verifyLevel.includes('hasPostProcess'));

  const importer = uePyFiles.find((f) => f.relativePath === 'Content/Python/import_blender_assets.py')?.content ?? '';
  assert.ok(importer.includes('nanite_settings'));
  assert.ok(importer.includes('import_mesh_lo_ds'));
  assert.ok(importer.includes('/Game/Textures'));
  assert.ok(importer.includes('/Game/Materials'));
});

test('inferRequiredUeModulesFromFiles and syncBuildCsDependencies auto-update Build.cs without duplicates', () => {
  const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
    'Create a 3D outdoor survival game.',
  );
  const base = new UnrealProjectGenerator().generateBaseProject(spec, '5.4');
  const augmented = [
    ...base,
    {
      relativePath: `Source/${spec.projectName}/Private/ForgeVfxHelper.cpp`,
      category: 'cpp_source' as const,
      system: 'Core' as const,
      content: `#include "ForgeVfxHelper.h"\n#include "NiagaraFunctionLibrary.h"\n#include "Landscape.h"\n#include "InstancedFoliageActor.h"\nvoid TriggerVfx() {}\n`,
    },
  ];

  const inferred = inferRequiredUeModulesFromFiles(augmented);
  assert.ok(inferred.includes('Niagara'));
  assert.ok(inferred.includes('Landscape'));
  assert.ok(inferred.includes('Foliage'));

  const synced = syncBuildCsDependencies(augmented);
  const syncedAgain = syncBuildCsDependencies(synced);
  const buildCs = syncedAgain.find((f) => f.relativePath.endsWith('.Build.cs'))?.content ?? '';
  assert.ok(buildCs.includes('"Niagara"'));
  assert.ok(buildCs.includes('"Landscape"'));
  assert.ok(buildCs.includes('"Foliage"'));
  assert.equal(buildCs.match(/"Niagara"/g)?.length ?? 0, 1);
});

test('Blender asset scripts generate grounded pivots, packed PBR ORM PNGs, LODs, and BuildManager validates Python ast.parse', async () => {
  const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
    'Create an open-world 3D racing game with pine trees and rocks.',
  );
  const assetFiles = new AssetPipeline().generateAssetScripts(spec).files;
  const blenderScripts = assetFiles.filter((f) => f.category === 'blender_py');
  assert.ok(blenderScripts.length >= 3);

  for (const script of blenderScripts) {
    assert.ok(script.content.includes('ground_pivot_to_z_zero'), `Missing z=0 pivot grounding in ${script.relativePath}`);
    assert.ok(script.content.includes('export_pbr_orm_textures'), `Missing ORM PNG writer in ${script.relativePath}`);
    assert.ok(script.content.includes('R=Occlusion,G=Roughness,B=Metallic'));
    assert.ok(script.content.includes('UCX_'));
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-ast-'));
  try {
    const badPy = path.join(tmpDir, 'broken.py');
    fs.writeFileSync(badPy, 'import bpy\ndef broken(:\n  pass\n', 'utf8');
    const astRes = await new BuildManager().validatePythonAst(badPy);
    assert.equal(astRes.checked, true);
    assert.equal(astRes.valid, false);
    assert.ok((astRes.error ?? '').includes('SyntaxError'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('DefaultGame.ini generates unique 32-char uppercase hex ProjectIDs and Economy Mode sets r.AllowStaticLighting=True', () => {
  const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
    'Create a 3D Forza-style city racing game.',
  );
  const gen = new UnrealProjectGenerator();
  const filesA = gen.generateBaseProject(spec, '5.4', { economyMode: false, vramGb: 12 });
  const filesB = gen.generateBaseProject(spec, '5.4', { economyMode: true, vramGb: 4 });

  const gameIniA = filesA.find((f) => f.relativePath === 'Config/DefaultGame.ini')?.content ?? '';
  const gameIniB = filesB.find((f) => f.relativePath === 'Config/DefaultGame.ini')?.content ?? '';
  const idMatchA = gameIniA.match(/^ProjectID=([0-9A-F]{32})$/m);
  const idMatchB = gameIniB.match(/^ProjectID=([0-9A-F]{32})$/m);
  assert.ok(idMatchA, 'Expected valid 32-char uppercase hex ProjectID in DefaultGame.ini');
  assert.ok(idMatchB, 'Expected valid 32-char uppercase hex ProjectID in DefaultGame.ini');
  assert.notEqual(idMatchA[1], idMatchB[1]);

  const engStd = filesA.find((f) => f.relativePath === 'Config/DefaultEngine.ini')?.content ?? '';
  const engEcon = filesB.find((f) => f.relativePath === 'Config/DefaultEngine.ini')?.content ?? '';
  assert.ok(engStd.includes('r.AllowStaticLighting=False'));
  assert.ok(engEcon.includes('r.AllowStaticLighting=True'));
});

test('Poly Haven client enforces HTTPS allowlist and explicit User-Agent while Asset Vault guards traversal & symlinks', async () => {
  assert.equal(validatePolyHavenUrl('https://api.polyhaven.com/assets?t=textures').hostname, 'api.polyhaven.com');
  assert.equal(validatePolyHavenUrl('https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/2k/test_2k.hdr').hostname, 'dl.polyhaven.org');
  assert.throws(() => validatePolyHavenUrl('http://api.polyhaven.com/assets'));
  assert.throws(() => validatePolyHavenUrl('https://169.254.169.254/latest/meta-data/'));
  assert.throws(() => validatePolyHavenUrl('https://user:pass@api.polyhaven.com/assets'));
  assert.throws(() => validatePolyHavenUrl('https://evil.example.com/file.hdr'));

  assert.equal(POLY_HAVEN_USER_AGENT, 'GAMEFORGE-AI/1.0 (local UE5 game studio)');
  assert.equal(POLY_HAVEN_ATTRIBUTION, 'Powered by Poly Haven');

  const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-vault-'));
  try {
    const { vaultRoot, subdirs } = ensureAssetVaultStructure(tmpVault);
    assert.equal(subdirs.length, 8);

    // Path traversal & null byte guards
    assert.throws(() => resolveVaultSafePath(vaultRoot, '../escape.fbx'));
    assert.throws(() => resolveVaultSafePath(vaultRoot, '/etc/passwd'));
    assert.throws(() => resolveVaultSafePath(vaultRoot, 'textures/foo\0bar.png'));

    // Symlink rejection
    const outsideTarget = path.join(os.tmpdir(), `gf-outside-${Date.now()}.txt`);
    fs.writeFileSync(outsideTarget, 'outside', 'utf8');
    const linkPath = path.join(vaultRoot, 'props', 'evil_link.fbx');
    try {
      fs.symlinkSync(outsideTarget, linkPath);
      assert.throws(() => resolveVaultSafePath(vaultRoot, 'props/evil_link.fbx'));
    } finally {
      if (fs.existsSync(linkPath)) fs.unlinkSync(linkPath);
      if (fs.existsSync(outsideTarget)) fs.unlinkSync(outsideTarget);
    }

    // Populate mock Poly Haven textures & HDRI + scanAssetVault SHA-256 + PBR pairing
    fs.writeFileSync(path.join(vaultRoot, 'textures', 'asphalt_01_Albedo.png'), Buffer.from('PNG_ALBEDO'));
    fs.writeFileSync(path.join(vaultRoot, 'textures', 'asphalt_01_Normal.png'), Buffer.from('PNG_NORMAL'));
    fs.writeFileSync(path.join(vaultRoot, 'textures', 'asphalt_01_ORM.png'), Buffer.from('PNG_ORM'));
    fs.writeFileSync(path.join(vaultRoot, 'hdri', 'kloofendal_2k.hdr'), Buffer.from('#?RADIANCE\n'));
    fs.writeFileSync(path.join(vaultRoot, 'vehicles', 'SM_Supercar.fbx'), Buffer.from('Kaydara FBX binary'));

    const manifest = scanAssetVault(vaultRoot);
    assert.equal(manifest.entries.length, 5);
    assert.equal(manifest.entries.every((e) => e.sha256.length === 64), true);
    assert.ok(manifest.pbrSets.some((s) => s.setName === 'asphalt_01' && s.albedoPath && s.normalPath && s.ormPath));
    assert.ok(fs.existsSync(path.join(vaultRoot, 'vault_manifest.json')));

    const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
      'Create a realistic sunset Forza-style open world racing game with asphalt track and mountains.',
    );
    const dirWithVault = selectSceneDirectionForSpec(spec, manifest);
    assert.equal(dirWithVault.weatherPreset, 'Sunset');
    assert.equal(dirWithVault.assetSourceMode, 'vault_and_cc0');
    assert.ok(dirWithVault.vehicleAsset);
    assert.ok(dirWithVault.hdriAsset);

    const dirEmpty = selectSceneDirectionForSpec(spec, null);
    assert.equal(dirEmpty.assetSourceMode, 'procedural_fallback');

    // Verify PolyHavenClient header & graceful offline degradation in cacheStarterPolyHavenPack
    let sawUa = '';
    const mockPh = new PolyHavenClient({
      timeoutMs: 2000,
      fetchFn: async (_url: URL | RequestInfo, init?: RequestInit) => {
        const headers = init?.headers as Record<string, string> | undefined;
        sawUa = headers?.['User-Agent'] ?? '';
        throw new Error('fetch failed: simulated offline');
      },
    });
    await assert.rejects(() => mockPh.listAssets('textures'));
    assert.equal(sawUa, POLY_HAVEN_USER_AGENT);
    const offlinePack = await cacheStarterPolyHavenPack(vaultRoot, mockPh);
    assert.equal(offlinePack.offline, true);
    assert.equal(offlinePack.attribution, 'Powered by Poly Haven');
  } finally {
    fs.rmSync(tmpVault, { recursive: true, force: true });
  }
});

test('Forza-style racing generates AForgeTrackSpline, VehicleTuning/TrackSpec/SceneDirector JSONs, Niagara/Json modules, and UE5 PBR clear-coat/HDRI setup', async () => {
  const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
    'Create a Forza Horizon style open world night rain racing game with drift smoke, checkpoints, and telemetry HUD.',
  );
  const ueFiles = new UnrealProjectGenerator().generateBaseProject(spec, '5.4');
  const codeRes = await new CodeGenerationEngine().generateSubsystemFiles(spec);
  const assetRes = new AssetPipeline().generateAssetScripts(spec);
  const allFiles = syncBuildCsDependencies([...ueFiles, ...codeRes.files, ...assetRes.files]);

  assert.ok(allFiles.some((f) => f.relativePath === 'Config/SceneDirectorSpec.json'));
  assert.ok(allFiles.some((f) => f.relativePath === 'Config/VehicleTuning.json'));
  assert.ok(allFiles.some((f) => f.relativePath === 'Config/TrackSpec.json'));
  assert.ok(allFiles.some((f) => f.relativePath.endsWith('Public/ForgeTrackSpline.h')));
  assert.ok(allFiles.some((f) => f.relativePath.endsWith('Private/ForgeTrackSpline.cpp')));

  const buildCs = allFiles.find((f) => f.relativePath.endsWith('.Build.cs'))?.content ?? '';
  assert.ok(buildCs.includes('"ChaosVehicles"'));
  assert.ok(buildCs.includes('"Niagara"'));
  assert.ok(buildCs.includes('"Json"'));

  const pawnCpp = allFiles.find((f) => f.relativePath.endsWith('Private/ForgeVehiclePawn.cpp'))?.content ?? '';
  assert.ok(pawnCpp.includes('LoadVehicleTuningFromConfig'));
  assert.ok(pawnCpp.includes('SetFieldOfView'));
  assert.ok(pawnCpp.includes('DriftSmokeNiagara'));

  const hudH = allFiles.find((f) => f.relativePath.endsWith('Public/ForgeHUDWidget.h'))?.content ?? '';
  assert.ok(hudH.includes('UpdateForzaTelemetry'));

  const setupWorld = allFiles.find((f) => f.relativePath === 'Content/Python/setup_world.py')?.content ?? '';
  assert.ok(setupWorld.includes('M_ForgeCarPaint_ClearCoat'));
  assert.ok(setupWorld.includes('InstancedStaticMeshComponent'));
  assert.ok(setupWorld.includes('ForgeTrackSpline'));

  const importer = allFiles.find((f) => f.relativePath === 'Content/Python/import_blender_assets.py')?.content ?? '';
  assert.ok(importer.includes('TC_NORMALMAP'));
  assert.ok(importer.includes('set_editor_property("srgb", False)'));
  assert.ok(importer.includes('/Game/Vault'));
  assert.ok(importer.includes('/Game/HDRI'));

  const pyFiles = allFiles.filter((f) => f.category === 'blender_py' || f.category === 'ue_python');
  for (const py of pyFiles) {
    assert.ok(!py.content.includes('EditorLevelLibrary'));
    execFileSync('python3', ['-c', 'import ast, sys; ast.parse(sys.stdin.read())'], {
      input: py.content,
      encoding: 'utf8',
    });
  }
});

test('Workstation tier selects Qwen2.5-Coder 32B, AIModelManager.pullModel streams NDJSON progress, and opt-in cloud/3D adapters enforce guards', async () => {
  const workstationHw: HardwareProfile = {
    osPlatform: 'win32',
    osRelease: '10.0.22631',
    osArch: 'x64',
    isWindows: true,
    cpuModel: 'Threadripper 7970X',
    cpuCores: 32,
    totalRamGb: 64,
    freeRamGb: 48,
    gpuName: 'NVIDIA RTX 4090',
    gpuVendor: 'NVIDIA',
    vramGb: 24,
    cudaSupported: true,
    diskFreeGb: 500,
    diskTotalGb: 2000,
    recommendedTier: 'workstation',
    economyModeRecommended: false,
    detectedAt: new Date().toISOString(),
  };
  const wsSelection = selectOptimalModelsForHardware(workstationHw, false);
  assert.equal(wsSelection.tier, 'workstation');
  assert.equal(wsSelection.coder.ollamaTag, 'qwen2.5-coder:32b-instruct-q4_K_M');
  assert.equal(matchOllamaModel(['qwen2.5-coder:32b'], 'qwen2.5-coder:32b-instruct-q4_K_M').installed, true);

  // Opt-in adapters default off & guard remote hosts
  assert.equal(resolveOptInCloudProvider(undefined).active, false);
  assert.equal(
    resolveOptInCloudProvider({ enabled: true, provider: 'openai_compatible', envKeyName: 'MISSING_KEY' }, {}).active,
    false,
  );
  assert.equal(
    resolveOptInCloudProvider({ enabled: true, provider: 'openai_compatible', envKeyName: 'CUSTOM_KEY' }, { CUSTOM_KEY: 'test-token' }).active,
    true,
  );

  const remote3d = await probeOptInLocal3DGenerator({
    enabled: true,
    backend: 'trellis',
    endpoint: 'https://remote-host.example.com:8080',
  });
  assert.equal(remote3d.available, false);
  assert.ok(remote3d.reason.includes('Blocked non-loopback'));

  // NDJSON /api/pull streaming check
  const server = http.createServer((req, res) => {
    if (req.url === '/api/pull' && req.method === 'POST') {
      res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
      res.write(`${JSON.stringify({ status: 'pulling manifest', completed: 0, total: 1000 })}\n`);
      res.write(`${JSON.stringify({ status: 'downloading', completed: 500, total: 1000 })}\n`);
      res.write(`${JSON.stringify({ status: 'success', completed: 1000, total: 1000 })}\n`);
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  try {
    const addr = server.address() as { port: number };
    const mgr = new AIModelManager(`http://127.0.0.1:${addr.port}`);
    const events: number[] = [];
    const pullRes = await mgr.pullModel(
      'qwen2.5-coder:7b-instruct-q4_K_M',
      (p) => events.push(p.percent),
    );
    assert.equal(pullRes.ok, true);
    assert.equal(pullRes.downloadedBytes, 1000);
    assert.ok(events.includes(50) && events.includes(100));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('jobStateFs persists job_state.json atomically, marks interrupted jobs on reboot, and detects incomplete jobs', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-jobstate-'));
  try {
    const empty = loadJobState(tempRoot);
    assert.equal(empty.jobs.length, 0);

    upsertJobRecord(
      {
        jobId: 'job_running_1',
        type: 'create',
        title: 'Forza Racing Build',
        prompt: 'Create a 3D racing game',
        phase: 'ASSETS',
        status: 'running',
        percent: 45,
        detail: 'Running Blender',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      tempRoot,
    );

    upsertJobRecord(
      {
        jobId: 'job_done_1',
        type: 'install',
        title: 'Studio Setup',
        phase: 'readiness_check',
        status: 'completed',
        percent: 100,
        detail: 'Verified',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      tempRoot,
    );

    assert.equal(fs.existsSync(path.join(tempRoot, 'job_state.json')), true);
    const booted = markInterruptedJobsOnBoot(tempRoot);
    const interrupted = booted.jobs.find((j) => j.jobId === 'job_running_1');
    const completed = booted.jobs.find((j) => j.jobId === 'job_done_1');
    assert.equal(interrupted?.status, 'interrupted');
    assert.equal(completed?.status, 'completed');

    const incomplete = detectIncompleteJobs(tempRoot);
    assert.equal(incomplete.length, 1);
    assert.equal(incomplete[0].jobId, 'job_running_1');

    // Verify clean saveJobState overwrite
    saveJobState({ ...booted, jobs: [] }, tempRoot);
    assert.equal(loadJobState(tempRoot).jobs.length, 0);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('ApplicationCore.modifyGameProject saves .gameforge_backups snapshot, updates VehicleTuning/TrackSpec/Weather, and deleteProject removes cleanly', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gf-modify-'));
  try {
    const core = new ApplicationCore(path.join(tempRoot, 'projects'));
    core.updateInstallPaths({ ollamaEndpoint: 'http://127.0.0.1:59999' });

    const created = await core.createAndVerifyGameProject({
      prompt: 'Create a realistic 3D Forza-style racing game with a controllable vehicle, race track, and checkpoints.',
      skipIfConflicts: true,
    });
    assert.ok(created.project);
    const slug = created.project.slug;

    const beforeTuning = JSON.parse(
      core.projectManager.readProjectFile(slug, 'Config/VehicleTuning.json'),
    ) as { maxTorqueNm: number; clearCoatPaintColor?: number[] };

    const modified = await core.modifyGameProject({
      projectSlug: slug,
      modificationPrompt: 'Make the car faster and red, switch to night neon city weather, and set 4 laps.',
    });
    assert.ok(modified.project && modified.trace);

    const backupRoot = path.join(modified.project.rootPath, '.gameforge_backups');
    assert.equal(fs.existsSync(backupRoot), true);
    const backupDirs = fs.readdirSync(backupRoot);
    assert.ok(backupDirs.length >= 1, 'Expected at least 1 timestamped backup snapshot');

    const afterTuning = JSON.parse(
      core.projectManager.readProjectFile(slug, 'Config/VehicleTuning.json'),
    ) as { maxTorqueNm: number; clearCoatPaintColor?: number[] };
    assert.ok(afterTuning.maxTorqueNm > beforeTuning.maxTorqueNm, 'Expected torque boost for "faster"');
    assert.deepEqual(afterTuning.clearCoatPaintColor, [0.82, 0.06, 0.08]);

    const afterTrack = JSON.parse(
      core.projectManager.readProjectFile(slug, 'Config/TrackSpec.json'),
    ) as { totalLaps: number };
    assert.equal(afterTrack.totalLaps, 4);

    const afterScene = JSON.parse(
      core.projectManager.readProjectFile(slug, 'Config/SceneDirectorSpec.json'),
    ) as { weatherPreset: string };
    assert.equal(afterScene.weatherPreset, 'NightCity');

    assert.equal(core.projectManager.deleteProject(slug), true);
    assert.equal(core.projectManager.getProject(slug), null);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Multilingual UI copy supports AR (RTL), EN (LTR), FR (LTR), Poly Haven CC0 attribution, and zero API key prompts', () => {
  assert.equal(INSTALLER_UI_COPY.ar.dir, 'rtl');
  assert.equal(INSTALLER_UI_COPY.en.dir, 'ltr');
  assert.equal(INSTALLER_UI_COPY.fr.dir, 'ltr');

  assert.equal(STUDIO_UI_COPY.ar.dir, 'rtl');
  assert.equal(STUDIO_UI_COPY.en.dir, 'ltr');
  assert.equal(STUDIO_UI_COPY.fr.dir, 'ltr');

  for (const lang of ['ar', 'en', 'fr'] as const) {
    assert.equal(INSTALLER_UI_COPY[lang].polyHavenCredit, 'Powered by Poly Haven (CC0)');
    assert.equal(STUDIO_UI_COPY[lang].polyHavenCredit, 'Powered by Poly Haven (CC0)');
    const joined = `${JSON.stringify(INSTALLER_UI_COPY[lang])} ${JSON.stringify(STUDIO_UI_COPY[lang])}`.toLowerCase();
    assert.ok(!joined.includes('api key'), 'Must not prompt user for Poly Haven API keys');
  }
});






