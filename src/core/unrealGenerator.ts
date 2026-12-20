import type { GameSpecification, GeneratedProjectFile } from './types';

export interface ResolvedUeVersionSettings {
  engineAssociation: string;
  buildSettingsVersion: string;
  includeOrderVersion: string;
}

export function resolveUeVersionSettings(rawVersion?: string | null): ResolvedUeVersionSettings {
  const cleaned = (rawVersion ?? '').trim();
  const match = cleaned.match(/(\d+)\.(\d+)/);
  if (match) {
    const major = Number(match[1]);
    const minor = Number(match[2]);
    if (major === 5 && minor >= 5) {
      return {
        engineAssociation: `5.${minor}`,
        buildSettingsVersion: 'BuildSettingsVersion.V5',
        includeOrderVersion: 'EngineIncludeOrderVersion.Unreal5_5',
      };
    }
    if (major === 5 && minor === 3) {
      return {
        engineAssociation: '5.3',
        buildSettingsVersion: 'BuildSettingsVersion.V4',
        includeOrderVersion: 'EngineIncludeOrderVersion.Unreal5_3',
      };
    }
    if (major === 5) {
      return {
        engineAssociation: `5.${minor}`,
        buildSettingsVersion: 'BuildSettingsVersion.V5',
        includeOrderVersion: 'EngineIncludeOrderVersion.Unreal5_4',
      };
    }
  }
  return {
    engineAssociation: '5.4',
    buildSettingsVersion: 'BuildSettingsVersion.V5',
    includeOrderVersion: 'EngineIncludeOrderVersion.Unreal5_4',
  };
}

export class UnrealProjectGenerator {
  generateBaseProject(
    spec: GameSpecification,
    detectedUeVersion?: string | null,
  ): GeneratedProjectFile[] {
    const mod = spec.projectName;
    const ueVer = resolveUeVersionSettings(detectedUeVersion);
    const hasVehicles = spec.requiredSubsystems.includes('Vehicle');
    const hasWorldPartition = spec.performanceBudget.worldPartition;

    const plugins: Array<{ Name: string; Enabled: boolean }> = [
      { Name: 'EnhancedInput', Enabled: true },
      { Name: 'PythonScriptPlugin', Enabled: true },
      { Name: 'EditorScriptingUtilities', Enabled: true },
      { Name: 'FunctionalTestingEditor', Enabled: true },
    ];

    if (hasVehicles) {
      plugins.push({ Name: 'ChaosVehiclesPlugin', Enabled: true });
    }

    const uproject = {
      FileVersion: 3,
      EngineAssociation: ueVer.engineAssociation,
      Category: '',
      Description: spec.originalPrompt.slice(0, 240),
      Modules: [
        {
          Name: mod,
          Type: 'Runtime',
          LoadingPhase: 'Default',
          AdditionalDependencies: [
            'Engine',
            'CoreUObject',
            'UMG',
            'AIModule',
            ...(hasVehicles ? ['ChaosVehicles'] : []),
          ],
        },
      ],
      Plugins: plugins,
      TargetPlatforms: ['Windows'],
    };

    const targetCs = `using UnrealBuildTool;
using System.Collections.Generic;

public class ${mod}Target : TargetRules
{
\tpublic ${mod}Target(TargetInfo Target) : base(Target)
\t{
\t\tType = TargetType.Game;
\t\tDefaultBuildSettings = ${ueVer.buildSettingsVersion};
\t\tIncludeOrderVersion = ${ueVer.includeOrderVersion};
\t\tExtraModuleNames.Add("${mod}");
\t}
}
`;

    const editorTargetCs = `using UnrealBuildTool;
using System.Collections.Generic;

public class ${mod}EditorTarget : TargetRules
{
\tpublic ${mod}EditorTarget(TargetInfo Target) : base(Target)
\t{
\t\tType = TargetType.Editor;
\t\tDefaultBuildSettings = ${ueVer.buildSettingsVersion};
\t\tIncludeOrderVersion = ${ueVer.includeOrderVersion};
\t\tExtraModuleNames.Add("${mod}");
\t}
}
`;

    const extraModules = [
      '"Core"',
      '"CoreUObject"',
      '"Engine"',
      '"InputCore"',
      '"EnhancedInput"',
      '"UMG"',
      '"Slate"',
      '"SlateCore"',
    ];
    if (
      spec.requiredSubsystems.includes('AI') ||
      spec.requiredSubsystems.includes('PoliceSystem')
    ) {
      extraModules.push('"AIModule"', '"NavigationSystem"');
    }
    if (hasVehicles) {
      extraModules.push('"ChaosVehicles"', '"PhysicsCore"');
    }

    const buildCs = `using UnrealBuildTool;

public class ${mod} : ModuleRules
{
\tpublic ${mod}(ReadOnlyTargetRules Target) : base(Target)
\t{
\t\tPCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

\t\tPublicDependencyModuleNames.AddRange(new string[] {
\t\t\t${extraModules.join(',\n\t\t\t')}
\t\t});

\t\tPrivateDependencyModuleNames.AddRange(new string[] {
\t\t\t"FunctionalTesting"
\t\t});
\t}
}
`;

    const moduleHeader = `#pragma once

#include "CoreMinimal.h"
`;

    const moduleCpp = `#include "${mod}.h"
#include "Modules/ModuleManager.h"

IMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, ${mod}, "${mod}");
`;

    const gameModeHeader = `#pragma once

#include "CoreMinimal.h"
#include "GameFramework/GameModeBase.h"
#include "${mod}GameMode.generated.h"

UCLASS()
class ${mod.toUpperCase()}_API A${mod}GameMode : public AGameModeBase
{
\tGENERATED_BODY()

public:
\tA${mod}GameMode();
\tvirtual void BeginPlay() override;
};
`;

    const isDedicatedRacing = spec.requiredSubsystems.includes('RaceSystem') && spec.requiredSubsystems.includes('Vehicle');

    const gameModeCpp = `#include "${mod}GameMode.h"
#include "ForgePlayerController.h"
#include "${isDedicatedRacing ? 'ForgeVehiclePawn.h' : 'ForgeCharacter.h'}"

A${mod}GameMode::A${mod}GameMode()
{
\tPlayerControllerClass = AForgePlayerController::StaticClass();
\tDefaultPawnClass = ${isDedicatedRacing ? 'AForgeVehiclePawn::StaticClass()' : 'AForgeCharacter::StaticClass()'};
}

void A${mod}GameMode::BeginPlay()
{
\tSuper::BeginPlay();
}
`;

    const defaultEngineIni = `[/Script/EngineSettings.GameMapsSettings]
EditorStartupMap=/Game/Maps/MainWorld.MainWorld
GameDefaultMap=/Game/Maps/MainWorld.MainWorld
GlobalDefaultGameMode=/Script/${mod}.${mod}GameMode

[/Script/Engine.RendererSettings]
r.AllowStaticLighting=False
r.DynamicGlobalIlluminationMethod=${spec.visualStyle === 'realistic' ? '1' : '0'}
r.ReflectionMethod=${spec.visualStyle === 'realistic' ? '1' : '0'}
r.Shadow.Virtual.Enable=${spec.visualStyle === 'realistic' ? 'True' : 'False'}

[/Script/WorldPartitionEditor.WorldPartitionEditorSettings]
bEnableWorldPartition=${hasWorldPartition ? 'True' : 'False'}
`;

    const defaultGameIni = `[/Script/EngineSettings.GeneralProjectSettings]
ProjectID=47414D45464F52474530303030303031
ProjectName=${mod}
Description=${spec.genre}
CompanyName=GAMEFORGE AI Local Studio
`;

    const defaultInputIni = `[/Script/Engine.InputSettings]
DefaultPlayerInputClass=/Script/EnhancedInput.EnhancedPlayerInput
DefaultInputComponentClass=/Script/EnhancedInput.EnhancedInputComponent
${
  hasVehicles
    ? `+AxisMappings=(AxisName="Throttle",Scale=1.0,Key=W)
+AxisMappings=(AxisName="Throttle",Scale=1.0,Key=Up)
+AxisMappings=(AxisName="Brake",Scale=1.0,Key=S)
+AxisMappings=(AxisName="Brake",Scale=1.0,Key=Down)
+AxisMappings=(AxisName="Steer",Scale=1.0,Key=D)
+AxisMappings=(AxisName="Steer",Scale=-1.0,Key=A)
+AxisMappings=(AxisName="Steer",Scale=1.0,Key=Right)
+AxisMappings=(AxisName="Steer",Scale=-1.0,Key=Left)
+ActionMappings=(ActionName="Handbrake",bShift=False,bCtrl=False,bAlt=False,bCmd=False,Key=SpaceBar)
+ActionMappings=(ActionName="SwitchCamera",bShift=False,bCtrl=False,bAlt=False,bCmd=False,Key=C)
+ActionMappings=(ActionName="ResetVehicle",bShift=False,bCtrl=False,bAlt=False,bCmd=False,Key=R)
`
    : ''
}`;

    // Real Unreal Engine 5 Editor Python Script using genuine unreal API classes
    const setupWorldPy = `"""
GAMEFORGE AI - Unreal Engine 5 World Setup Script
Executes inside UnrealEditor-Cmd.exe via PythonScriptPlugin.
Uses official unreal.EditorLevelLibrary and unreal.EditorAssetLibrary APIs.
"""
import unreal

LEVEL_PATH = "/Game/Maps/MainWorld"

def ensure_directory(path: str):
    if not unreal.EditorAssetLibrary.does_directory_exist(path):
        unreal.EditorAssetLibrary.make_directory(path)

def build_world():
    ensure_directory("/Game/Maps")
    ensure_directory("/Game/Meshes")
    ensure_directory("/Game/Materials")

    level_subsystem = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    created = level_subsystem.new_level(LEVEL_PATH)
    if not created and unreal.EditorAssetLibrary.does_asset_exist(LEVEL_PATH):
        level_subsystem.load_level(LEVEL_PATH)

    actor_subsystem = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)

    # Spawn ground floor plane
    floor = actor_subsystem.spawn_actor_from_class(
        unreal.StaticMeshActor,
        unreal.Vector(0.0, 0.0, 0.0),
        unreal.Rotator(0.0, 0.0, 0.0),
    )
    if floor:
        floor.set_actor_label("ForgeGroundPlane")
        cube_mesh = unreal.EditorAssetLibrary.load_asset("/Engine/BasicShapes/Cube.Cube")
        if cube_mesh:
            floor.static_mesh_component.set_static_mesh(cube_mesh)
        floor.set_actor_scale3d(unreal.Vector(${spec.environments[0]?.scale === 'open_world' ? '400.0, 400.0, 1.0' : '120.0, 120.0, 1.0'}))

    # Spawn Directional Sun Light & Sky Atmosphere
    sun = actor_subsystem.spawn_actor_from_class(
        unreal.DirectionalLight,
        unreal.Vector(0.0, 0.0, 1000.0),
        unreal.Rotator(-45.0, 30.0, 0.0),
    )
    if sun:
        sun.set_actor_label("ForgeDirectionalSun")

    sky = actor_subsystem.spawn_actor_from_class(
        unreal.SkyAtmosphere,
        unreal.Vector(0.0, 0.0, 0.0),
        unreal.Rotator(0.0, 0.0, 0.0),
    )
    if sky:
        sky.set_actor_label("ForgeSkyAtmosphere")

    # Spawn PlayerStart at clear open elevation above ground
    player_start = actor_subsystem.spawn_actor_from_class(
        unreal.PlayerStart,
        unreal.Vector(0.0, 0.0, 160.0),
        unreal.Rotator(0.0, 0.0, 0.0),
    )
    if player_start:
        player_start.set_actor_label("ForgePlayerStart")

${
  spec.environments.some((e) => e.biome.includes('Urban'))
    ? `    # Construct modular urban block layout (prefer imported Blender FBX mesh)
    city_mesh = (
        unreal.EditorAssetLibrary.load_asset("/Game/Meshes/SM_CityTowerBase.SM_CityTowerBase")
        or unreal.EditorAssetLibrary.load_asset("/Game/Meshes/SM_ForgeStructure.SM_ForgeStructure")
    )
    using_fallback = city_mesh is None
    if using_fallback:
        unreal.log_warning("GAMEFORGE AI: Blender building FBX not found in /Game/Meshes; falling back to /Engine/BasicShapes/Cube.")
        city_mesh = unreal.EditorAssetLibrary.load_asset("/Engine/BasicShapes/Cube.Cube")
    for idx_x in range(-3, 4):
        for idx_y in range(-3, 4):
            if abs(idx_x) <= 1 and abs(idx_y) <= 1:
                continue  # Leave central intersection plaza open for PlayerStart & vehicles
            building = actor_subsystem.spawn_actor_from_class(
                unreal.StaticMeshActor,
                unreal.Vector(idx_x * 2600.0, idx_y * 2600.0, 0.0 if not using_fallback else 600.0),
                unreal.Rotator(0.0, (idx_x + idx_y) * 90.0, 0.0),
            )
            if building and city_mesh:
                building.set_actor_label(f"CityBlock_{idx_x}_{idx_y}")
                building.static_mesh_component.set_static_mesh(city_mesh)
                height_scale = 1.0 + ((abs(idx_x * 3 + idx_y) % 4) * 0.35) if not using_fallback else 8.0 + ((abs(idx_x * 3 + idx_y) % 5) * 4.0)
                if using_fallback:
                    building.set_actor_scale3d(unreal.Vector(14.0, 14.0, height_scale))
                else:
                    building.set_actor_scale3d(unreal.Vector(1.0, 1.0, height_scale))
`
    : ''
}
${
  spec.environments.some((e) => e.features.includes('ProceduralMountains'))
    ? `    # Procedural mountain ridge perimeter
    cone_mesh = unreal.EditorAssetLibrary.load_asset("/Engine/BasicShapes/Cone.Cone")
    for m_idx in range(12):
        import math
        angle = (m_idx / 12.0) * math.tau
        radius = 12000.0
        peak = actor_subsystem.spawn_actor_from_class(
            unreal.StaticMeshActor,
            unreal.Vector(math.cos(angle) * radius, math.sin(angle) * radius, 1200.0),
            unreal.Rotator(0.0, angle * 57.3, 0.0),
        )
        if peak and cone_mesh:
            peak.set_actor_label(f"ForgeMountainPeak_{m_idx}")
            peak.static_mesh_component.set_static_mesh(cone_mesh)
            peak.set_actor_scale3d(unreal.Vector(28.0 + (m_idx % 4) * 6.0, 28.0, 24.0 + (m_idx % 3) * 10.0))
`
    : ''
}
${
  spec.environments.some((e) => e.features.includes('WaterPlane'))
    ? `    # Reflective water plane
    water = actor_subsystem.spawn_actor_from_class(
        unreal.StaticMeshActor,
        unreal.Vector(0.0, -9000.0, -25.0),
        unreal.Rotator(0.0, 0.0, 0.0),
    )
    if water:
        plane_mesh = unreal.EditorAssetLibrary.load_asset("/Engine/BasicShapes/Plane.Plane")
        if plane_mesh:
            water.static_mesh_component.set_static_mesh(plane_mesh)
        water.set_actor_label("ForgeWaterPlane")
        water.set_actor_scale3d(unreal.Vector(160.0, 60.0, 1.0))
`
    : ''
}
${
  spec.environments.some((e) => e.features.includes('WeatherAtmosphereFog'))
    ? `    # Atmospheric exponential height fog
    fog = actor_subsystem.spawn_actor_from_class(
        unreal.ExponentialHeightFog,
        unreal.Vector(0.0, 0.0, 200.0),
        unreal.Rotator(0.0, 0.0, 0.0),
    )
    if fog:
        fog.set_actor_label("ForgeHeightFog")
`
    : ''
}
${
  spec.requiredSubsystems.includes('RaceSystem')
    ? `    # Place procedural race track, start/finish gate, ordered checkpoints, and player vehicle on grid
    import math
    track_mesh = unreal.EditorAssetLibrary.load_asset("/Game/Meshes/SM_ForgeRaceTrack.SM_ForgeRaceTrack")
    if track_mesh:
        track_actor = actor_subsystem.spawn_actor_from_class(
            unreal.StaticMeshActor,
            unreal.Vector(0.0, 0.0, 20.0),
            unreal.Rotator(0.0, 0.0, 0.0),
        )
        if track_actor:
            track_actor.set_actor_label("ForgeRaceTrackMesh")
            track_actor.static_mesh_component.set_static_mesh(track_mesh)
    else:
        unreal.log_warning("GAMEFORGE AI: SM_ForgeRaceTrack not found in /Game/Meshes; spawning modular track waypoints.")

    checkpoint_class = unreal.load_class(None, "/Script/${mod}.ForgeRaceCheckpoint")
    race_manager_class = unreal.load_class(None, "/Script/${mod}.ForgeRaceManager")
    race_mgr = None
    if race_manager_class:
        race_mgr = actor_subsystem.spawn_actor_from_class(
            race_manager_class,
            unreal.Vector(0.0, 0.0, 120.0),
            unreal.Rotator(0.0, 0.0, 0.0),
        )
        if race_mgr:
            race_mgr.set_actor_label("ForgeRaceManager")

    checkpoint_count = 6
    track_radius_x = 6500.0
    track_radius_y = 4200.0
    for cp_idx in range(checkpoint_count):
        angle = (cp_idx / float(checkpoint_count)) * math.tau
        cx = math.cos(angle) * track_radius_x
        cy = math.sin(angle) * track_radius_y
        yaw_deg = math.degrees(angle) + 90.0
        if checkpoint_class:
            cp = actor_subsystem.spawn_actor_from_class(
                checkpoint_class,
                unreal.Vector(cx, cy, 120.0),
                unreal.Rotator(0.0, yaw_deg, 0.0),
            )
            if cp:
                cp.set_actor_label(f"ForgeCheckpoint_{cp_idx}")
                cp.set_editor_property("CheckpointIndex", cp_idx)
                cp.set_editor_property("bIsStartFinishGate", cp_idx == 0)

    vehicle_class = unreal.load_class(None, "/Script/${mod}.ForgeVehiclePawn")
    if vehicle_class:
        car = actor_subsystem.spawn_actor_from_class(
            vehicle_class,
            unreal.Vector(track_radius_x, -600.0, 140.0),
            unreal.Rotator(0.0, 90.0, 0.0),
        )
        if car:
            car.set_actor_label("PlayerRaceVehicle")
    unreal.log("GAMEFORGE_RACE_TRACK_READY")
`
    : ''
}
    level_subsystem.save_current_level()
    unreal.log("GAMEFORGE AI: MainWorld constructed and saved.")

if __name__ == "__main__":
    build_world()
`;

    const gddMd = `# ${mod} — Game Design Document (GDD)

- **Genre**: ${spec.genre}
- **Perspective**: ${spec.perspective}
- **Visual Style**: ${spec.visualStyle}
- **Original Language**: ${spec.detectedLanguage}

## Core Prompt
${spec.originalPrompt}

## Requirements Preserved
${spec.originalRequirements.map((r, i) => `${i + 1}. ${r}`).join('\n')}

## World & Environment
${spec.environments.map((e) => `- **${e.name}** (${e.scale}, ${e.biome}): ${e.features.join(', ')}`).join('\n')}

## Controls
- Movement: ${spec.controls.movement}
- Camera: ${spec.controls.camera}
- Actions: ${spec.controls.actions.join(', ')}

## Missions
${spec.missions.length > 0 ? spec.missions.map((m) => `- **${m.id} — ${m.title}**: ${m.description}`).join('\n') : '- Freeform sandbox exploration'}

## HUD & UI
- Elements: ${spec.ui.hudElements.join(', ')}
- Menus: ${spec.ui.menus.join(', ')}
- RTL Support: ${spec.ui.rtlSupport ? 'Enabled' : 'Standard LTR'}
`;

    const tddMd = `# ${mod} — Technical Design Document (TDD)

- **Target Engine**: Unreal Engine 5.4+ (compatible with newer 5.x via UnrealBuildTool upgrade)
- **Target Platform**: Windows 64-bit (\`Win64\`)
- **Primary Module**: \`${mod}\`
- **World Partition**: ${hasWorldPartition ? 'Enabled' : 'Disabled'}
- **Target FPS**: ${spec.performanceBudget.targetFps}

## Active C++ Subsystems
${spec.requiredSubsystems.map((s) => `- \`${s}\``).join('\n')}

## Plugins Required
${plugins.map((p) => `- \`${p.Name}\``).join('\n')}

## Build & Level Automation Commands (Windows UE5 Host)
\`\`\`powershell
UnrealBuildTool.exe ${mod}Editor Win64 Development -Project="...\\${mod}.uproject" -WaitMutex
UnrealEditor-Cmd.exe "...\\${mod}.uproject" -ExecutePythonScript="Content/Python/setup_world.py" -unattended -nopause -NullRHI
UnrealEditor-Cmd.exe "...\\${mod}.uproject" -ExecCmds="Automation RunTests ${mod}; Quit" -unattended -nopause -NullRHI
\`\`\`

## Honest Asset Note
Procedural Blender \`bpy\` scripts generate base geometric structures, vehicles, trees, and rocks. Photorealistic textures, rigged skeletal characters, and licensed audio require importing dedicated assets inside Unreal Engine 5.
`;

    return [
      {
        relativePath: `${mod}.uproject`,
        content: JSON.stringify(uproject, null, 2),
        category: 'uproject',
        system: 'Core',
      },
      {
        relativePath: `Source/${mod}.Target.cs`,
        content: targetCs,
        category: 'build_cs',
        system: 'Core',
      },
      {
        relativePath: `Source/${mod}Editor.Target.cs`,
        content: editorTargetCs,
        category: 'build_cs',
        system: 'Core',
      },
      {
        relativePath: `Source/${mod}/${mod}.Build.cs`,
        content: buildCs,
        category: 'build_cs',
        system: 'Core',
      },
      {
        relativePath: `Source/${mod}/${mod}.h`,
        content: moduleHeader,
        category: 'cpp_header',
        system: 'Core',
      },
      {
        relativePath: `Source/${mod}/${mod}.cpp`,
        content: moduleCpp,
        category: 'cpp_source',
        system: 'Core',
      },
      {
        relativePath: `Source/${mod}/Public/${mod}GameMode.h`,
        content: gameModeHeader,
        category: 'cpp_header',
        system: 'Core',
      },
      {
        relativePath: `Source/${mod}/Private/${mod}GameMode.cpp`,
        content: gameModeCpp,
        category: 'cpp_source',
        system: 'Core',
      },
      {
        relativePath: `Config/DefaultEngine.ini`,
        content: defaultEngineIni,
        category: 'config',
        system: 'Core',
      },
      {
        relativePath: `Config/DefaultGame.ini`,
        content: defaultGameIni,
        category: 'config',
        system: 'Core',
      },
      {
        relativePath: `Config/DefaultInput.ini`,
        content: defaultInputIni,
        category: 'config',
        system: 'Core',
      },
      {
        relativePath: `Config/DefaultEditor.ini`,
        content: `[/Script/UnrealEd.EditorLoadingSavingSettings]\nbAutoSaveEnable=True\n\n[/Script/PythonScriptPlugin.PythonScriptPluginSettings]\nbDeveloperMode=True\n`,
        category: 'config',
        system: 'Core',
      },
      {
        relativePath: `Content/Python/setup_world.py`,
        content: setupWorldPy,
        category: 'ue_python',
        system: 'Core',
      },
      {
        relativePath: `Content/Python/verify_level.py`,
        content: `"""
GAMEFORGE AI - Unreal Engine 5 Level & Actor Verification Script
Verifies MainWorld exists and contains required spawn/lighting actors.
Writes Saved/Logs/level_verification.json with honest results.
"""
import json
import os
import unreal

LEVEL_PATH = "/Game/Maps/MainWorld"

def verify_level():
    exists = unreal.EditorAssetLibrary.does_asset_exist(LEVEL_PATH)
    result = {
        "levelPath": LEVEL_PATH,
        "levelExists": bool(exists),
        "hasPlayerStart": False,
        "hasDirectionalLight": False,
        "hasSkyAtmosphere": False,
        "actorCount": 0,
        "importedMeshCount": 0,
    }
    if exists:
        level_sub = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
        level_sub.load_level(LEVEL_PATH)
        actor_sub = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
        actors = actor_sub.get_all_level_actors()
        result["actorCount"] = len(actors)
        for actor in actors:
            cls_name = actor.get_class().get_name()
            if cls_name == "PlayerStart":
                result["hasPlayerStart"] = True
            elif cls_name == "DirectionalLight":
                result["hasDirectionalLight"] = True
            elif cls_name == "SkyAtmosphere":
                result["hasSkyAtmosphere"] = True
    if unreal.EditorAssetLibrary.does_directory_exist("/Game/Meshes"):
        result["importedMeshCount"] = len(unreal.EditorAssetLibrary.list_assets("/Game/Meshes", recursive=True))

    out_dir = os.path.join(unreal.Paths.project_saved_dir(), "Logs")
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, "level_verification.json")
    with open(out_file, "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2)
    unreal.log(f"GAMEFORGE_LEVEL_VERIFY: {json.dumps(result)}")
    if not (result["levelExists"] and result["hasPlayerStart"]):
        unreal.log_error("GAMEFORGE AI: Level verification failed (missing level or PlayerStart).")

if __name__ == "__main__":
    verify_level()
`,
        category: 'ue_python',
        system: 'Core',
      },
      {
        relativePath: `docs/GDD.md`,
        content: gddMd,
        category: 'spec',
        system: 'Core',
      },
      {
        relativePath: `docs/TDD.md`,
        content: tddMd,
        category: 'spec',
        system: 'Core',
      },
    ];
  }
}
