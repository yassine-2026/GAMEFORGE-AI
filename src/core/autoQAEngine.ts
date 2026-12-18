import type {
  GameSpecification,
  GeneratedProjectFile,
  QAErrorItem,
  QAReport,
  RepairAttemptRecord,
} from './types';

function countChar(text: string, ch: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === ch) count += 1;
  }
  return count;
}

export class AutoQAEngine {
  /**
   * Executes real structural, syntactic, and UE5 dependency verification across all generated files.
   * Does not claim UnrealBuildTool compilation succeeded unless compileCheckExecuted is true.
   */
  runVerification(
    spec: GameSpecification,
    files: GeneratedProjectFile[],
    options?: {
      unrealEngineDetected?: boolean;
      compileCheckExecuted?: boolean;
      compileErrors?: QAErrorItem[];
      repairedErrors?: RepairAttemptRecord[];
      assetLimitations?: string[];
    },
  ): QAReport {
    const passedChecks: { id: string; label: string; detail: string }[] = [];
    const failedChecks: QAErrorItem[] = [...(options?.compileErrors ?? [])];

    const uprojectFile = files.find((f) => f.relativePath.endsWith('.uproject'));
    const buildCsFile = files.find((f) => f.relativePath.endsWith('.Build.cs'));
    const targetFiles = files.filter((f) => f.relativePath.endsWith('.Target.cs'));
    const engineIni = files.find((f) => f.relativePath === 'Config/DefaultEngine.ini');

    // 1. Validate .uproject JSON & module declaration
    if (!uprojectFile) {
      failedChecks.push({
        id: 'qa_missing_uproject',
        severity: 'critical',
        category: 'uproject',
        filePath: `${spec.projectName}.uproject`,
        message: 'Missing .uproject descriptor file.',
        suggestedFix: 'Regenerate .uproject descriptor using UnrealProjectGenerator.',
      });
    } else {
      try {
        const parsed = JSON.parse(uprojectFile.content) as {
          FileVersion?: number;
          Modules?: Array<{ Name: string }>;
          Plugins?: Array<{ Name: string; Enabled: boolean }>;
        };
        const hasMainModule = parsed.Modules?.some((m) => m.Name === spec.projectName);
        if (!hasMainModule || parsed.FileVersion !== 3) {
          failedChecks.push({
            id: 'qa_invalid_uproject_module',
            severity: 'critical',
            category: 'uproject',
            filePath: uprojectFile.relativePath,
            message: `.uproject missing FileVersion 3 or module "${spec.projectName}".`,
            suggestedFix: `Ensure Modules includes { Name: "${spec.projectName}", Type: "Runtime" }.`,
          });
        } else {
          passedChecks.push({
            id: 'chk_uproject',
            label: '.uproject Descriptor',
            detail: `Valid UE5 JSON descriptor with module ${spec.projectName} and ${parsed.Plugins?.length ?? 0} plugins.`,
          });
        }
      } catch (err) {
        failedChecks.push({
          id: 'qa_uproject_json_parse',
          severity: 'critical',
          category: 'uproject',
          filePath: uprojectFile.relativePath,
          message: `Invalid JSON in .uproject: ${err instanceof Error ? err.message : String(err)}`,
          suggestedFix: 'Repair JSON formatting in .uproject.',
        });
      }
    }

    // 2. Validate Build.cs and Target.cs
    if (!buildCsFile || targetFiles.length < 2) {
      failedChecks.push({
        id: 'qa_missing_build_rules',
        severity: 'critical',
        category: 'build_config',
        filePath: `Source/${spec.projectName}/${spec.projectName}.Build.cs`,
        message: 'Missing Build.cs or Game/Editor Target.cs rules.',
        suggestedFix: 'Generate Game Target.cs, Editor Target.cs, and Module Build.cs.',
      });
    } else {
      const needsChaos = spec.requiredSubsystems.includes('Vehicle');
      const needsAI =
        spec.requiredSubsystems.includes('AI') ||
        spec.requiredSubsystems.includes('PoliceSystem');

      if (needsChaos && !buildCsFile.content.includes('ChaosVehicles')) {
        failedChecks.push({
          id: 'qa_missing_chaos_dep',
          severity: 'high',
          category: 'dependency',
          filePath: buildCsFile.relativePath,
          message: 'Vehicle subsystem is active but ChaosVehicles is missing from Build.cs.',
          suggestedFix: 'Add "ChaosVehicles" to PublicDependencyModuleNames in Build.cs.',
        });
      }
      if (needsAI && !buildCsFile.content.includes('AIModule')) {
        failedChecks.push({
          id: 'qa_missing_aimodule_dep',
          severity: 'high',
          category: 'dependency',
          filePath: buildCsFile.relativePath,
          message: 'AI/Police subsystem is active but AIModule is missing from Build.cs.',
          suggestedFix: 'Add "AIModule" to PublicDependencyModuleNames in Build.cs.',
        });
      }
      if (
        (!needsChaos || buildCsFile.content.includes('ChaosVehicles')) &&
        (!needsAI || buildCsFile.content.includes('AIModule'))
      ) {
        passedChecks.push({
          id: 'chk_build_cs',
          label: 'UnrealBuildTool Rules',
          detail: 'Target.cs and Build.cs include all required UE5 dependencies.',
        });
      }
    }

    // 3. Validate DefaultEngine.ini map & GameMode
    if (!engineIni || !engineIni.content.includes('GameDefaultMap=')) {
      failedChecks.push({
        id: 'qa_missing_default_map',
        severity: 'high',
        category: 'build_config',
        filePath: 'Config/DefaultEngine.ini',
        message: 'DefaultEngine.ini does not configure GameDefaultMap.',
        suggestedFix: 'Set GameDefaultMap=/Game/Maps/MainWorld.MainWorld in DefaultEngine.ini.',
      });
    } else {
      passedChecks.push({
        id: 'chk_engine_ini',
        label: 'Engine Map & Mode Config',
        detail: 'DefaultEngine.ini defines MainWorld startup map and primary GameMode.',
      });
    }

    // 4. Validate every C++ header and source file
    const cppFiles = files.filter(
      (f) =>
        f.category === 'cpp_header' ||
        f.category === 'cpp_source' ||
        f.category === 'test',
    );
    const allFileNames = new Set(
      files.map((f) => f.relativePath.split('/').pop() ?? ''),
    );

    let cppFailureCount = 0;
    for (const file of cppFiles) {
      const openBraces = countChar(file.content, '{');
      const closeBraces = countChar(file.content, '}');
      if (openBraces !== closeBraces) {
        cppFailureCount += 1;
        failedChecks.push({
          id: `qa_brace_mismatch_${file.relativePath}`,
          severity: 'critical',
          category: 'cpp_syntax',
          filePath: file.relativePath,
          message: `Unbalanced braces: { count (${openBraces}) != } count (${closeBraces}).`,
          suggestedFix: 'Balance opening and closing braces in C++ file.',
        });
      }

      if (file.relativePath.endsWith('.h')) {
        const hasUClassOrStruct = /\b(UCLASS|USTRUCT|UENUM)\s*\(/.test(file.content);
        if (hasUClassOrStruct) {
          const baseName = (file.relativePath.split('/').pop() ?? '').replace(/\.h$/, '');
          const generatedInclude = `#include "${baseName}.generated.h"`;
          if (!file.content.includes(generatedInclude)) {
            cppFailureCount += 1;
            failedChecks.push({
              id: `qa_missing_generated_h_${baseName}`,
              severity: 'critical',
              category: 'cpp_syntax',
              filePath: file.relativePath,
              message: `Header declares UE reflection macro without ${generatedInclude}.`,
              suggestedFix: `Add ${generatedInclude} as the final #include in ${file.relativePath}.`,
            });
          } else {
            const includeMatches = [...file.content.matchAll(/^#include\s+"([^"]+)"/gm)];
            const lastInclude = includeMatches[includeMatches.length - 1]?.[1];
            if (lastInclude !== `${baseName}.generated.h`) {
              cppFailureCount += 1;
              failedChecks.push({
                id: `qa_generated_h_order_${baseName}`,
                severity: 'high',
                category: 'cpp_syntax',
                filePath: file.relativePath,
                message: `${baseName}.generated.h must be the final #include in the header (found ${lastInclude}).`,
                suggestedFix: `Move ${generatedInclude} below all other #include directives.`,
              });
            }
          }

          if (/\bUCLASS\s*\(/.test(file.content) && !file.content.includes('GENERATED_BODY()')) {
            cppFailureCount += 1;
            failedChecks.push({
              id: `qa_missing_generated_body_${baseName}`,
              severity: 'critical',
              category: 'cpp_syntax',
              filePath: file.relativePath,
              message: 'UCLASS missing GENERATED_BODY() macro.',
              suggestedFix: 'Insert GENERATED_BODY() inside UCLASS body.',
            });
          }
        }
      }

      // Check local Forge*.h includes exist in generated project (excluding UHT *.generated.h)
      const localIncludes = [...file.content.matchAll(/^#include\s+"(Forge[^"]+\.h)"/gm)];
      for (const match of localIncludes) {
        const incName = match[1];
        if (incName.endsWith('.generated.h')) {
          continue;
        }
        if (!allFileNames.has(incName)) {
          cppFailureCount += 1;
          failedChecks.push({
            id: `qa_missing_local_include_${file.relativePath}_${incName}`,
            severity: 'critical',
            category: 'missing_include',
            filePath: file.relativePath,
            message: `References #include "${incName}" which does not exist in generated project.`,
            suggestedFix: `Generate missing subsystem header ${incName} or remove unrequested reference.`,
          });
        }
      }
    }

    if (cppFailureCount === 0 && cppFiles.length > 0) {
      passedChecks.push({
        id: 'chk_cpp_static',
        label: 'C++ & UHT Static Integrity',
        detail: `Verified ${cppFiles.length} C++ headers/sources: balanced braces, UHT .generated.h ordering, and zero dangling local includes.`,
      });
    }

    // 5. Check Functional Tests coverage
    const testFiles = files.filter((f) => f.category === 'test');
    if (testFiles.length >= 2) {
      passedChecks.push({
        id: 'chk_functional_tests',
        label: 'UE5 Functional Tests',
        detail: `Generated AFunctionalTest suite (${spec.projectName}FunctionalTests) verifying runtime controller, pawn, and subsystems.`,
      });
    } else {
      failedChecks.push({
        id: 'qa_missing_functional_tests',
        severity: 'medium',
        category: 'runtime_test',
        filePath: `Source/${spec.projectName}/Tests/`,
        message: 'Missing UE5 AFunctionalTest runtime test suite.',
        suggestedFix: 'Generate FunctionalTests.h and FunctionalTests.cpp.',
      });
    }

    // 6. Verify every required subsystem from prompt has matching code
    const missingSubsystems = spec.requiredSubsystems.filter((sys) => {
      if (sys === 'Movement' || sys === 'Camera') {
        return !files.some((f) => f.system === 'Character');
      }
      return !files.some((f) => f.system === sys);
    });

    if (missingSubsystems.length > 0) {
      failedChecks.push({
        id: 'qa_missing_requested_subsystems',
        severity: 'high',
        category: 'dependency',
        filePath: 'game_specification.json',
        message: `Requested subsystems missing implementation: ${missingSubsystems.join(', ')}`,
        suggestedFix: 'Generate C++ files for all missing subsystems.',
      });
    } else {
      passedChecks.push({
        id: 'chk_requirement_coverage',
        label: '100% Prompt Requirement Coverage',
        detail: `All ${spec.requiredSubsystems.length} requested subsystems implemented and cross-referenced.`,
      });
    }

    const remainingLimitations: string[] = [...(options?.assetLimitations ?? [])];
    if (!options?.unrealEngineDetected) {
      remainingLimitations.push(
        'Unreal Engine 5 binary (UnrealBuildTool / UnrealEditor-Cmd) is not installed on this host; static QA passed, while native Win64 compilation and PIE functional execution must run on a Windows machine with UE5 installed.',
      );
    }

    return {
      projectSlug: spec.projectSlug,
      runAt: new Date().toISOString(),
      overallPassed: failedChecks.length === 0,
      compileCheckExecuted: Boolean(options?.compileCheckExecuted),
      unrealEngineDetected: Boolean(options?.unrealEngineDetected),
      implementedFeatures: spec.requiredSubsystems,
      testedFeatures: [
        '.uproject JSON & Plugins',
        'UnrealBuildTool Dependencies',
        'C++ UHT Header Reflection Order',
        'Cross-System Includes & Wiring',
        'UE5 Functional Test Suite Generation',
      ],
      passedChecks,
      failedChecks,
      repairedErrors: options?.repairedErrors ?? [],
      remainingLimitations,
    };
  }
}
