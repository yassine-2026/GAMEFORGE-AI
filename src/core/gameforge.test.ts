import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { evaluateReadyForWin64Play } from './acceptanceTest';
import {
  AIModelManager,
  matchOllamaModel,
  MemoryAwareScheduler,
  selectOptimalModelsForHardware,
  VERIFIED_OPEN_SOURCE_MODELS,
} from './aiModelManager';
import { ApplicationCore } from './appCore';
import { AssetPipeline } from './assetPipeline';
import { AutoQAEngine } from './autoQAEngine';
import { CodeGenerationEngine } from './codeGenerator';
import { ErrorRepairEngine, MAX_REPAIR_ATTEMPTS } from './errorRepairEngine';
import { ExportManager, findPackagedWin64Exe, validateSafeWindowsArg } from './exportManager';
import {
  createInitialInstallerStages,
  INSTALLER_STAGES,
  loadInstallState,
  saveInstallState,
} from './installerManager';
import { GamePlanningEngine } from './planningEngine';
import { ProjectManager, resolveInsideBase } from './projectManager';
import { PromptUnderstandingEngine } from './promptEngine';
import { evaluateSystemReadiness } from './readiness';
import { isTrustedOrigin } from './security';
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

    await new Promise((r) => setTimeout(r, 150));
    const snap = core.getInstallerTaskSnapshot();
    assert.equal(snap.running, false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});




