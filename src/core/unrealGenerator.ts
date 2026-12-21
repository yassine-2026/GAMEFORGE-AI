import {
  buildTrackSpecConfig,
  buildVehicleTuningSpec,
  detectWeatherPresetFromPrompt,
  POLY_HAVEN_ATTRIBUTION,
  type SceneDirectorSelection,
  type WeatherLightingPreset,
} from './assetLibrary';
import type { GameSpecification, GeneratedProjectFile } from './types';

function generateUniqueProjectGuid32(): string {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    let seed = Date.now() ^ Math.floor(Math.random() * 0x7fffffff);
    for (let i = 0; i < 16; i += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      bytes[i] = (seed >>> ((i % 4) * 8)) & 0xff;
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}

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

export interface BaseProjectGenerationOptions {
  economyMode?: boolean;
  vramGb?: number;
  sceneDirection?: SceneDirectorSelection;
}

export class UnrealProjectGenerator {
  generateBaseProject(
    spec: GameSpecification,
    detectedUeVersion?: string | null,
    options?: BaseProjectGenerationOptions,
  ): GeneratedProjectFile[] {
    const mod = spec.projectName;
    const ueVer = resolveUeVersionSettings(detectedUeVersion);
    const hasVehicles = spec.requiredSubsystems.includes('Vehicle');
    const hasRacing = spec.requiredSubsystems.includes('RaceSystem');
    const isLowVram =
      typeof options?.vramGb === 'number' &&
      Number.isFinite(options.vramGb) &&
      options.vramGb > 0 &&
      options.vramGb < 6;
    const useNextGenRendering = !(Boolean(options?.economyMode) || isLowVram);
    const hasWorldPartition = spec.performanceBudget.worldPartition;
    const weatherPreset: WeatherLightingPreset =
      options?.sceneDirection?.weatherPreset ??
      detectWeatherPresetFromPrompt(spec.originalPrompt);
    const vehicleTuning =
      hasVehicles || hasRacing ? buildVehicleTuningSpec(spec, weatherPreset) : null;
    const trackSpec =
      hasRacing ? buildTrackSpecConfig(spec, weatherPreset) : null;

    const plugins: Array<{ Name: string; Enabled: boolean }> = [
      { Name: 'EnhancedInput', Enabled: true },
      { Name: 'PythonScriptPlugin', Enabled: true },
      { Name: 'EditorScriptingUtilities', Enabled: true },
      { Name: 'FunctionalTestingEditor', Enabled: true },
    ];

    if (hasVehicles) {
      plugins.push({ Name: 'ChaosVehiclesPlugin', Enabled: true });
      plugins.push({ Name: 'Niagara', Enabled: true });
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
            ...(hasVehicles ? ['ChaosVehicles', 'Niagara', 'Json'] : hasRacing ? ['Json'] : []),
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
      extraModules.push('"ChaosVehicles"', '"PhysicsCore"', '"Niagara"', '"Json"');
    } else if (hasRacing) {
      extraModules.push('"Json"');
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
r.AllowStaticLighting=${useNextGenRendering ? 'False' : 'True'}
r.DynamicGlobalIlluminationMethod=${useNextGenRendering ? '1' : '0'}
r.ReflectionMethod=${useNextGenRendering ? '1' : '2'}
r.Nanite=${useNextGenRendering ? '1' : '0'}
r.Shadow.Virtual.Enable=${useNextGenRendering ? '1' : '0'}
${useNextGenRendering ? 'r.DefaultBackBufferPixelFormat=4\n' : 'r.BloomQuality=2\nr.SkyAtmosphere.AerialPerspectiveLUT.FastApplyOnOpaque=1\n'}
[/Script/WorldPartitionEditor.WorldPartitionEditorSettings]
bEnableWorldPartition=${hasWorldPartition ? 'True' : 'False'}
`;

    const uniqueProjectGuid = generateUniqueProjectGuid32();
    const defaultGameIni = `[/Script/EngineSettings.GeneralProjectSettings]
ProjectID=${uniqueProjectGuid}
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

    const needsAiNav =
      spec.requiredSubsystems.includes('AI') ||
      spec.requiredSubsystems.includes('PoliceSystem');
    const needsNatureProps =
      spec.assets.some((a) => a.id === 'asset_nature_pack') ||
      spec.environments.some((e) =>
        e.features.some((f) => f.includes('Tree') || f.includes('Rock') || f.includes('Mountain')),
      );

    // Real Unreal Engine 5 Editor Python Script using UE 5.3+ Subsystem APIs
    const setupWorldPy = `"""
GAMEFORGE AI - Unreal Engine 5 World Setup Script
Executes inside UnrealEditor-Cmd.exe via PythonScriptPlugin.
Uses UE5 LevelEditorSubsystem, EditorActorSubsystem, UnrealEditorSubsystem, and EditorAssetLibrary APIs.
Supports weather lighting presets, Vault HDRI SkyLight, Clear Coat vehicle materials, spline racing tracks, and ISM scatter.
"""
import json
import math
import os
import unreal

LEVEL_PATH = "/Game/Maps/MainWorld"
WEATHER_PRESET = "${weatherPreset}"
IS_ECONOMY_LIGHTING = ${useNextGenRendering ? 'False' : 'True'}

WEATHER_SETTINGS = {
    "ClearDay": {"sun_pitch": -42.0, "sun_yaw": 32.0, "sun_intensity": 10.0, "sun_temp": 6200.0, "fog_density": 0.008},
    "GoldenHour": {"sun_pitch": -14.0, "sun_yaw": 58.0, "sun_intensity": 8.5, "sun_temp": 4100.0, "fog_density": 0.014},
    "Sunset": {"sun_pitch": -7.5, "sun_yaw": 74.0, "sun_intensity": 6.5, "sun_temp": 3200.0, "fog_density": 0.018},
    "NightCity": {"sun_pitch": -16.0, "sun_yaw": 120.0, "sun_intensity": 1.6, "sun_temp": 8200.0, "fog_density": 0.022},
    "RainFog": {"sun_pitch": -28.0, "sun_yaw": 40.0, "sun_intensity": 4.2, "sun_temp": 6800.0, "fog_density": 0.045},
    "DesertHeat": {"sun_pitch": -52.0, "sun_yaw": 22.0, "sun_intensity": 12.0, "sun_temp": 5200.0, "fog_density": 0.011},
}

def ensure_directory(path: str):
    if not unreal.EditorAssetLibrary.does_directory_exist(path):
        unreal.EditorAssetLibrary.make_directory(path)

def get_subsystems():
    level_sub_cls = getattr(unreal, "LevelEditorSubsystem", None)
    actor_sub_cls = getattr(unreal, "EditorActorSubsystem", None)
    if level_sub_cls is None or actor_sub_cls is None:
        raise RuntimeError("UE5 LevelEditorSubsystem or EditorActorSubsystem unavailable in this editor build.")
    return unreal.get_editor_subsystem(level_sub_cls), unreal.get_editor_subsystem(actor_sub_cls)

def try_spawn(actor_subsystem, actor_class, location, rotation, label: str):
    if actor_class is None:
        return None
    actor = actor_subsystem.spawn_actor_from_class(actor_class, location, rotation)
    if actor:
        actor.set_actor_label(label)
    return actor

def load_track_spec():
    track_path = os.path.join(unreal.Paths.project_config_dir(), "TrackSpec.json")
    if os.path.isfile(track_path):
        try:
            with open(track_path, "r", encoding="utf-8") as fh:
                return json.load(fh)
        except Exception:
            pass
    return None

def setup_clearcoat_car_paint():
    ensure_directory("/Game/Materials")
    mat_path = "/Game/Materials/M_ForgeCarPaint_ClearCoat"
    if unreal.EditorAssetLibrary.does_asset_exist(mat_path):
        return unreal.EditorAssetLibrary.load_asset(mat_path)
    mat_factory_cls = getattr(unreal, "MaterialFactoryNew", None)
    if mat_factory_cls is None:
        return None
    try:
        asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
        mat = asset_tools.create_asset("M_ForgeCarPaint_ClearCoat", "/Game/Materials", None, mat_factory_cls())
        if mat is not None:
            shading_enum = getattr(unreal, "MaterialShadingModel", None)
            if shading_enum is not None and hasattr(shading_enum, "MSM_CLEAR_COAT"):
                mat.set_editor_property("shading_model", shading_enum.MSM_CLEAR_COAT)
            unreal.EditorAssetLibrary.save_asset(mat_path, only_if_is_dirty=False)
            return mat
    except Exception as exc:
        unreal.log_warning(f"GAMEFORGE AI: Clear Coat car paint setup skipped ({exc}).")
    return None

def build_world():
    ensure_directory("/Game/Maps")
    ensure_directory("/Game/Meshes")
    ensure_directory("/Game/Materials")
    ensure_directory("/Game/Textures")
    ensure_directory("/Game/HDRI")

    level_subsystem, actor_subsystem = get_subsystems()
    created = level_subsystem.new_level(LEVEL_PATH)
    if not created and unreal.EditorAssetLibrary.does_asset_exist(LEVEL_PATH):
        level_subsystem.load_level(LEVEL_PATH)

    # Assign GlobalDefaultGameMode in WorldSettings for the generated level
    try:
        editor_world = None
        unreal_ed_cls = getattr(unreal, "UnrealEditorSubsystem", None)
        if unreal_ed_cls is not None:
            unreal_ed_sub = unreal.get_editor_subsystem(unreal_ed_cls)
            if unreal_ed_sub is not None and hasattr(unreal_ed_sub, "get_editor_world"):
                editor_world = unreal_ed_sub.get_editor_world()
        if editor_world is not None and hasattr(editor_world, "get_world_settings"):
            world_settings = editor_world.get_world_settings()
            game_mode_cls = unreal.load_class(None, "/Script/${mod}.${mod}GameMode")
            if world_settings is not None and game_mode_cls is not None:
                world_settings.set_editor_property("default_game_mode", game_mode_cls)
    except Exception as exc:
        unreal.log_warning(f"GAMEFORGE AI: WorldSettings default_game_mode assignment skipped ({exc}).")

    # Spawn solid ground floor plane (top face aligned at z=0.0 directly below PlayerStart)
    floor = try_spawn(
        actor_subsystem,
        unreal.StaticMeshActor,
        unreal.Vector(0.0, 0.0, -50.0),
        unreal.Rotator(0.0, 0.0, 0.0),
        "ForgeGroundPlane",
    )
    if floor and getattr(floor, "static_mesh_component", None):
        cube_mesh = unreal.EditorAssetLibrary.load_asset("/Engine/BasicShapes/Cube.Cube")
        if cube_mesh:
            floor.static_mesh_component.set_static_mesh(cube_mesh)
        floor.static_mesh_component.set_collision_profile_name("BlockAll")
        collision_enum = getattr(unreal, "CollisionEnabled", None)
        if collision_enum is not None and hasattr(floor.static_mesh_component, "set_collision_enabled"):
            floor.static_mesh_component.set_collision_enabled(collision_enum.QUERY_AND_PHYSICS)
        floor.set_actor_scale3d(unreal.Vector(${spec.environments[0]?.scale === 'open_world' ? '400.0, 400.0, 1.0' : '140.0, 140.0, 1.0'}))

    # Physical sky/lighting calibrated to weather preset (ClearDay / GoldenHour / Sunset / NightCity / RainFog / DesertHeat)
    w_cfg = WEATHER_SETTINGS.get(WEATHER_PRESET, WEATHER_SETTINGS["ClearDay"])
    sun = try_spawn(
        actor_subsystem,
        unreal.DirectionalLight,
        unreal.Vector(0.0, 0.0, 1200.0),
        unreal.Rotator(w_cfg["sun_pitch"], w_cfg["sun_yaw"], 0.0),
        "ForgeDirectionalSun",
    )
    if sun and getattr(sun, "light_component", None):
        try:
            sun.light_component.set_mobility(unreal.ComponentMobility.MOVABLE)
            sun.light_component.set_intensity(w_cfg["sun_intensity"] * (1.15 if IS_ECONOMY_LIGHTING else 1.0))
            if hasattr(sun.light_component, "set_temperature"):
                sun.light_component.set_temperature(w_cfg["sun_temp"])
            if hasattr(sun.light_component, "set_atmosphere_sun_light"):
                sun.light_component.set_atmosphere_sun_light(True)
        except Exception:
            pass

    try_spawn(
        actor_subsystem,
        getattr(unreal, "SkyAtmosphere", None),
        unreal.Vector(0.0, 0.0, 0.0),
        unreal.Rotator(0.0, 0.0, 0.0),
        "ForgeSkyAtmosphere",
    )

    sky_light = try_spawn(
        actor_subsystem,
        unreal.SkyLight if hasattr(unreal, "SkyLight") else None,
        unreal.Vector(0.0, 0.0, 800.0),
        unreal.Rotator(0.0, 0.0, 0.0),
        "ForgeSkyLight",
    )
    if sky_light and getattr(sky_light, "light_component", None):
        try:
            sky_light.light_component.set_mobility(unreal.ComponentMobility.MOVABLE)
            hdri_assets = unreal.EditorAssetLibrary.list_assets("/Game/HDRI", recursive=True) if unreal.EditorAssetLibrary.does_directory_exist("/Game/HDRI") else []
            cubemap_loaded = unreal.EditorAssetLibrary.load_asset(hdri_assets[0]) if hdri_assets else None
            sky_src_enum = getattr(unreal, "SkyLightSourceType", None)
            if cubemap_loaded is not None and sky_src_enum is not None and hasattr(sky_src_enum, "SLS_SPECIFIED_CUBEMAP"):
                sky_light.light_component.set_editor_property("source_type", sky_src_enum.SLS_SPECIFIED_CUBEMAP)
                sky_light.light_component.set_editor_property("cubemap", cubemap_loaded)
            else:
                sky_light.light_component.set_editor_property("real_time_capture", True)
            if IS_ECONOMY_LIGHTING and hasattr(sky_light.light_component, "set_intensity"):
                sky_light.light_component.set_intensity(1.35)
            if hasattr(sky_light.light_component, "recapture_sky"):
                sky_light.light_component.recapture_sky()
        except Exception:
            pass

    try:
        cloud_cls = getattr(unreal, "VolumetricCloud", None)
        if cloud_cls is not None and not IS_ECONOMY_LIGHTING:
            try_spawn(
                actor_subsystem,
                cloud_cls,
                unreal.Vector(0.0, 0.0, 0.0),
                unreal.Rotator(0.0, 0.0, 0.0),
                "ForgeVolumetricCloud",
            )
    except Exception as exc:
        unreal.log_warning(f"GAMEFORGE AI: VolumetricCloud optional spawn skipped ({exc}).")

    pp_volume = try_spawn(
        actor_subsystem,
        unreal.PostProcessVolume if hasattr(unreal, "PostProcessVolume") else None,
        unreal.Vector(0.0, 0.0, 0.0),
        unreal.Rotator(0.0, 0.0, 0.0),
        "ForgePostProcessVolume",
    )
    if pp_volume:
        try:
            pp_volume.set_editor_property("unbound", True)
            settings = pp_volume.get_editor_property("settings")
            if settings:
                settings.set_editor_property("override_auto_exposure_min_brightness", True)
                settings.set_editor_property("override_auto_exposure_max_brightness", True)
                settings.set_editor_property("auto_exposure_min_brightness", 0.30 if IS_ECONOMY_LIGHTING else 0.22)
                settings.set_editor_property("auto_exposure_max_brightness", 1.8 if IS_ECONOMY_LIGHTING else 2.2)
                if hasattr(settings, "override_film_slope"):
                    settings.set_editor_property("override_film_slope", True)
                    settings.set_editor_property("film_slope", 0.88)
                ${
                  hasRacing
                    ? `if hasattr(settings, "override_motion_blur_amount"):
                    settings.set_editor_property("override_motion_blur_amount", True)
                    settings.set_editor_property("motion_blur_amount", 0.35)
                if hasattr(settings, "override_bloom_intensity"):
                    settings.set_editor_property("override_bloom_intensity", True)
                    settings.set_editor_property("bloom_intensity", 0.65)`
                    : ''
                }
                pp_volume.set_editor_property("settings", settings)
        except Exception:
            pass

    ${hasVehicles ? 'setup_clearcoat_car_paint()' : ''}

    # Spawn PlayerStart at clear open elevation above ForgeGroundPlane
    try_spawn(
        actor_subsystem,
        unreal.PlayerStart,
        unreal.Vector(0.0, 0.0, 160.0),
        unreal.Rotator(0.0, 0.0, 0.0),
        "ForgePlayerStart",
    )

${
  needsAiNav
    ? `    # Spawn NavMeshBoundsVolume for AI navigation pathfinding
    nav_cls = getattr(unreal, "NavMeshBoundsVolume", None)
    nav_vol = try_spawn(
        actor_subsystem,
        nav_cls,
        unreal.Vector(0.0, 0.0, 200.0),
        unreal.Rotator(0.0, 0.0, 0.0),
        "ForgeNavMeshBoundsVolume",
    )
    if nav_vol:
        nav_vol.set_actor_scale3d(unreal.Vector(${spec.environments[0]?.scale === 'open_world' ? '360.0, 360.0, 24.0' : '120.0, 120.0, 16.0'}))
`
    : ''
}
${
  spec.environments.some((e) => e.biome.includes('Urban'))
    ? `    # Construct modular urban block layout (prefer imported Vault/Blender FBX mesh)
    city_mesh = (
        unreal.EditorAssetLibrary.load_asset("/Game/Vault/SM_CityTowerBase.SM_CityTowerBase")
        or unreal.EditorAssetLibrary.load_asset("/Game/Meshes/SM_CityTowerBase.SM_CityTowerBase")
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
  needsNatureProps
    ? `    # Procedural / ISM scatter for trees & boulders respecting road clearance radius
    tree_mesh = unreal.EditorAssetLibrary.load_asset("/Game/Meshes/SM_ForgePineTree.SM_ForgePineTree")
    boulder_mesh = unreal.EditorAssetLibrary.load_asset("/Game/Meshes/SM_ForgeBoulder.SM_ForgeBoulder")
    track_spec = load_track_spec()
    clearance_cm = float(track_spec.get("roadsideClearanceCm", 1400.0)) if track_spec else 1400.0
    ism_holder = try_spawn(actor_subsystem, unreal.Actor, unreal.Vector(0.0, 0.0, 0.0), unreal.Rotator(0.0, 0.0, 0.0), "ForgeRoadsideScatter")
    ism_comp = None
    ism_cls = getattr(unreal, "InstancedStaticMeshComponent", None)
    if ism_holder and ism_cls is not None and tree_mesh is not None:
        try:
            ism_comp = ism_holder.add_component_by_class(ism_cls, False, unreal.Transform(), False)
            if ism_comp:
                ism_comp.set_static_mesh(tree_mesh)
        except Exception:
            ism_comp = None
    for n_idx in range(24):
        n_angle = (n_idx / 24.0) * math.tau
        n_radius = 4800.0 + clearance_cm + (n_idx % 4) * 950.0
        nx = math.cos(n_angle) * n_radius
        ny = math.sin(n_angle) * n_radius
        if ism_comp is not None:
            t_scale = 0.9 + (n_idx % 3) * 0.2
            ism_comp.add_instance(
                unreal.Transform(unreal.Vector(nx, ny, 0.0), unreal.Rotator(0.0, (n_idx * 47.0) % 360.0, 0.0), unreal.Vector(t_scale, t_scale, t_scale)),
                True,
            )
        elif tree_mesh:
            t_actor = try_spawn(
                actor_subsystem,
                unreal.StaticMeshActor,
                unreal.Vector(nx, ny, 0.0),
                unreal.Rotator(0.0, (n_idx * 47.0) % 360.0, 0.0),
                f"ForgePineTree_{n_idx}",
            )
            if t_actor:
                t_actor.static_mesh_component.set_static_mesh(tree_mesh)
        if boulder_mesh and n_idx % 3 == 0:
            b_actor = try_spawn(
                actor_subsystem,
                unreal.StaticMeshActor,
                unreal.Vector(nx * 0.88, ny * 0.88, 0.0),
                unreal.Rotator(0.0, (n_idx * 73.0) % 360.0, 0.0),
                f"ForgeBoulder_{n_idx}",
            )
            if b_actor:
                b_actor.static_mesh_component.set_static_mesh(boulder_mesh)
`
    : ''
}
${
  spec.environments.some((e) => e.features.includes('ProceduralMountains'))
    ? `    # Procedural mountain ridge perimeter
    cone_mesh = unreal.EditorAssetLibrary.load_asset("/Engine/BasicShapes/Cone.Cone")
    for m_idx in range(12):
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
    # Volumetric Exponential Height Fog tuned by weather preset
    fog_cls = getattr(unreal, "ExponentialHeightFog", None)
    if fog_cls is not None:
        fog = actor_subsystem.spawn_actor_from_class(
            fog_cls,
            unreal.Vector(0.0, 0.0, 200.0),
            unreal.Rotator(0.0, 0.0, 0.0),
        )
        if fog:
            fog.set_actor_label("ForgeHeightFog")
            try:
                fog_comp = getattr(fog, "component", None)
                if fog_comp is not None:
                    fog_comp.set_editor_property("fog_density", w_cfg["fog_density"])
                    fog_comp.set_editor_property("volumetric_fog", not IS_ECONOMY_LIGHTING)
            except Exception:
                pass
${
  hasRacing
    ? `    # Spawn AForgeTrackSpline circuit, start/finish gate, ordered checkpoints, and player Chaos vehicle on grid
    spline_track_cls = unreal.load_class(None, "/Script/${mod}.ForgeTrackSpline")
    if spline_track_cls:
        spline_actor = actor_subsystem.spawn_actor_from_class(
            spline_track_cls,
            unreal.Vector(0.0, 0.0, 0.0),
            unreal.Rotator(0.0, 0.0, 0.0),
        )
        if spline_actor:
            spline_actor.set_actor_label("ForgeTrackSpline")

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

    checkpoint_class = unreal.load_class(None, "/Script/${mod}.ForgeRaceCheckpoint")
    race_manager_class = unreal.load_class(None, "/Script/${mod}.ForgeRaceManager")
    if race_manager_class:
        race_mgr = actor_subsystem.spawn_actor_from_class(
            race_manager_class,
            unreal.Vector(0.0, 0.0, 120.0),
            unreal.Rotator(0.0, 0.0, 0.0),
        )
        if race_mgr:
            race_mgr.set_actor_label("ForgeRaceManager")

    track_spec = load_track_spec()
    track_points = track_spec.get("points", []) if track_spec else []
    checkpoint_count = int(track_spec.get("checkpointCount", 6)) if track_spec else 6
    track_radius_x = float(track_spec.get("radiusXCm", 6500.0)) if track_spec else 6500.0
    track_radius_y = float(track_spec.get("radiusYCm", 4200.0)) if track_spec else 4200.0
    for cp_idx in range(checkpoint_count):
        if len(track_points) >= checkpoint_count:
            pt = track_points[(cp_idx * len(track_points)) // checkpoint_count]
            cx, cy, cz = float(pt["x"]), float(pt["y"]), float(pt.get("z", 25.0)) + 100.0
            yaw_deg = math.degrees(math.atan2(cy, cx)) + 90.0
        else:
            angle = (cp_idx / float(checkpoint_count)) * math.tau
            cx = math.cos(angle) * track_radius_x
            cy = math.sin(angle) * track_radius_y
            cz = 120.0
            yaw_deg = math.degrees(angle) + 90.0
        if checkpoint_class:
            cp = actor_subsystem.spawn_actor_from_class(
                checkpoint_class,
                unreal.Vector(cx, cy, cz),
                unreal.Rotator(0.0, yaw_deg, 0.0),
            )
            if cp:
                cp.set_actor_label(f"ForgeCheckpoint_{cp_idx}")
                cp.set_editor_property("CheckpointIndex", cp_idx)
                cp.set_editor_property("bIsStartFinishGate", cp_idx == 0)

    vehicle_class = unreal.load_class(None, "/Script/${mod}.ForgeVehiclePawn")
    if vehicle_class:
        spawn_x = float(track_points[0]["x"]) if track_points else track_radius_x
        spawn_y = float(track_points[0]["y"]) if track_points else -600.0
        car = actor_subsystem.spawn_actor_from_class(
            vehicle_class,
            unreal.Vector(spawn_x, spawn_y, 140.0),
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
Verifies MainWorld exists and contains required spawn, lighting, ground floor collision, sky, post-process, navmesh, and racing spline actors.
Writes Saved/Logs/level_verification.json with honest results and exits non-zero if critical actors or collisions fail.
"""
import json
import os
import sys
import unreal

LEVEL_PATH = "/Game/Maps/MainWorld"
REQUIRES_NAVMESH = ${needsAiNav ? 'True' : 'False'}
REQUIRES_TRACK_SPLINE = ${hasRacing ? 'True' : 'False'}

def verify_level():
    exists = unreal.EditorAssetLibrary.does_asset_exist(LEVEL_PATH)
    result = {
        "levelPath": LEVEL_PATH,
        "levelExists": bool(exists),
        "hasPlayerStart": False,
        "hasDirectionalLight": False,
        "hasSkyAtmosphere": False,
        "hasSkyLight": False,
        "hasPostProcess": False,
        "hasGroundFloor": False,
        "groundHasBlockingCollision": False,
        "groundUnderPlayerStart": False,
        "hasNavMesh": not REQUIRES_NAVMESH,
        "hasTrackSpline": not REQUIRES_TRACK_SPLINE,
        "actorCount": 0,
        "importedMeshCount": 0,
    }
    player_start_loc = None
    ground_actor = None

    if exists:
        level_sub_cls = getattr(unreal, "LevelEditorSubsystem", None)
        actor_sub_cls = getattr(unreal, "EditorActorSubsystem", None)
        if level_sub_cls is None or actor_sub_cls is None:
            unreal.log_error("GAMEFORGE AI: Required UE5 subsystems missing for level verification.")
            sys.exit(1)
        level_sub = unreal.get_editor_subsystem(level_sub_cls)
        level_sub.load_level(LEVEL_PATH)
        actor_sub = unreal.get_editor_subsystem(actor_sub_cls)
        actors = actor_sub.get_all_level_actors()
        result["actorCount"] = len(actors)
        for actor in actors:
            cls_name = actor.get_class().get_name()
            label = actor.get_actor_label()
            if cls_name == "PlayerStart":
                result["hasPlayerStart"] = True
                player_start_loc = actor.get_actor_location()
            elif cls_name == "DirectionalLight":
                result["hasDirectionalLight"] = True
            elif cls_name == "SkyAtmosphere":
                result["hasSkyAtmosphere"] = True
            elif cls_name == "SkyLight":
                result["hasSkyLight"] = True
            elif cls_name == "PostProcessVolume":
                result["hasPostProcess"] = True
            elif cls_name == "NavMeshBoundsVolume":
                result["hasNavMesh"] = True
            elif cls_name == "ForgeTrackSpline" or label == "ForgeTrackSpline":
                result["hasTrackSpline"] = True
            elif label == "ForgeGroundPlane":
                result["hasGroundFloor"] = True
                ground_actor = actor

    if ground_actor is not None:
        sm_comp = getattr(ground_actor, "static_mesh_component", None)
        if sm_comp is not None:
            profile_name = str(sm_comp.get_collision_profile_name()) if hasattr(sm_comp, "get_collision_profile_name") else "BlockAll"
            col_enabled = sm_comp.get_collision_enabled() if hasattr(sm_comp, "get_collision_enabled") else None
            no_col_enum = getattr(getattr(unreal, "CollisionEnabled", None), "NO_COLLISION", None)
            has_blocking = (profile_name.lower() != "nocollision") and (no_col_enum is None or col_enabled != no_col_enum)
            result["groundHasBlockingCollision"] = bool(has_blocking)
        if player_start_loc is not None:
            g_loc = ground_actor.get_actor_location()
            g_scale = ground_actor.get_actor_scale3d()
            half_x = abs(float(g_scale.x)) * 50.0
            half_y = abs(float(g_scale.y)) * 50.0
            within_xy = abs(float(player_start_loc.x) - float(g_loc.x)) <= half_x and abs(float(player_start_loc.y) - float(g_loc.y)) <= half_y
            below_ps = float(g_loc.z) <= float(player_start_loc.z)
            result["groundUnderPlayerStart"] = bool(within_xy and below_ps)

    mesh_count = 0
    if unreal.EditorAssetLibrary.does_directory_exist("/Game/Meshes"):
        mesh_count += len(unreal.EditorAssetLibrary.list_assets("/Game/Meshes", recursive=True))
    if unreal.EditorAssetLibrary.does_directory_exist("/Game/Vault"):
        mesh_count += len(unreal.EditorAssetLibrary.list_assets("/Game/Vault", recursive=True))
    result["importedMeshCount"] = mesh_count

    out_dir = os.path.join(unreal.Paths.project_saved_dir(), "Logs")
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, "level_verification.json")
    with open(out_file, "w", encoding="utf-8") as fh:
        json.dump(result, fh, indent=2)
    unreal.log(f"GAMEFORGE_LEVEL_VERIFY: {json.dumps(result)}")

    critical_ok = (
        result["levelExists"]
        and result["hasPlayerStart"]
        and result["hasDirectionalLight"]
        and result["hasSkyLight"]
        and result["hasPostProcess"]
        and result["hasGroundFloor"]
        and result["groundHasBlockingCollision"]
        and result["groundUnderPlayerStart"]
        and result["hasNavMesh"]
        and result["hasTrackSpline"]
    )
    if not critical_ok:
        unreal.log_error("GAMEFORGE AI: Level verification failed (missing required world/lighting/ground-collision/spawn/navmesh/track checks).")
        sys.exit(1)

if __name__ == "__main__":
    verify_level()
`,
        category: 'ue_python',
        system: 'Core',
      },
      {
        relativePath: `Config/SceneDirectorSpec.json`,
        content: JSON.stringify(
          {
            schemaVersion: '1.0',
            weatherPreset,
            assetSourceMode: options?.sceneDirection?.assetSourceMode ?? 'procedural_fallback',
            attribution: options?.sceneDirection?.attribution ?? POLY_HAVEN_ATTRIBUTION,
            vehicleAssetPath: options?.sceneDirection?.vehicleAsset?.absolutePath ?? null,
            hdriAssetPath: options?.sceneDirection?.hdriAsset?.absolutePath ?? null,
            trackTextures: options?.sceneDirection?.trackTextureSet ?? null,
            terrainTextures: options?.sceneDirection?.terrainTextureSet ?? null,
            environmentAssetPaths: (options?.sceneDirection?.environmentAssets ?? []).map((a) => a.absolutePath),
            roadsidePropPaths: (options?.sceneDirection?.roadsidePropAssets ?? []).map((a) => a.absolutePath),
          },
          null,
          2,
        ),
        category: 'config',
        system: 'Core',
      },
      ...(vehicleTuning
        ? [
            {
              relativePath: `Config/VehicleTuning.json`,
              content: JSON.stringify(vehicleTuning, null, 2),
              category: 'config' as const,
              system: 'Vehicle' as const,
            },
          ]
        : []),
      ...(trackSpec
        ? [
            {
              relativePath: `Config/TrackSpec.json`,
              content: JSON.stringify(trackSpec, null, 2),
              category: 'config' as const,
              system: 'RaceSystem' as const,
            },
          ]
        : []),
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
