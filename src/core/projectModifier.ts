import { AIModelManager, matchOllamaModel } from './aiModelManager';
import {
  buildTrackSpecConfig,
  buildVehicleTuningSpec,
  detectVehicleArchetypeFromPrompt,
  detectWeatherPresetFromPrompt,
  type TrackSpecConfig,
  type VehicleTuningPreset,
  type WeatherLightingPreset,
} from './assetLibrary';
import { syncBuildCsDependencies } from './codeGenerator';
import { PromptUnderstandingEngine } from './promptEngine';
import type {
  AICallRecord,
  GameSpecification,
  GeneratedProjectFile,
} from './types';

function detectPaintColorOverride(prompt: string): [number, number, number] | null {
  const lower = prompt.toLowerCase();
  if (/(red|crimson|scarlet|أحمر|حمراء|rouge)/i.test(lower)) return [0.82, 0.06, 0.08];
  if (/(blue|cobalt|azure|أزرق|زرقاء|bleu)/i.test(lower)) return [0.05, 0.28, 0.82];
  if (/(emerald|green|neon green|أخضر|خضراء|vert)/i.test(lower)) return [0.06, 0.68, 0.24];
  if (/(gold|yellow|amber|ذهبي|أصفر|or|jaune)/i.test(lower)) return [0.88, 0.64, 0.06];
  if (/(black|matte black|obsidian|أسود|سوداء|noir)/i.test(lower)) return [0.04, 0.04, 0.05];
  if (/(white|pearl|silver|أبيض|بيضاء|فضي|blanc)/i.test(lower)) return [0.86, 0.88, 0.91];
  if (/(orange|sunset orange|برتقالي|orange)/i.test(lower)) return [0.9, 0.34, 0.04];
  return null;
}

function hasExplicitWeatherKeyword(prompt: string): boolean {
  return /(rain|storm|wet|fog|mist|overcast|night|midnight|neon|cyberpunk|sunset|dusk|twilight|golden hour|sunrise|dawn|desert|sand|dune|clear day|sunny|مطر|ضباب|ليل|نيون|غروب|شروق|صحراء|نهار|pluie|nuit|soleil)/i.test(
    prompt,
  );
}

function hasExplicitVehicleArchetypeKeyword(prompt: string): boolean {
  return /(police|interceptor|cop|hypercar|supercar|formula|ferrari|lamborghini|drift|touge|rally|offroad|off-road|buggy|شرطة|خارقة|فائقة|انجراف|درفت|ترابي|جبلية)/i.test(
    prompt,
  );
}

export interface ProjectModificationOutcome {
  specification: GameSpecification;
  files: GeneratedProjectFile[];
  aiCalls: AICallRecord[];
  changedFiles: string[];
  summary: string;
}

export async function applyModificationPromptToProject(params: {
  specification: GameSpecification;
  files: GeneratedProjectFile[];
  modificationPrompt: string;
  modelManager?: AIModelManager;
  coderModelTag?: string;
  enforceSequentialSwap?: boolean;
  signal?: AbortSignal;
}): Promise<ProjectModificationOutcome> {
  const modPrompt = params.modificationPrompt.trim();
  if (modPrompt.length < 4) {
    throw new Error('Modification prompt must contain at least 4 characters.');
  }

  const promptEngine = new PromptUnderstandingEngine();
  const deltaSpec = promptEngine.extractDeterministicSpecification(modPrompt);

  // Preserve all existing subsystems and requirements while adding newly requested ones
  const mergedSubsystems = Array.from(
    new Set([...params.specification.requiredSubsystems, ...deltaSpec.requiredSubsystems]),
  );
  const mergedRequirements = Array.from(
    new Set([...params.specification.originalRequirements, ...deltaSpec.originalRequirements]),
  );

  const updatedSpec: GameSpecification = {
    ...params.specification,
    originalPrompt: `${params.specification.originalPrompt}\n[Modification]: ${modPrompt}`,
    originalRequirements: mergedRequirements,
    requiredSubsystems: mergedSubsystems,
    audio: {
      ...params.specification.audio,
      sfxEvents: Array.from(
        new Set([...params.specification.audio.sfxEvents, ...deltaSpec.audio.sfxEvents]),
      ),
    },
    ui: {
      ...params.specification.ui,
      hudElements: Array.from(
        new Set([...params.specification.ui.hudElements, ...deltaSpec.ui.hudElements]),
      ),
    },
  };

  let workingFiles = params.files.map((f) => ({ ...f }));
  const changedFiles: string[] = [];
  const aiCalls: AICallRecord[] = [];
  const notes: string[] = [];

  // 1. Update Config/SceneDirectorSpec.json if present
  let nextWeather: WeatherLightingPreset = detectWeatherPresetFromPrompt(updatedSpec.originalPrompt);
  const sceneIdx = workingFiles.findIndex((f) => f.relativePath === 'Config/SceneDirectorSpec.json');
  if (sceneIdx >= 0) {
    try {
      const parsed = JSON.parse(workingFiles[sceneIdx].content) as Record<string, unknown>;
      if (hasExplicitWeatherKeyword(modPrompt)) {
        nextWeather = detectWeatherPresetFromPrompt(modPrompt);
      } else if (typeof parsed.weatherPreset === 'string') {
        nextWeather = parsed.weatherPreset as WeatherLightingPreset;
      }
      parsed.weatherPreset = nextWeather;
      parsed.lastModifiedAt = new Date().toISOString();
      parsed.lastModificationPrompt = modPrompt;
      workingFiles[sceneIdx] = {
        ...workingFiles[sceneIdx],
        content: JSON.stringify(parsed, null, 2),
      };
      changedFiles.push('Config/SceneDirectorSpec.json');
      notes.push(`Weather=${nextWeather}`);
    } catch {
      // Preserve file if non-JSON
    }
  }

  // 2. Update Config/VehicleTuning.json cleanly
  const vehicleIdx = workingFiles.findIndex((f) => f.relativePath === 'Config/VehicleTuning.json');
  if (vehicleIdx >= 0) {
    let tuning: VehicleTuningPreset;
    try {
      tuning = JSON.parse(workingFiles[vehicleIdx].content) as VehicleTuningPreset;
    } catch {
      tuning = buildVehicleTuningSpec(updatedSpec, nextWeather);
    }

    if (hasExplicitVehicleArchetypeKeyword(modPrompt)) {
      const targetArchetype = detectVehicleArchetypeFromPrompt(modPrompt);
      const basePreset = buildVehicleTuningSpec(
        { ...updatedSpec, originalPrompt: modPrompt },
        nextWeather,
      );
      tuning = {
        ...basePreset,
        archetype: targetArchetype,
      };
      notes.push(`Vehicle=${tuning.displayName}`);
    }

    if (/(faster|speed|turbo|nitro|boost|top speed|أسرع|سرعة|توربو|نيترو|plus rapide)/i.test(modPrompt)) {
      tuning.maxTorqueNm = Math.min(1800, Math.round(tuning.maxTorqueNm * 1.18));
      tuning.maxSpeedFovDeg = Math.min(118, tuning.maxSpeedFovDeg + 4);
      tuning.fovScaleMaxSpeedKmh = Math.min(420, tuning.fovScaleMaxSpeedKmh + 35);
      notes.push(`Torque=${tuning.maxTorqueNm}Nm`);
    }
    if (/(drift|slide|slip|درفت|انجراف|تفحيط|glisse)/i.test(modPrompt)) {
      tuning.driftLateralSlipFactor = Number(
        Math.max(0.28, tuning.driftLateralSlipFactor - 0.14).toFixed(2),
      );
      tuning.tireFriction = Number(Math.max(1.35, tuning.tireFriction - 0.2).toFixed(2));
      notes.push('DriftTuning=ON');
    }
    if (/(grip|traction|downforce|تماسك|ثبات|adhérence)/i.test(modPrompt)) {
      tuning.tireFriction = Number(Math.min(2.8, tuning.tireFriction + 0.22).toFixed(2));
      tuning.downforceFactor = Number(Math.min(3.5, tuning.downforceFactor + 0.35).toFixed(2));
      notes.push('GripTuning=HIGH');
    }
    if (nextWeather === 'RainFog') {
      tuning.tireFriction = Number(Math.min(tuning.tireFriction, 1.85).toFixed(2));
    }

    const paint = detectPaintColorOverride(modPrompt);
    if (paint) {
      tuning.clearCoatPaintColor = paint;
      notes.push('PaintColor=UPDATED');
    }

    workingFiles[vehicleIdx] = {
      ...workingFiles[vehicleIdx],
      content: JSON.stringify(tuning, null, 2),
    };
    changedFiles.push('Config/VehicleTuning.json');
  }

  // 3. Update Config/TrackSpec.json if lap/road width/weather changed
  const trackIdx = workingFiles.findIndex((f) => f.relativePath === 'Config/TrackSpec.json');
  if (trackIdx >= 0) {
    let track: TrackSpecConfig;
    try {
      track = JSON.parse(workingFiles[trackIdx].content) as TrackSpecConfig;
    } catch {
      track = buildTrackSpecConfig(updatedSpec, nextWeather);
    }
    track.weatherPreset = nextWeather;

    const lapMatch = modPrompt.match(/(\d+)\s*(?:laps?|لفات|لفة|tours?)/i);
    if (lapMatch) {
      const laps = Math.min(25, Math.max(1, Number(lapMatch[1])));
      track.totalLaps = laps;
      notes.push(`Laps=${laps}`);
    }
    if (/(wider|wide track|أوسع|عريض|plus large)/i.test(modPrompt)) {
      track.roadWidthCm = Math.min(2400, track.roadWidthCm + 300);
      notes.push(`RoadWidth=${track.roadWidthCm}cm`);
    }
    workingFiles[trackIdx] = {
      ...workingFiles[trackIdx],
      content: JSON.stringify(track, null, 2),
    };
    changedFiles.push('Config/TrackSpec.json');
  }

  // 4. Update Content/Python/setup_world.py weather preset literal when weather changed
  const worldIdx = workingFiles.findIndex((f) => f.relativePath === 'Content/Python/setup_world.py');
  if (worldIdx >= 0 && hasExplicitWeatherKeyword(modPrompt)) {
    const updatedPy = workingFiles[worldIdx].content.replace(
      /WEATHER_PRESET\s*=\s*["'][A-Za-z0-9_]+["']/,
      `WEATHER_PRESET = "${nextWeather}"`,
    );
    if (updatedPy !== workingFiles[worldIdx].content) {
      workingFiles[worldIdx] = {
        ...workingFiles[worldIdx],
        content: updatedPy,
      };
      changedFiles.push('Content/Python/setup_world.py');
    }
  }

  // 5. Real local Qwen2.5-Coder C++ gameplay extension patch (never overwrites with stubs)
  const extHeaderRel = `Source/${updatedSpec.projectName}/Public/ForgePromptExtension.h`;
  const extCppRel = `Source/${updatedSpec.projectName}/Private/ForgePromptExtension.cpp`;
  const headerIdx = workingFiles.findIndex((f) => f.relativePath === extHeaderRel);
  const cppIdx = workingFiles.findIndex((f) => f.relativePath === extCppRel);
  const apiMacro = `${updatedSpec.projectName.toUpperCase()}_API`;

  if (params.modelManager && params.coderModelTag) {
    const t0 = Date.now();
    const status = await params.modelManager.checkStatus(params.signal);
    const match = matchOllamaModel(status.installedModels, params.coderModelTag, status.modelDetails);
    if (!status.running || !match.installed) {
      aiCalls.push({
        id: `ai_mod_${Date.now()}`,
        role: 'coder',
        modelTag: params.coderModelTag,
        task: 'modify_cpp_extension',
        inputPreview: modPrompt.slice(0, 180),
        outputPreview: '',
        status: 'AI_GENERATION_BLOCKED',
        durationMs: Date.now() - t0,
        error: !status.running ? 'Ollama daemon unreachable on localhost.' : match.reason,
        generatedFilePaths: [],
        timestamp: new Date().toISOString(),
      });
    } else {
      const activeTag = match.matchedTag ?? params.coderModelTag;
      try {
        const existingCpp = cppIdx >= 0 ? workingFiles[cppIdx].content : '';
        const existingH = headerIdx >= 0 ? workingFiles[headerIdx].content : '';
        const completion = await params.modelManager.generateCompletion(
          activeTag,
          `You are a senior Unreal Engine 5 C++ engineer. Update UForgePromptExtension (keeping exact class name UForgePromptExtension and ${apiMacro} macro) to apply the user's requested modification while preserving all existing code. Return strictly JSON {"headerCode":"...","cppCode":"..."} with no TODOs or stubs.`,
          JSON.stringify({
            projectName: updatedSpec.projectName,
            modificationPrompt: modPrompt,
            weatherPreset: nextWeather,
            existingHeader: existingH.slice(0, 2000),
            existingCpp: existingCpp.slice(0, 2500),
          }),
          {
            enforceSequentialSwap: params.enforceSequentialSwap,
            formatJson: true,
            signal: params.signal,
            temperature: 0.15,
          },
        );
        if (!completion.ok) {
          throw new Error(completion.error || 'Local Ollama completion failed');
        }
        const aiPatch = JSON.parse(completion.text) as {
          headerCode?: string;
          cppCode?: string;
        };
        const hValid =
          typeof aiPatch.headerCode === 'string' &&
          aiPatch.headerCode.includes('UForgePromptExtension') &&
          aiPatch.headerCode.includes('.generated.h') &&
          !/TODO|FIXME|stub/i.test(aiPatch.headerCode);
        const cValid =
          typeof aiPatch.cppCode === 'string' &&
          aiPatch.cppCode.includes('ForgePromptExtension.h') &&
          aiPatch.cppCode.length > 80 &&
          !/TODO|FIXME|stub/i.test(aiPatch.cppCode);

        if (hValid && cValid) {
          if (headerIdx >= 0) {
            workingFiles[headerIdx] = { ...workingFiles[headerIdx], content: aiPatch.headerCode! };
          } else {
            workingFiles.push({
              relativePath: extHeaderRel,
              content: aiPatch.headerCode!,
              category: 'cpp_header',
            });
          }
          if (cppIdx >= 0) {
            workingFiles[cppIdx] = { ...workingFiles[cppIdx], content: aiPatch.cppCode! };
          } else {
            workingFiles.push({
              relativePath: extCppRel,
              content: aiPatch.cppCode!,
              category: 'cpp_source',
            });
          }
          changedFiles.push(extHeaderRel, extCppRel);
          aiCalls.push({
            id: `ai_mod_${Date.now()}`,
            role: 'coder',
            modelTag: activeTag,
            task: 'modify_cpp_extension',
            inputPreview: modPrompt.slice(0, 180),
            outputPreview: aiPatch.cppCode!.slice(0, 180),
            status: 'SUCCESS',
            durationMs: Date.now() - t0,
            generatedFilePaths: [extHeaderRel, extCppRel],
            timestamp: new Date().toISOString(),
          });
          notes.push('C++ Extension=AI_PATCHED');
        } else {
          aiCalls.push({
            id: `ai_mod_${Date.now()}`,
            role: 'coder',
            modelTag: activeTag,
            task: 'modify_cpp_extension',
            inputPreview: modPrompt.slice(0, 180),
            outputPreview: '',
            status: 'FAILED',
            durationMs: Date.now() - t0,
            error: 'AI returned incomplete or stub C++ code; kept existing C++ intact.',
            generatedFilePaths: [],
            timestamp: new Date().toISOString(),
          });
        }
      } catch (err) {
        aiCalls.push({
          id: `ai_mod_${Date.now()}`,
          role: 'coder',
          modelTag: activeTag,
          task: 'modify_cpp_extension',
          inputPreview: modPrompt.slice(0, 180),
          outputPreview: '',
          status: 'FAILED',
          durationMs: Date.now() - t0,
          error: err instanceof Error ? err.message : String(err),
          generatedFilePaths: [],
          timestamp: new Date().toISOString(),
        });
      }
    }
  }

  workingFiles = syncBuildCsDependencies(workingFiles);
  return {
    specification: updatedSpec,
    files: workingFiles,
    aiCalls,
    changedFiles: Array.from(new Set(changedFiles)),
    summary: notes.length > 0 ? notes.join(' · ') : 'Specification & project metadata updated.',
  };
}
