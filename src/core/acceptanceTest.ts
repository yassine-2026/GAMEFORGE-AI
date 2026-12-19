import type {
  AcceptanceTestItem,
  AcceptanceTestReport,
  AcceptanceTestStatus,
  AssetVerificationRecord,
  GameSpecification,
  GeneratedProjectFile,
  QAReport,
  RequirementParityItem,
} from './types';

export interface AcceptanceTestInputs {
  spec: GameSpecification;
  files: GeneratedProjectFile[];
  parity: RequirementParityItem[];
  qaReport: QAReport;
  osPlatform: string;
  ollamaRunning: boolean;
  blenderDetected: boolean;
  blenderExecuted: boolean;
  blenderSucceeded: boolean;
  exportedAssets: AssetVerificationRecord[];
  unrealEngineDetected: boolean;
  unrealVersion: string | null;
  ueImportExecuted: boolean;
  ueImportSucceeded: boolean;
  ueLevelScriptExecuted: boolean;
  ueLevelScriptSucceeded: boolean;
  ubtExecuted: boolean;
  ubtSucceeded: boolean;
  ueTestsExecuted: boolean;
  ueTestsSucceeded: boolean;
  repairAttempted: boolean;
  repairResolved: boolean;
  rebuildExecuted: boolean;
  rebuildSucceeded: boolean;
  packageRequested: boolean;
  packageExecuted: boolean;
  packageSucceeded: boolean;
  packagedOutputVerified: boolean;
}

function summarize(tests: AcceptanceTestItem[]): AcceptanceTestReport['summary'] {
  const count = (s: AcceptanceTestStatus) => tests.filter((t) => t.status === s).length;
  return {
    total: tests.length,
    passed: count('PASS'),
    failed: count('FAIL'),
    blocked: count('BLOCKED'),
    notRun: count('NOT_RUN'),
  };
}

/**
 * Generates the honest GAMEFORGE_AI_END_TO_END_ACCEPTANCE_TEST report (TEST 1..TEST 16).
 * Never turns BLOCKED or NOT_RUN into PASS.
 */
export function buildAcceptanceTestReport(input: AcceptanceTestInputs): AcceptanceTestReport {
  const { spec, files, parity, qaReport } = input;
  const hasGdd = files.some((f) => f.relativePath === 'docs/GDD.md');
  const hasTdd = files.some((f) => f.relativePath === 'docs/TDD.md');
  const hasUproject = files.some((f) => f.relativePath === `${spec.projectName}.uproject`);
  const hasCppSubsystems = files.some((f) => f.category === 'cpp_source');
  const hasBlenderScripts = files.some((f) => f.category === 'blender_py');
  const nonEmptyFbx = input.exportedAssets.filter((a) => a.nonEmpty);
  const importedCount = input.exportedAssets.filter((a) => a.importedIntoUe5).length;

  const allParityCovered = parity.length > 0 && parity.every((p) => p.covered);
  const unmappedCount = parity.filter((p) => !p.covered).length;

  const tests: AcceptanceTestItem[] = [
    {
      id: 'TEST_1',
      title: 'User submits game prompt (Arabic / English / French)',
      status: spec.originalPrompt.trim().length >= 8 ? 'PASS' : 'FAIL',
      detail: `Prompt length: ${spec.originalPrompt.trim().length} chars.`,
    },
    {
      id: 'TEST_2',
      title: 'Language detection & required gameplay systems extraction',
      status: spec.detectedLanguage && spec.requiredSubsystems.length >= 6 ? 'PASS' : 'FAIL',
      detail: `Language=${spec.detectedLanguage}, Genre=${spec.genre}, Subsystems=${spec.requiredSubsystems.length}.`,
    },
    {
      id: 'TEST_3',
      title: 'Generate Game Design Document (GDD), TDD, and GameSpecification',
      status: hasGdd && hasTdd ? 'PASS' : 'FAIL',
      detail: `docs/GDD.md=${hasGdd}, docs/TDD.md=${hasTdd}, game_specification.json prepared.`,
    },
    {
      id: 'TEST_4',
      title: 'Verify requirement coverage parity (no dropped requirements)',
      status: allParityCovered ? 'PASS' : 'FAIL',
      detail: `${parity.length - unmappedCount}/${parity.length} requirements mapped to real subsystems.`,
    },
    {
      id: 'TEST_5',
      title: 'Generate valid Unreal Engine 5 project descriptor and rules',
      status: hasUproject && qaReport.passedChecks.some((c) => c.id === 'chk_uproject') ? 'PASS' : 'FAIL',
      detail: `${spec.projectName}.uproject & Target.cs/Build.cs generated.`,
    },
    {
      id: 'TEST_6',
      title: 'Execute Blender headless to generate 3D assets',
      status: !input.blenderDetected
        ? 'BLOCKED'
        : !hasBlenderScripts
          ? 'FAIL'
          : !input.blenderExecuted
            ? 'NOT_RUN'
            : input.blenderSucceeded
              ? 'PASS'
              : 'FAIL',
      detail: !input.blenderDetected
        ? 'Blender binary not detected on this host.'
        : input.blenderExecuted
          ? input.blenderSucceeded
            ? 'Blender executed headless scripts cleanly.'
            : 'Blender script execution failed.'
          : 'Blender detected but script execution did not run.',
    },
    {
      id: 'TEST_7',
      title: 'Verify exported FBX files exist and are non-empty',
      status: !input.blenderDetected
        ? 'BLOCKED'
        : !input.blenderExecuted
          ? 'NOT_RUN'
          : nonEmptyFbx.length > 0
            ? 'PASS'
            : 'FAIL',
      detail: !input.blenderDetected
        ? 'Blocked because Blender is not installed.'
        : `${nonEmptyFbx.length}/${input.exportedAssets.length} non-empty FBX file(s) verified.`,
    },
    {
      id: 'TEST_8',
      title: 'Import Blender FBX assets into Unreal Engine 5 Content Browser',
      status: !input.unrealEngineDetected
        ? 'BLOCKED'
        : !input.ueImportExecuted
          ? 'NOT_RUN'
          : input.ueImportSucceeded && (nonEmptyFbx.length === 0 || importedCount > 0)
            ? 'PASS'
            : 'FAIL',
      detail: !input.unrealEngineDetected
        ? 'Unreal Engine 5 (UnrealEditor-Cmd.exe) not detected on this host.'
        : input.ueImportExecuted
          ? `UE5 import ran; importedCount=${importedCount}.`
          : 'UE5 FBX import script was not executed.',
    },
    {
      id: 'TEST_9',
      title: 'Create and verify openable MainWorld UE5 level',
      status: !input.unrealEngineDetected
        ? 'BLOCKED'
        : !input.ueLevelScriptExecuted
          ? 'NOT_RUN'
          : input.ueLevelScriptSucceeded
            ? 'PASS'
            : 'FAIL',
      detail: !input.unrealEngineDetected
        ? 'Unreal Engine 5 not detected on this host.'
        : input.ueLevelScriptSucceeded
          ? 'setup_world.py and verify_level.py executed.'
          : 'Level creation script failed or did not run.',
    },
    {
      id: 'TEST_10',
      title: 'Generate & wire requested gameplay C++ subsystems',
      status:
        hasCppSubsystems && !qaReport.failedChecks.some((e) => e.id === 'qa_missing_requested_subsystems')
          ? 'PASS'
          : 'FAIL',
      detail: `Subsystems generated: ${spec.requiredSubsystems.join(', ')}.`,
    },
    {
      id: 'TEST_11',
      title: 'Execute UnrealBuildTool native compilation',
      status: !input.unrealEngineDetected
        ? 'BLOCKED'
        : !input.ubtExecuted
          ? 'NOT_RUN'
          : input.ubtSucceeded
            ? 'PASS'
            : 'FAIL',
      detail: !input.unrealEngineDetected
        ? 'UnrealBuildTool not available on this host.'
        : input.ubtExecuted
          ? input.ubtSucceeded
            ? 'UnrealBuildTool succeeded.'
            : 'UnrealBuildTool exited with compilation errors.'
          : 'UnrealBuildTool was not invoked.',
    },
    {
      id: 'TEST_12',
      title: 'Execute Unreal Engine AFunctionalTest automation suite',
      status: !input.unrealEngineDetected
        ? 'BLOCKED'
        : !input.ueTestsExecuted
          ? 'NOT_RUN'
          : input.ueTestsSucceeded
            ? 'PASS'
            : 'FAIL',
      detail: !input.unrealEngineDetected
        ? 'UnrealEditor-Cmd not detected on this host.'
        : input.ueTestsExecuted
          ? input.ueTestsSucceeded
            ? 'UE5 Automation tests passed.'
            : 'UE5 Automation tests failed.'
          : 'UE5 Automation tests not executed (requires compiled Editor binary).',
    },
    {
      id: 'TEST_13',
      title: 'Automated error repair cycle (AUTO FIX) when defects occur',
      status: !input.repairAttempted
        ? 'NOT_RUN'
        : input.repairResolved
          ? 'PASS'
          : 'FAIL',
      detail: input.repairAttempted
        ? input.repairResolved
          ? 'AUTO FIX applied targeted patch with backup and resolved defect.'
          : 'AUTO FIX attempted repair but unresolved errors remain.'
        : 'Zero repairable defects triggered AUTO FIX during this run.',
    },
    {
      id: 'TEST_14',
      title: 'Rebuild & re-verify after repair cycle',
      status: !input.rebuildExecuted
        ? 'NOT_RUN'
        : input.rebuildSucceeded
          ? 'PASS'
          : 'FAIL',
      detail: input.rebuildExecuted
        ? input.rebuildSucceeded
          ? 'Rebuild succeeded after repair.'
          : 'Rebuild failed after repair.'
        : 'No post-repair rebuild executed.',
    },
    {
      id: 'TEST_15',
      title: 'RunUAT BuildCookRun Win64 packaging',
      status: !input.packageRequested
        ? 'NOT_RUN'
        : !input.unrealEngineDetected
          ? 'BLOCKED'
          : !input.packageExecuted
            ? 'NOT_RUN'
            : input.packageSucceeded
              ? 'PASS'
              : 'FAIL',
      detail: !input.packageRequested
        ? 'Packaging not requested in this run (separate explicit action).'
        : !input.unrealEngineDetected
          ? 'RunUAT.bat not detected on this host.'
          : input.packageSucceeded
            ? 'RunUAT BuildCookRun succeeded.'
            : 'RunUAT BuildCookRun failed or did not run.',
    },
    {
      id: 'TEST_16',
      title: 'Verify packaged Win64 executable & cooked content integrity',
      status: !input.packageRequested
        ? 'NOT_RUN'
        : !input.unrealEngineDetected
          ? 'BLOCKED'
          : input.packagedOutputVerified
            ? 'PASS'
            : 'FAIL',
      detail: !input.packageRequested
        ? 'Awaiting explicit Win64 export request.'
        : input.packagedOutputVerified
          ? 'Packaged executable and cooked content verified.'
          : 'Packaged output not verified.',
    },
  ];

  return {
    suiteName: 'GAMEFORGE_AI_END_TO_END_ACCEPTANCE_TEST',
    projectName: spec.projectName,
    projectSlug: spec.projectSlug,
    executedAt: new Date().toISOString(),
    environment: {
      osPlatform: input.osPlatform,
      unrealEngineDetected: input.unrealEngineDetected,
      unrealVersion: input.unrealVersion,
      blenderDetected: input.blenderDetected,
      ollamaRunning: input.ollamaRunning,
    },
    summary: summarize(tests),
    tests,
  };
}

export interface ReadyForWin64Input {
  compileSucceeded: boolean;
  qaPassed: boolean;
  ueImportSucceeded: boolean;
  ueLevelSucceeded: boolean;
  ueTestsSucceeded: boolean;
  exportedAssets: AssetVerificationRecord[];
  acceptanceReport: AcceptanceTestReport;
}

/**
 * Strictly requires native compilation, AutoQA pass, verified level setup,
 * executed UE5 automation tests, imported non-empty assets (when exported),
 * and zero failed acceptance checks. Never returns true on BLOCKED/NOT_RUN states.
 */
export function evaluateReadyForWin64Play(input: ReadyForWin64Input): boolean {
  const nonEmptyCount = input.exportedAssets.filter((a) => a.nonEmpty).length;
  const importedCount = input.exportedAssets.filter((a) => a.importedIntoUe5).length;
  const assetsImportOk = nonEmptyCount === 0 || (input.ueImportSucceeded && importedCount > 0);
  return (
    input.compileSucceeded &&
    input.qaPassed &&
    assetsImportOk &&
    input.ueLevelSucceeded &&
    input.ueTestsSucceeded &&
    input.acceptanceReport.summary.failed === 0
  );
}
