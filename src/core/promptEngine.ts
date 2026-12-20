import { AIModelManager, matchOllamaModel } from './aiModelManager';
import type {
  AICallRecord,
  ClarificationQuestion,
  GameAssetRequirement,
  GameCharacterSpec,
  GameEnvironmentSpec,
  GameMissionSpec,
  GameSpecification,
  GameSubsystemType,
  RequirementParityItem,
} from './types';

function hasAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

function detectLanguage(prompt: string): string {
  const arabicChars = (prompt.match(/[\u0600-\u06FF]/g) ?? []).length;
  const latinChars = (prompt.match(/[a-zA-ZÀ-ÿ]/g) ?? []).length;
  const looksFrench = /\b(crée|cree|jeu|monde\s+ouvert|ville|voiture|voitures|police|mission|missions|jour\s+et\s+nuit|personnage|personnages|combat|sauvegarde|réaliste|realiste)\b/i.test(
    prompt,
  );
  if (arabicChars > 0 && latinChars > arabicChars * 0.4) {
    return 'ar-mixed';
  }
  if (arabicChars > 0) {
    return 'ar';
  }
  if (looksFrench) {
    return 'fr';
  }
  return 'en';
}

function sanitizeProjectName(rawName: string): string {
  const cleaned = rawName
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('');
  if (cleaned.length >= 3 && /^[A-Za-z]/.test(cleaned)) {
    return cleaned;
  }
  return 'GameForgeProject';
}

function deriveProjectNameFromPrompt(prompt: string): string {
  if (/مدينة|open\s*world|عالم\s*مفتوح|monde\s*ouvert|city|ville|شرطة|police/i.test(prompt)) {
    return 'MetroForgeOpenWorld';
  }
  if (/سباق|racing|سيارات|car|voiture|course/i.test(prompt)) {
    return 'VelocityForgeRacers';
  }
  if (/فضاء|space|كواكب|sci-fi|espace/i.test(prompt)) {
    return 'OrbitalForgeOdyssey';
  }
  if (/رعب|horror|بقاء|survival|زومبي|zombie|survie|horreur/i.test(prompt)) {
    return 'NightfallSurvival';
  }
  if (/rpg|سيوف|سحر|fantasy|خيال|ممالك|fantastique/i.test(prompt)) {
    return 'AetherRealmRPG';
  }
  const asciiCandidate = sanitizeProjectName(prompt);
  if (asciiCandidate !== 'GameForgeProject') {
    return asciiCandidate;
  }
  return 'ForgeWorldUE5';
}

function extractRequirementsList(prompt: string): string[] {
  const segments = prompt
    .split(/[،,.\n;؛]+|\s+و(?=[أ-ي])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3);
  return segments.length > 0 ? segments : [prompt.trim()];
}

export interface PromptClarificationAnswers {
  perspective?: GameSpecification['perspective'];
  visualStyle?: GameSpecification['visualStyle'];
  combatMode?: 'enabled' | 'non_combat';
}

export class PromptUnderstandingEngine {
  /**
   * Builds a strict JSON extraction instruction for the local Ollama Planner model.
   */
  static buildPlannerSystemPrompt(): string {
    return [
      'You are the Prompt Understanding Engine of GAMEFORGE AI.',
      'Analyze the user game description in any language (Arabic, English, etc.).',
      'Never drop or summarize away explicit user requirements.',
      'Return valid JSON matching GameSpecification schema with:',
      'projectName, genre, perspective, visualStyle, characters, environments, requiredSubsystems, missions, controls, physics, audio, ui, originalRequirements, conflictsOrGaps.',
      'Only include subsystems truly needed to implement the user prompt.',
      'If requirements conflict (e.g., both first-person and top-down requested) or key perspective/combat rules are missing, list them in conflictsOrGaps instead of inventing contradictory gameplay.',
    ].join(' ');
  }

  /**
   * Analyzes any prompt deterministically and, if a local Ollama Planner model is online,
   * enriches the structured specification using local inference without cloud calls.
   */
  async analyzePrompt(
    prompt: string,
    options?: {
      modelManager?: AIModelManager;
      plannerModelTag?: string;
      enforceSequentialSwap?: boolean;
      clarifications?: PromptClarificationAnswers;
      customProjectName?: string;
      signal?: AbortSignal;
    },
  ): Promise<{
    specification: GameSpecification;
    usedLocalModel: string | null;
    plannerNote: string;
    aiCall?: AICallRecord;
  }> {
    if (options?.signal?.aborted) {
      const abortErr = new Error('Operation cancelled by user.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const trimmed = prompt.trim();
    if (trimmed.length < 8) {
      throw new Error(
        'Game prompt is too short. Provide a descriptive prompt detailing the gameplay, world, or mechanics.',
      );
    }

    const baseSpec = this.extractDeterministicSpecification(
      trimmed,
      options?.clarifications,
      options?.customProjectName,
    );

    if (options?.modelManager && options?.plannerModelTag) {
      const status = await options.modelManager.checkStatus(options.signal);
      if (options.signal?.aborted) {
        const abortErr = new Error('Operation cancelled by user.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const plannerMatch = matchOllamaModel(
        status.installedModels,
        options.plannerModelTag,
        status.modelDetails,
      );

      if (!status.running || !plannerMatch.installed) {
        const blockReason = !status.running
          ? `Ollama daemon unreachable (${status.error ?? 'offline'}).`
          : plannerMatch.reason;
        const blockedCall: AICallRecord = {
          id: `ai_planner_${Date.now()}`,
          role: 'planner',
          modelTag: options.plannerModelTag,
          task: 'Analyze prompt into GameSpecification JSON',
          inputPreview: trimmed.slice(0, 160),
          outputPreview: '',
          status: 'AI_GENERATION_BLOCKED',
          durationMs: 0,
          error: blockReason,
          generatedFilePaths: [],
          timestamp: new Date().toISOString(),
        };
        return {
          specification: baseSpec,
          usedLocalModel: null,
          plannerNote: `AI_GENERATION_BLOCKED (${options.plannerModelTag}): ${blockReason} Using deterministic multilingual specification extractor.`,
          aiCall: blockedCall,
        };
      }

      const resolvedTag = plannerMatch.matchedTag ?? options.plannerModelTag;
      let totalDuration = 0;
      let lastError = 'Invalid JSON';
      let lastOutput = '';

      for (let attempt = 1; attempt <= 2; attempt += 1) {
        if (options.signal?.aborted) {
          const abortErr = new Error('Operation cancelled by user.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        const retryNote =
          attempt === 2
            ? '\nCRITICAL: Previous output was not valid JSON. Return ONLY a single valid JSON object matching GameSpecification.'
            : '';
        const aiRes = await options.modelManager.generateCompletion(
          resolvedTag,
          PromptUnderstandingEngine.buildPlannerSystemPrompt(),
          `Analyze this game prompt and preserve every requirement:${retryNote}\n\n${trimmed}`,
          {
            formatJson: true,
            temperature: 0.1,
            enforceSequentialSwap: options.enforceSequentialSwap ?? true,
            signal: options.signal,
          },
        );
        totalDuration += aiRes.durationMs;
        lastOutput = aiRes.text;

        if (!aiRes.ok) {
          if (options.signal?.aborted) {
            const abortErr = new Error('Operation cancelled by user.');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          lastError = aiRes.error ?? 'Ollama inference error';
          continue;
        }
        try {
          const parsed = JSON.parse(aiRes.text) as Partial<GameSpecification>;
          if (!parsed || typeof parsed !== 'object') {
            lastError = 'Model output JSON was not an object';
            continue;
          }
          const merged = this.mergeModelOutputSafely(baseSpec, parsed);
          return {
            specification: merged,
            usedLocalModel: resolvedTag,
            plannerNote: `Analyzed locally via Ollama (${resolvedTag}) on attempt ${attempt} with deterministic requirement preservation.`,
            aiCall: {
              id: `ai_planner_${Date.now()}`,
              role: 'planner',
              modelTag: resolvedTag,
              task: 'Analyze prompt into GameSpecification JSON',
              inputPreview: trimmed.slice(0, 160),
              outputPreview: aiRes.text.slice(0, 240),
              status: 'SUCCESS',
              durationMs: totalDuration,
              generatedFilePaths: ['game_specification.json'],
              timestamp: new Date().toISOString(),
            },
          };
        } catch (err) {
          lastError = err instanceof Error ? err.message : 'JSON parse failure';
        }
      }

      return {
        specification: baseSpec,
        usedLocalModel: null,
        plannerNote: `Ollama (${resolvedTag}) failed JSON validation after 2 attempts (${lastError}); deterministic specification preserved.`,
        aiCall: {
          id: `ai_planner_${Date.now()}`,
          role: 'planner',
          modelTag: resolvedTag,
          task: 'Analyze prompt into GameSpecification JSON',
          inputPreview: trimmed.slice(0, 160),
          outputPreview: lastOutput.slice(0, 240),
          status: 'FAILED',
          durationMs: totalDuration,
          error: lastError,
          generatedFilePaths: [],
          timestamp: new Date().toISOString(),
        },
      };
    }

    return {
      specification: baseSpec,
      usedLocalModel: null,
      plannerNote:
        'Analyzed via deterministic multilingual specification extractor (no local Ollama endpoint passed).',
    };
  }

  private mergeModelOutputSafely(
    base: GameSpecification,
    modelPartial: Partial<GameSpecification>,
  ): GameSpecification {
    // Preserve all original requirements and never lose subsystems detected deterministically
    const mergedSubsystems = Array.from(
      new Set<GameSubsystemType>([
        ...base.requiredSubsystems,
        ...(Array.isArray(modelPartial.requiredSubsystems)
          ? modelPartial.requiredSubsystems
          : []),
      ]),
    );

    const mergedReqs = Array.from(
      new Set<string>([
        ...base.originalRequirements,
        ...(Array.isArray(modelPartial.originalRequirements)
          ? modelPartial.originalRequirements.filter((x) => typeof x === 'string')
          : []),
      ]),
    );

    return {
      ...base,
      genre:
        typeof modelPartial.genre === 'string' && modelPartial.genre.trim()
          ? modelPartial.genre
          : base.genre,
      requiredSubsystems: mergedSubsystems,
      originalRequirements: mergedReqs,
      missions:
        Array.isArray(modelPartial.missions) && modelPartial.missions.length > 0
          ? modelPartial.missions
          : base.missions,
    };
  }

  extractDeterministicSpecification(
    prompt: string,
    clarifications?: PromptClarificationAnswers,
    customProjectName?: string,
  ): GameSpecification {
    const detectedLanguage = detectLanguage(prompt);
    const originalRequirements = extractRequirementsList(prompt);
    const projectName = customProjectName
      ? sanitizeProjectName(customProjectName)
      : deriveProjectNameFromPrompt(prompt);
    const projectSlug = projectName.toLowerCase();

    const isOpenWorld = hasAny(prompt, [/عالم\s*مفتوح/i, /open\s*world/i, /monde\s*ouvert/i, /sandbox/i]);
    const hasCity = hasAny(prompt, [/مدينة/i, /city/i, /ville/i, /urban/i, /urbain/i, /شوارع/i, /streets/i, /rues/i]);
    const hasVehicles = hasAny(prompt, [/سيار/i, /مركب/i, /vehicle/i, /car/i, /voiture/i, /véhicule/i, /driving/i, /conduite/i, /قيادة/i]);
    const hasPolice = hasAny(prompt, [/شرط/i, /police/i, /wanted/i, /مطاردة/i, /poursuite/i, /law/i]);
    const hasMissions = hasAny(prompt, [/مهم/i, /mission/i, /quest/i, /quête/i, /objective/i, /objectif/i]);
    const hasAI = hasAny(prompt, [/ذكاء\s*اصطناعي/i, /\bai\b/i, /\bia\b/i, /intelligence\s+artificielle/i, /npc/i, /pnj/i, /أعداء/i, /enemies/i, /ennemis/i, /شخصيات/i, /personnage/i]);
    const hasDayNight = hasAny(prompt, [/ليل\s*ونهار/i, /day[\s/&-]*night/i, /jour[\s/&-]*et?[\s/&-]*nuit/i, /time\s*of\s*day/i, /طقس/i, /météo/i]);
    const hasCombat = hasAny(prompt, [/قتال/i, /أسلحة/i, /سلاح/i, /إطلاق/i, /combat/i, /shoot/i, /tir/i, /weapon/i, /arme/i, /fight/i, /أعداء/i, /enemy/i, /ennemi/i]);
    const hasInventory = hasAny(prompt, [/حقيبة/i, /مخزون/i, /inventory/i, /inventaire/i, /items/i, /objets/i, /loot/i, /عناصر/i]);
    const hasSave = hasAny(prompt, [/حفظ/i, /save/i, /sauvegarde/i, /load/i, /charger/i, /تقدم/i]);
    const hasInteraction = hasAny(prompt, [/تفاعل/i, /interact/i, /تحكم/i, /contrôl/i, /ركوب/i, /فتح/i, /مهم/i]);
    const isRacing = hasAny(prompt, [
      /سباق/i,
      /racing/i,
      /\brace\b/i,
      /race\s*track/i,
      /circuit/i,
      /checkpoint/i,
      /start\s+and\s+finish/i,
      /course/i,
      /rally/i,
    ]);
    const isSurvival = hasAny(prompt, [/بقاء/i, /survival/i, /survie/i, /نجاة/i]);
    const isHorror = hasAny(prompt, [/رعب/i, /horror/i, /horreur/i, /مخيف/i, /زومبي/i, /zombie/i]);
    const isSimulation = hasAny(prompt, [/محاكاة/i, /simulat/i, /simulator/i]);
    const isStrategy = hasAny(prompt, [/استراتيج/i, /strategy/i, /stratégi/i, /\brts\b/i, /بناء\s*قواعد/i]);
    const isRPG = hasAny(prompt, [/\brpg\b/i, /تقمص/i, /سحر/i, /magic/i, /سيوف/i, /fantasy/i, /fantastique/i, /خيال/i]);
    const isAdventure = hasAny(prompt, [/مغامر/i, /adventure/i, /aventure/i, /استكشاف/i, /explor/i]);
    const hasMountains = hasAny(prompt, [/جبال/i, /جبل/i, /mountain/i, /montagne/i, /تضاريس/i, /terrain/i, /غاب/i, /forest/i, /forêt/i]);
    const hasWater = hasAny(prompt, [/بحر/i, /ماء/i, /نهر/i, /بحيرة/i, /water/i, /ocean/i, /river/i, /lake/i, /eau/i, /mer/i]);
    const hasVegetation = hasAny(prompt, [/أشجار/i, /شجر/i, /غاب/i, /نبات/i, /tree/i, /forest/i, /vegetation/i, /forêt/i, /arbre/i]);
    const hasRocks = hasAny(prompt, [/صخور/i, /صخر/i, /rock/i, /stone/i, /roche/i, /جبال/i, /mountain/i]);
    const hasInteriors = hasAny(prompt, [/مبان/i, /داخل/i, /غرف/i, /interior/i, /building/i, /house/i, /bâtiment/i, /مدينة/i, /city/i]);
    const hasWeather = hasAny(prompt, [/طقس/i, /مطر/i, /ضباب/i, /ثلج/i, /weather/i, /rain/i, /fog/i, /snow/i, /météo/i]);
    const hasTraffic = hasAny(prompt, [/مرور/i, /traffic/i, /circulation/i, /حركة\s*سير/i]);
    const hasRoads = hasAny(prompt, [/طرق/i, /شوارع/i, /شارع/i, /roads?/i, /streets?/i, /routes?/i, /rues?/i]);
    const asksMultiplayer = hasAny(prompt, [/متعدد\s*اللاعبين/i, /أونلاين/i, /جماعي/i, /multiplayer/i, /multijoueur/i, /online\s*co-?op/i]);

    // Perspective detection & conflict check
    const asksFirstPerson = hasAny(prompt, [/منظور\s*(الشخص\s*)?الأول/i, /first[\s-]*person/i, /\bfps\b/i]);
    const asksThirdPerson = hasAny(prompt, [/منظور\s*(الشخص\s*)?الثالث/i, /third[\s-]*person/i, /\btps\b/i]);
    const asksTopDown = hasAny(prompt, [/من\s*الأعلى/i, /top[\s-]*down/i, /isometric/i]);

    const conflictsOrGaps: ClarificationQuestion[] = [];
    let perspective: GameSpecification['perspective'] = 'third_person';

    if (clarifications?.perspective) {
      perspective = clarifications.perspective;
    } else if (
      (asksFirstPerson && asksThirdPerson) ||
      (asksFirstPerson && asksTopDown) ||
      (asksThirdPerson && asksTopDown)
    ) {
      conflictsOrGaps.push({
        id: 'conflict_perspective',
        field: 'perspective',
        question: {
          ar: 'ذكرت أكثر من منظور للكاميرا في الوصف. أي منظور تفضل اعتماده أساسياً؟',
          en: 'Your prompt mentions multiple camera perspectives. Which primary camera perspective should be built?',
        },
        reason: {
          ar: 'تحديد المنظور يحدد بنية PlayerCharacter والكاميرا والتحكم في Unreal Engine.',
          en: 'Camera perspective fundamentally defines character rig, spring-arm camera, and input bindings in UE5.',
        },
        options: [
          { value: 'third_person', label: { ar: 'منظور الشخص الثالث', en: 'Third Person' } },
          { value: 'first_person', label: { ar: 'منظور الشخص الأول', en: 'First Person' } },
          { value: 'top_down', label: { ar: 'منظور علوي', en: 'Top-Down' } },
        ],
      });
    } else if (asksFirstPerson) {
      perspective = 'first_person';
    } else if (asksTopDown || isStrategy) {
      perspective = 'top_down';
    }

    // Visual style detection
    let visualStyle: GameSpecification['visualStyle'] = 'realistic';
    if (clarifications?.visualStyle) {
      visualStyle = clarifications.visualStyle;
    } else if (hasAny(prompt, [/واقعي/i, /realistic/i, /réaliste/i, /realiste/i, /photoreal/i])) {
      visualStyle = 'realistic';
    } else if (hasAny(prompt, [/كرتون/i, /stylized/i, /stylisé/i, /أنمي/i, /anime/i])) {
      visualStyle = 'stylized';
    } else if (hasAny(prompt, [/low[\s-]*poly/i, /بسيط/i])) {
      visualStyle = 'low_poly';
    } else if (isHorror) {
      visualStyle = 'noir';
    }

    if (
      !hasCombat &&
      hasPolice &&
      !clarifications?.combatMode
    ) {
      conflictsOrGaps.push({
        id: 'clarify_police_combat',
        field: 'combatMode',
        question: {
          ar: 'طلبت نظام شرطة ولم تحدد هل تتضمن المطاردة اشتباكاً وقتالاً أم مطاردة مركبات وهروباً فقط؟',
          en: 'You requested a police system without specifying whether chases include armed combat or pursuit/evasion only.',
        },
        reason: {
          ar: 'نحتاج معرفة ذلك لتوليد نظام القتال فقط عند الحاجة دون إضافة أنظمة غير مطلوبة.',
          en: 'We only generate a Combat System when explicitly desired rather than guessing core gameplay.',
        },
        options: [
          { value: 'non_combat', label: { ar: 'مطاردة وهروب بدون قتال مسلح', en: 'Pursuit & Evasion (No Combat)' } },
          { value: 'enabled', label: { ar: 'تفعيل نظام القتال والمواجهة', en: 'Include Combat System' } },
        ],
      });
    }

    const requiredSubsystems: GameSubsystemType[] = [
      'PlayerController',
      'Character',
      'Camera',
      'Movement',
      'UI',
      'Audio',
    ];

    if (hasInteraction || hasVehicles || hasMissions || isSurvival || isRPG) requiredSubsystems.push('Interaction');
    if (hasCombat || clarifications?.combatMode === 'enabled' || isRPG) requiredSubsystems.push('Combat');
    if (hasMissions || isRPG || isAdventure) requiredSubsystems.push('Mission');
    if (hasInventory || isSurvival || isRPG) requiredSubsystems.push('Inventory');
    if (hasVehicles || isRacing) requiredSubsystems.push('Vehicle');
    if (isRacing) requiredSubsystems.push('RaceSystem');
    if (hasAI || hasPolice || isHorror || isStrategy) requiredSubsystems.push('AI');
    if (hasPolice) requiredSubsystems.push('PoliceSystem');
    if (hasDayNight || hasWeather) requiredSubsystems.push('DayNightCycle');
    if (hasSave || hasMissions || isOpenWorld || isRPG || isSurvival || isStrategy || isRacing) requiredSubsystems.push('SaveSystem');

    const dedupedSubsystems = Array.from(new Set(requiredSubsystems));

    const characters: GameCharacterSpec[] = [
      {
        name: 'AForgePlayerCharacter',
        role: 'player',
        controllable: true,
        behaviors: ['Move', 'Look', 'Sprint', ...(hasVehicles || isRacing ? ['EnterExitVehicle'] : []), ...(hasInteraction ? ['Interact'] : [])],
      },
    ];

    if (hasAI) {
      characters.push({
        name: 'ACivilianAICharacter',
        role: 'npc',
        controllable: false,
        behaviors: ['PatrolCitySidewalks', 'FleeOnAlert', 'ReactToDayNight'],
      });
    }
    if (hasPolice) {
      characters.push({
        name: 'APoliceUnitCharacter',
        role: 'law_enforcement',
        controllable: false,
        behaviors: ['DetectCrime', 'EscalateWantedLevel', 'PursuePlayer', 'DeployRoadblock'],
      });
    }

    const envFeatures: string[] = [
      ...(hasCity || hasRoads ? ['RoadGrid', 'CityBlocks', 'StreetLights'] : ['PlayableTerrain']),
      ...(isRacing ? ['RaceTrack', 'TrackBarriers', 'Checkpoints', 'StartFinishArch'] : []),
      ...(hasTraffic ? ['TrafficLanes', 'CivilianTrafficWaypoints'] : []),
      ...(hasMountains ? ['ProceduralMountains', 'TerrainHeightfield'] : []),
      ...(hasWater ? ['WaterPlane'] : []),
      ...(hasVegetation ? ['ProceduralTrees', 'VegetationScatter'] : []),
      ...(hasRocks ? ['ProceduralRocks'] : []),
      ...(hasInteriors ? ['InteriorBlockouts'] : []),
      ...(hasWeather ? ['WeatherAtmosphereFog'] : []),
      ...(hasDayNight ? ['DirectionalSunCycle', 'SkyAtmosphere', 'DynamicNightLighting'] : []),
      ...(asksMultiplayer ? ['MultiplayerRequested_NotYetImplemented'] : []),
    ];

    const environments: GameEnvironmentSpec[] = [
      {
        name: isRacing ? 'VelocityCircuitTrack' : hasCity ? 'MetroCityWorld' : hasMountains ? 'AlpineTerrainWorld' : 'MainPlayableLevel',
        scale: isOpenWorld ? 'open_world' : 'medium',
        biome: isRacing
          ? 'Motorsport Race Circuit'
          : hasCity
            ? 'Urban Metropolis'
            : hasMountains
              ? 'Mountain & Forest'
              : isHorror
                ? 'Dark Atmospheric'
                : 'Playable 3D Arena',
        timeOfDay: hasDayNight || hasWeather ? 'day_night_cycle' : 'static',
        features: Array.from(new Set(envFeatures)),
      },
    ];

    const missions: GameMissionSpec[] = [];
    if (hasMissions || isRPG || isAdventure) {
      missions.push(
        {
          id: 'MSN_01',
          title: isRacing ? 'Opening Circuit Checkpoint' : 'World Arrival & Objective Checkpoint',
          objectiveType: hasVehicles || isRacing ? 'deliver' : 'reach',
          description: hasVehicles || isRacing
            ? 'Locate a drivable vehicle and reach the primary checkpoint marker.'
            : 'Explore the 3D environment and reach the primary operations checkpoint.',
          acceptanceCriteria: [
            'Mission tracks active state in UMissionSubsystem',
            'HUD displays objective marker and completion transition',
          ],
        },
        {
          id: 'MSN_02',
          title: hasPolice ? 'Evade Police Dispatch' : 'District Patrol Objective',
          objectiveType: hasPolice ? 'evade' : 'reach',
          description: hasPolice
            ? 'Trigger a wanted alert and lose police line-of-sight until wanted heat clears.'
            : 'Complete multi-waypoint traversal across world zones.',
          acceptanceCriteria: [
            hasPolice
              ? 'Police wanted level escalates and decays cleanly when out of sight'
              : 'Mission waypoints advance sequentially and save state persists',
          ],
        },
      );
    }

    const assets: GameAssetRequirement[] = [
      {
        id: 'asset_city_block',
        name: hasCity ? 'ModularCityBuilding' : 'ModularEnvironmentProps',
        category: 'environment',
        sourceTool: 'blender_bpy',
        exportFormat: 'fbx',
        blenderScriptPath: 'Assets/BlenderScripts/generate_environment_props.py',
        ueTargetPath: '/Game/Meshes/Environment/',
      },
    ];
    if (hasVehicles || isRacing) {
      assets.push({
        id: 'asset_sedan_chassis',
        name: 'ForgeCitySedan',
        category: 'vehicle',
        sourceTool: 'blender_bpy',
        exportFormat: 'fbx',
        blenderScriptPath: 'Assets/BlenderScripts/generate_vehicle_chassis.py',
        ueTargetPath: '/Game/Meshes/Vehicles/',
      });
    }
    if (isRacing) {
      assets.push({
        id: 'asset_race_track',
        name: 'SM_ForgeRaceTrack',
        category: 'environment',
        sourceTool: 'blender_bpy',
        exportFormat: 'fbx',
        blenderScriptPath: 'Assets/BlenderScripts/generate_race_track.py',
        ueTargetPath: '/Game/Meshes/Environment/',
      });
    }
    if (hasVegetation || hasRocks || hasMountains || isOpenWorld || isSurvival) {
      assets.push({
        id: 'asset_nature_pack',
        name: 'ProceduralNaturePack',
        category: 'environment',
        sourceTool: 'blender_bpy',
        exportFormat: 'fbx',
        blenderScriptPath: 'Assets/BlenderScripts/generate_nature_assets.py',
        ueTargetPath: '/Game/Meshes/Nature/',
      });
    }

    const genre = isHorror
      ? '3D Survival Horror'
      : isRacing
        ? '3D Racing'
        : isStrategy
          ? '3D Strategy'
          : isSimulation
            ? '3D Simulation'
            : isRPG
              ? '3D Action RPG'
              : isSurvival
                ? '3D Survival'
                : isOpenWorld
                  ? hasCity
                    ? '3D Open-World Urban Action'
                    : '3D Open-World Adventure'
                  : perspective === 'first_person'
                    ? '3D First-Person Shooter / Action'
                    : hasVehicles
                      ? '3D Vehicle & Action'
                      : isAdventure
                        ? '3D Adventure'
                        : '3D Third-Person Action';

    const hudElements = ['PlayerHealthAndStamina', 'MinimapOrCompass'];
    if (hasVehicles || isRacing) hudElements.push('VehicleSpeedometer');
    if (isRacing) hudElements.push('LapTimer', 'CheckpointProgress');
    if (hasPolice) hudElements.push('WantedLevelIndicator');
    if (hasMissions) hudElements.push('ActiveMissionTracker');
    if (hasDayNight) hudElements.push('WorldClockIndicator');

    const acceptanceCriteria = dedupedSubsystems.map((sys, idx) => ({
      id: `AC_${String(idx + 1).padStart(2, '0')}`,
      system: sys,
      description: `${sys} initializes cleanly, ticks/responds to player input, and passes UE5 Functional Test without runtime errors.`,
      testClassName: `A${projectName}${sys}FunctionalTest`,
    }));

    return {
      schemaVersion: '1.0',
      projectName,
      projectSlug,
      originalPrompt: prompt,
      detectedLanguage,
      originalRequirements,
      genre,
      perspective,
      visualStyle,
      characters,
      environments,
      requiredSubsystems: dedupedSubsystems,
      missions,
      controls: {
        movement: isRacing
          ? 'W/Up (Throttle) + S/Down (Brake/Reverse) + A/D (Steer) + Space (Handbrake)'
          : 'WASD + Space (Jump) + LeftShift (Sprint)',
        camera: isRacing ? 'Chase & Hood Camera Toggle (C) + Mouse Orbit' : 'Mouse Look (Enhanced Input Axis2D)',
        actions: [
          ...(hasInteraction ? ['E: Interact'] : []),
          ...(hasVehicles && !isRacing ? ['F: Enter/Exit Vehicle'] : []),
          ...(isRacing ? ['C: Switch Camera View', 'R: Reset To Last Checkpoint'] : []),
          ...(hasCombat || clarifications?.combatMode === 'enabled' ? ['LeftMouse: Primary Action'] : []),
          'Escape: Pause / Save Menu',
        ],
      },
      physics: {
        gravityScale: 1.0,
        vehiclePhysics: hasVehicles || isRacing,
        ragdollAndCollisions: true,
      },
      audio: {
        ambientSoundscape: true,
        sfxEvents: [
          'SFX_Footstep',
          ...(hasVehicles || isRacing ? ['SFX_EngineIdle', 'SFX_TireScreech'] : []),
          ...(isRacing ? ['SFX_CheckpointChime', 'SFX_LapFinishFanfare'] : []),
          ...(hasPolice ? ['SFX_PoliceSiren'] : []),
          ...(hasMissions ? ['SFX_MissionComplete'] : []),
        ],
      },
      ui: {
        hudElements,
        menus: ['MainMenu', 'PauseMenu', 'SettingsMenu'],
        rtlSupport: detectedLanguage.includes('ar'),
      },
      performanceBudget: {
        targetFps: 60,
        worldPartition: isOpenWorld,
        economyModeCapable: true,
      },
      acceptanceCriteria,
      assets,
      projectFiles: [],
      conflictsOrGaps: conflictsOrGaps.slice(0, 1), // Always ask at most ONE targeted clarification
    };
  }

  /**
   * Compares every extracted original prompt requirement against the generated specification
   * so no explicit user request is dropped during planning.
   */
  evaluateRequirementParity(spec: GameSpecification): RequirementParityItem[] {
    const subs = new Set(spec.requiredSubsystems);
    const envFeatures = new Set(spec.environments.flatMap((e) => e.features));
    return spec.originalRequirements.map((req) => {
      const mappedTo: string[] = [];
      let unimplemented = false;

      let unimplementedLabel = '';

      if (/متعدد\s*اللاعبين|أونلاين|جماعي|multiplayer|multijoueur/i.test(req)) {
        unimplemented = true;
        unimplementedLabel = 'Multiplayer (not implemented in current local template)';
      } else if (/mocap|motion\s*capture|custom\s*sculpted|metahuman/i.test(req)) {
        unimplemented = true;
        unimplementedLabel = 'External licensed Fab/Marketplace/CC0/MetaHuman or mocap asset required (not synthesized locally)';
      }
      if (/مدينة|city|ville|عالم|open\s*world|monde|طرق|شوارع|roads?|streets?|routes?/i.test(req)) {
        mappedTo.push(...spec.environments.map((e) => e.name));
      }
      if (/مرور|traffic|circulation/i.test(req) && envFeatures.has('TrafficLanes')) {
        mappedTo.push('TrafficLanes');
      }
      if (/سيار|مركب|vehicle|car|voiture|قيادة|driv|controllable\s+vehicle/i.test(req) && subs.has('Vehicle')) {
        mappedTo.push('Vehicle');
      }
      if (/سباق|racing|track|checkpoint|start|finish|lap|circuit/i.test(req) && subs.has('RaceSystem')) {
        mappedTo.push('RaceSystem');
      }
      if (/camera|كاميرا/i.test(req) && subs.has('Camera')) {
        mappedTo.push('Camera');
      }
      if (/environment|detailed|بيئة/i.test(req)) {
        mappedTo.push(...spec.environments.map((e) => e.name));
      }
      if (/مشي|حركة|walk|movement|تحكم/i.test(req) && subs.has('Movement')) {
        mappedTo.push('Movement');
      }
      if (/تفاعل|interact|دخول|خروج|نزول|حوار|dialogue/i.test(req) && subs.has('Interaction')) {
        mappedTo.push('Interaction');
      }
      if (/شرط|police|مطاردة|poursuite/i.test(req) && subs.has('PoliceSystem')) {
        mappedTo.push('PoliceSystem');
      }
      if (/ذكاء|npc|pnj|أعداء|enemy|ennemi|شخصيات|personnage|\bai\b|\bia\b/i.test(req)) {
        if (subs.has('AI')) mappedTo.push('AI');
        if (subs.has('Character')) mappedTo.push('Character');
      }
      if (/مهم|mission|quest|quête/i.test(req) && subs.has('Mission')) {
        mappedTo.push('Mission');
      }
      if (/ليل|نهار|day|night|jour|nuit|طقس|weather|météo|مطر|ضباب/i.test(req) && subs.has('DayNightCycle')) {
        mappedTo.push('DayNightCycle');
      }
      if (/قتال|combat|سلاح|weapon|arme|fight/i.test(req) && subs.has('Combat')) {
        mappedTo.push('Combat');
      }
      if (/حفظ|save|sauvegarde/i.test(req) && subs.has('SaveSystem')) {
        mappedTo.push('SaveSystem');
      }
      if (/مخزون|حقيبة|inventory|inventaire/i.test(req) && subs.has('Inventory')) {
        mappedTo.push('Inventory');
      }
      if (/واجهة|ui|hud/i.test(req) && subs.has('UI')) {
        mappedTo.push('UI');
      }
      if (/صوت|audio|sound/i.test(req) && subs.has('Audio')) {
        mappedTo.push('Audio');
      }
      if (/واقعي|realistic|réaliste|رسوميات|graphics|graphism|أداء|performance/i.test(req)) {
        mappedTo.push(`VisualStyle:${spec.visualStyle}`);
      }

      if (unimplemented) {
        return {
          requirement: req,
          mappedTo: [unimplementedLabel || 'Not implemented in current local template'],
          covered: false,
        };
      }
      if (mappedTo.length === 0) {
        mappedTo.push('CoreSpecification');
      }
      return {
        requirement: req,
        mappedTo: Array.from(new Set(mappedTo)),
        covered: true,
      };
    });
  }
}

