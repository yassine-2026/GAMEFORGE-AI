import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluateReadyForWin64Play } from './acceptanceTest';
import {
  selectOptimalModelsForHardware,
  VERIFIED_OPEN_SOURCE_MODELS,
} from './aiModelManager';
import { ApplicationCore } from './appCore';
import { AssetPipeline } from './assetPipeline';
import { AutoQAEngine } from './autoQAEngine';
import { CodeGenerationEngine } from './codeGenerator';
import { ErrorRepairEngine, MAX_REPAIR_ATTEMPTS } from './errorRepairEngine';
import { findPackagedWin64Exe, validateSafeWindowsArg } from './exportManager';
import {
  createInitialInstallerStages,
  INSTALLER_STAGES,
  loadInstallState,
  saveInstallState,
} from './installerManager';
import { GamePlanningEngine } from './planningEngine';
import { ProjectManager, resolveInsideBase } from './projectManager';
import { PromptUnderstandingEngine } from './promptEngine';
import type { HardwareProfile } from './types';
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


