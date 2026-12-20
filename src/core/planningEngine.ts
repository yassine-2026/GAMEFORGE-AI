import type {
  GameExecutionPlan,
  GameSpecification,
  GameSubsystemType,
  SystemDependencyNode,
} from './types';

const SUBSYSTEM_DEPENDENCIES: Record<GameSubsystemType, GameSubsystemType[]> = {
  PlayerController: [],
  Movement: ['PlayerController'],
  Camera: ['Character'],
  Character: ['PlayerController', 'Movement'],
  Interaction: ['Character', 'PlayerController'],
  Combat: ['Character', 'Interaction'],
  Vehicle: ['PlayerController', 'Interaction', 'Camera'],
  RaceSystem: ['Vehicle', 'PlayerController', 'UI'],
  Inventory: ['Character', 'SaveSystem'],
  Mission: ['PlayerController', 'UI', 'SaveSystem'],
  AI: ['Character'],
  PoliceSystem: ['AI', 'Character', 'UI'],
  DayNightCycle: [],
  SaveSystem: [],
  UI: ['PlayerController'],
  Audio: ['PlayerController'],
};

const SUBSYSTEM_CLASS_MAP: Record<GameSubsystemType, string> = {
  PlayerController: 'ForgePlayerController',
  Character: 'ForgeCharacter',
  Camera: 'ForgeCameraComponent',
  Movement: 'ForgeMovementComponent',
  Interaction: 'ForgeInteractionComponent',
  Combat: 'ForgeCombatComponent',
  Mission: 'ForgeMissionSubsystem',
  Inventory: 'ForgeInventoryComponent',
  Vehicle: 'ForgeVehiclePawn',
  RaceSystem: 'ForgeRaceManager',
  AI: 'ForgeAIController',
  PoliceSystem: 'ForgePoliceSubsystem',
  DayNightCycle: 'ForgeDayNightActor',
  SaveSystem: 'ForgeSaveGame',
  UI: 'ForgeHUDWidget',
  Audio: 'ForgeAudioSubsystem',
};

export class GamePlanningEngine {
  createExecutionPlan(
    spec: GameSpecification,
    modelUsed = 'deterministic-planner',
  ): GameExecutionPlan {
    const moduleName = spec.projectName;
    const subsystems: SystemDependencyNode[] = spec.requiredSubsystems.map((sys) => {
      const className = SUBSYSTEM_CLASS_MAP[sys];
      const deps = SUBSYSTEM_DEPENDENCIES[sys].filter((d) =>
        spec.requiredSubsystems.includes(d),
      );
      return {
        system: sys,
        cppClassName: className,
        headerPath: `Source/${moduleName}/Public/${className}.h`,
        sourcePath: `Source/${moduleName}/Private/${className}.cpp`,
        dependsOn: deps,
        ueImplementationMethod:
          sys === 'UI' || sys === 'Vehicle' ? 'cpp_plus_blueprint' : 'cpp_core',
        acceptanceTestName: `A${moduleName}${sys}FunctionalTest`,
      };
    });

    const coreFiles = [
      `${moduleName}.uproject`,
      `Config/DefaultEngine.ini`,
      `Config/DefaultGame.ini`,
      `Config/DefaultInput.ini`,
      `Source/${moduleName}.Target.cs`,
      `Source/${moduleName}Editor.Target.cs`,
      `Source/${moduleName}/${moduleName}.Build.cs`,
    ];

    const worldFiles = [
      'Content/Python/setup_world.py',
      ...spec.assets
        .map((a) => a.blenderScriptPath)
        .filter((p): p is string => Boolean(p)),
    ];

    return {
      projectSlug: spec.projectSlug,
      generatedByModel: modelUsed,
      createdAt: new Date().toISOString(),
      subsystems,
      phases: [
        {
          id: 'phase_1_project',
          title: 'Phase 1: Unreal Engine 5 Project & Build Configuration',
          tasks: [
            {
              id: 'task_uproject',
              description: `Generate ${moduleName}.uproject, Target.cs, Build.cs, and DefaultEngine/Game/Input INI configs`,
              targetFiles: coreFiles,
              verifiableCheck: 'Valid JSON .uproject with matching C++ module and EnhancedInput/ChaosVehicles plugins if required',
            },
          ],
        },
        {
          id: 'phase_2_systems',
          title: 'Phase 2: Gameplay C++ Subsystems & Wiring',
          tasks: subsystems.map((node) => ({
            id: `task_sys_${node.system}`,
            description: `Implement ${node.system} (${node.cppClassName}) wired to [${node.dependsOn.join(', ') || 'Core'}]`,
            targetFiles: [node.headerPath, node.sourcePath],
            verifiableCheck: `${node.cppClassName} compiles cleanly with UCLASS/GENERATED_BODY and passes ${node.acceptanceTestName}`,
          })),
        },
        {
          id: 'phase_3_world_assets',
          title: 'Phase 3: World Assembly & Blender Asset Pipeline',
          tasks: [
            {
              id: 'task_world_python',
              description: 'Generate UE5 Python Editor world assembly script & Blender bpy 3D mesh export scripts',
              targetFiles: worldFiles,
              verifiableCheck: 'Scripts use genuine unreal and bpy APIs without unverified symbols',
            },
          ],
        },
        {
          id: 'phase_4_qa_export',
          title: 'Phase 4: GAMEFORGE AUTO QA, Functional Tests & Packaging',
          tasks: [
            {
              id: 'task_qa_suite',
              description: 'Generate UE5 Functional Tests, run static & UnrealBuildTool verification, and repair any defects',
              targetFiles: [`Source/${moduleName}/Tests/${moduleName}FunctionalTests.cpp`],
              verifiableCheck: 'Zero critical QA defects and verified Windows packaging readiness',
            },
          ],
        },
      ],
    };
  }
}
