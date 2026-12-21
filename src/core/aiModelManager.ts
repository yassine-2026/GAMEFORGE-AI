import type {
  HardwareProfile,
  HardwareTier,
  OllamaModelInventoryEntry,
  OllamaStatus,
  OpenSourceModelSpec,
} from './types';

/**
 * Verified open-source models available on Ollama registry (https://ollama.com/library).
 * Licenses: Apache-2.0 / Qwen Research / Qwen Open Weights.
 * Zero cloud APIs (no Gemini/OpenAI).
 */
export const VERIFIED_OPEN_SOURCE_MODELS: OpenSourceModelSpec[] = [
  {
    id: 'planner-qwen25-14b',
    role: 'planner',
    ollamaTag: 'qwen2.5:14b-instruct-q4_K_M',
    displayName: 'Qwen 2.5 14B Instruct (Q4_K_M)',
    family: 'Qwen 2.5',
    parameterSize: '14B',
    quantization: 'Q4_K_M',
    license: 'Apache-2.0',
    sourceUrl: 'https://ollama.com/library/qwen2.5',
    downloadSizeGb: 9.0,
    minRamGb: 16,
    minVramGb: 10,
    tier: 'workstation',
    multilingualArabic: true,
    description: {
      ar: 'نموذج تخطيط وفهم متعدد اللغات (يدعم العربية بدقة عالية) للأجهزة القوية.',
      en: 'High-accuracy multilingual planning model (strong Arabic support) for workstations.',
    },
  },
  {
    id: 'planner-qwen25-7b',
    role: 'planner',
    ollamaTag: 'qwen2.5:7b-instruct-q4_K_M',
    displayName: 'Qwen 2.5 7B Instruct (Q4_K_M)',
    family: 'Qwen 2.5',
    parameterSize: '7B',
    quantization: 'Q4_K_M',
    license: 'Apache-2.0',
    sourceUrl: 'https://ollama.com/library/qwen2.5',
    downloadSizeGb: 4.7,
    minRamGb: 12,
    minVramGb: 6,
    tier: 'standard',
    multilingualArabic: true,
    description: {
      ar: 'نموذج تخطيط متوازن يفهم العربية والإنجليزية ويعمل بكفاءة على بطاقات 6-8 GB.',
      en: 'Balanced multilingual planner supporting Arabic and English on 6-8 GB GPUs.',
    },
  },
  {
    id: 'planner-qwen25-3b',
    role: 'planner',
    ollamaTag: 'qwen2.5:3b-instruct-q4_K_M',
    displayName: 'Qwen 2.5 3B Instruct (Q4_K_M)',
    family: 'Qwen 2.5',
    parameterSize: '3B',
    quantization: 'Q4_K_M',
    license: 'Qwen Research / Open',
    sourceUrl: 'https://ollama.com/library/qwen2.5',
    downloadSizeGb: 1.9,
    minRamGb: 8,
    minVramGb: 3,
    tier: 'economy',
    multilingualArabic: true,
    description: {
      ar: 'نموذج تخطيط خفيف للوضع الاقتصادي والأجهزة ذات الذاكرة المحدودة.',
      en: 'Lightweight multilingual planner for Economy Mode and lower-memory PCs.',
    },
  },
  {
    id: 'coder-qwen25-14b',
    role: 'coder',
    ollamaTag: 'qwen2.5-coder:14b-instruct-q4_K_M',
    displayName: 'Qwen 2.5 Coder 14B (Q4_K_M)',
    family: 'Qwen 2.5 Coder',
    parameterSize: '14B',
    quantization: 'Q4_K_M',
    license: 'Apache-2.0',
    sourceUrl: 'https://ollama.com/library/qwen2.5-coder',
    downloadSizeGb: 9.0,
    minRamGb: 16,
    minVramGb: 10,
    tier: 'workstation',
    multilingualArabic: true,
    description: {
      ar: 'نموذج برمجة متخصص في C++ وUnreal Engine 5 وPython للأجهزة عالية المواصفات.',
      en: 'Specialized C++, Unreal Engine 5, and Python coding model for workstations.',
    },
  },
  {
    id: 'coder-qwen25-7b',
    role: 'coder',
    ollamaTag: 'qwen2.5-coder:7b-instruct-q4_K_M',
    displayName: 'Qwen 2.5 Coder 7B (Q4_K_M)',
    family: 'Qwen 2.5 Coder',
    parameterSize: '7B',
    quantization: 'Q4_K_M',
    license: 'Apache-2.0',
    sourceUrl: 'https://ollama.com/library/qwen2.5-coder',
    downloadSizeGb: 4.7,
    minRamGb: 12,
    minVramGb: 6,
    tier: 'standard',
    multilingualArabic: true,
    description: {
      ar: 'نموذج برمجة متوازن لكتابة ملفات Unreal Engine C++ وإصلاح أخطاء البناء.',
      en: 'Balanced coding model for UE5 C++ generation and automated error repair.',
    },
  },
  {
    id: 'coder-qwen25-3b',
    role: 'coder',
    ollamaTag: 'qwen2.5-coder:3b-instruct-q4_K_M',
    displayName: 'Qwen 2.5 Coder 3B (Q4_K_M)',
    family: 'Qwen 2.5 Coder',
    parameterSize: '3B',
    quantization: 'Q4_K_M',
    license: 'Apache-2.0',
    sourceUrl: 'https://ollama.com/library/qwen2.5-coder',
    downloadSizeGb: 1.9,
    minRamGb: 8,
    minVramGb: 3,
    tier: 'economy',
    multilingualArabic: true,
    description: {
      ar: 'نموذج برمجة خفيف للوضع الاقتصادي على الأجهزة المتوسطة والضعيفة.',
      en: 'Lightweight coding model for Economy Mode on constrained hardware.',
    },
  },
  {
    id: 'coder-qwen25-32b',
    role: 'coder',
    ollamaTag: 'qwen2.5-coder:32b-instruct-q4_K_M',
    displayName: 'Qwen 2.5 Coder 32B (Q4_K_M)',
    family: 'Qwen 2.5 Coder',
    parameterSize: '32B',
    quantization: 'Q4_K_M',
    license: 'Apache-2.0',
    sourceUrl: 'https://ollama.com/library/qwen2.5-coder',
    downloadSizeGb: 19.0,
    minRamGb: 48,
    minVramGb: 24,
    tier: 'workstation',
    multilingualArabic: true,
    description: {
      ar: 'نموذج برمجة فائق الدقة لأجهزة محطات العمل (48+ GB RAM و 24+ GB VRAM).',
      en: 'High-precision flagship UE5 C++ & Python coding model for 48+ GB RAM / 24+ GB VRAM workstations.',
    },
  },
];

export interface ParsedOllamaModelRef {
  raw: string;
  registry: string | null;
  name: string;
  tag: string;
  normalized: string;
  parameterSize: string | null;
  quantization: string | null;
}

/**
 * Parses an Ollama model reference into strict repository name and tag components.
 * Guarantees `qwen2.5:7b` and `qwen2.5-coder:7b` NEVER collide.
 */
export function parseOllamaModelRef(raw: string): ParsedOllamaModelRef | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\s;&|`$<>]/.test(trimmed)) {
    return null;
  }

  let repoPart = trimmed;
  let tagPart = 'latest';
  const lastSlash = trimmed.lastIndexOf('/');
  const lastColon = trimmed.lastIndexOf(':');
  if (lastColon > lastSlash) {
    repoPart = trimmed.slice(0, lastColon);
    tagPart = trimmed.slice(lastColon + 1) || 'latest';
  }

  let registry: string | null = null;
  let name = repoPart.toLowerCase();
  if (lastSlash !== -1) {
    const firstSlash = repoPart.indexOf('/');
    const prefix = repoPart.slice(0, firstSlash);
    if (prefix.includes('.') || prefix.includes(':') || prefix === 'localhost') {
      registry = prefix.toLowerCase();
      name = repoPart.slice(firstSlash + 1).toLowerCase();
    }
    if (name.includes('/')) {
      // Strip optional Ollama library namespace like `library/`
      const segs = name.split('/');
      if (segs[0] === 'library') {
        name = segs.slice(1).join('/');
      }
    }
  }

  if (!name) return null;
  const tag = tagPart.toLowerCase();
  const sizeMatch = tag.match(/\b(\d+(?:\.\d+)?b)\b/i);
  const quantMatch = tag.match(/(q\d+_[a-z0-9_]+|fp16|bf16)/i);

  return {
    raw: trimmed,
    registry,
    name,
    tag,
    normalized: `${name}:${tag}`,
    parameterSize: sizeMatch ? sizeMatch[1].toLowerCase() : null,
    quantization: quantMatch ? quantMatch[1].toLowerCase() : null,
  };
}

/**
 * Explicit, documented Ollama alias mapping ONLY.
 * No prefix matching or fuzzy guessing is permitted.
 */
export const DOCUMENTED_MODEL_ALIASES: Record<string, string[]> = {
  'qwen2.5:14b-instruct-q4_k_m': ['qwen2.5:14b-instruct-q4_k_m', 'qwen2.5:14b'],
  'qwen2.5:14b': ['qwen2.5:14b', 'qwen2.5:14b-instruct-q4_k_m'],
  'qwen2.5:7b-instruct-q4_k_m': ['qwen2.5:7b-instruct-q4_k_m', 'qwen2.5:7b'],
  'qwen2.5:7b': ['qwen2.5:7b', 'qwen2.5:7b-instruct-q4_k_m'],
  'qwen2.5:3b-instruct-q4_k_m': ['qwen2.5:3b-instruct-q4_k_m', 'qwen2.5:3b'],
  'qwen2.5:3b': ['qwen2.5:3b', 'qwen2.5:3b-instruct-q4_k_m'],
  'qwen2.5-coder:32b-instruct-q4_k_m': [
    'qwen2.5-coder:32b-instruct-q4_k_m',
    'qwen2.5-coder:32b',
  ],
  'qwen2.5-coder:32b': [
    'qwen2.5-coder:32b',
    'qwen2.5-coder:32b-instruct-q4_k_m',
  ],
  'qwen2.5-coder:14b-instruct-q4_k_m': [
    'qwen2.5-coder:14b-instruct-q4_k_m',
    'qwen2.5-coder:14b',
  ],
  'qwen2.5-coder:14b': [
    'qwen2.5-coder:14b',
    'qwen2.5-coder:14b-instruct-q4_k_m',
  ],
  'qwen2.5-coder:7b-instruct-q4_k_m': [
    'qwen2.5-coder:7b-instruct-q4_k_m',
    'qwen2.5-coder:7b',
  ],
  'qwen2.5-coder:7b': ['qwen2.5-coder:7b', 'qwen2.5-coder:7b-instruct-q4_k_m'],
  'qwen2.5-coder:3b-instruct-q4_k_m': [
    'qwen2.5-coder:3b-instruct-q4_k_m',
    'qwen2.5-coder:3b',
  ],
  'qwen2.5-coder:3b': ['qwen2.5-coder:3b', 'qwen2.5-coder:3b-instruct-q4_k_m'],
};

export interface ModelMatchResult {
  installed: boolean;
  matchedTag: string | null;
  matchKind: 'exact' | 'documented_alias' | 'none';
  corrupted: boolean;
  reason: string;
}

/**
 * Matches a requested model tag against the actual Ollama inventory using exact
 * repository name + tag comparison (and explicit documented aliases only).
 * Also validates entry size/digest when inventory metadata is available.
 */
export function matchOllamaModel(
  installedModels: string[],
  requestedTag: string,
  modelDetails?: OllamaModelInventoryEntry[],
): ModelMatchResult {
  const req = parseOllamaModelRef(requestedTag);
  if (!req) {
    return {
      installed: false,
      matchedTag: null,
      matchKind: 'none',
      corrupted: false,
      reason: `Invalid requested model tag: ${requestedTag}`,
    };
  }

  const parsedInstalled = installedModels
    .map((raw) => ({ raw, parsed: parseOllamaModelRef(raw) }))
    .filter(
      (entry): entry is { raw: string; parsed: ParsedOllamaModelRef } =>
        entry.parsed !== null,
    );

  // 1. Exact repository + tag match
  let match = parsedInstalled.find(
    (entry) =>
      entry.parsed.name === req.name && entry.parsed.tag === req.tag,
  );
  let matchKind: ModelMatchResult['matchKind'] = match ? 'exact' : 'none';

  // 2. Documented alias match ONLY (never prefix or cross-family matching)
  if (!match) {
    const allowedAliases = DOCUMENTED_MODEL_ALIASES[req.normalized] ?? [];
    if (allowedAliases.length > 0) {
      match = parsedInstalled.find(
        (entry) =>
          entry.parsed.name === req.name &&
          allowedAliases.includes(entry.parsed.normalized),
      );
      if (match) {
        matchKind = 'documented_alias';
      }
    }
  }

  if (!match) {
    return {
      installed: false,
      matchedTag: null,
      matchKind: 'none',
      corrupted: false,
      reason: `Exact model "${requestedTag}" not present in Ollama inventory.`,
    };
  }

  // 3. Check inventory metadata for incomplete / corrupted download (zero bytes or missing digest)
  const detail = modelDetails?.find(
    (d) => d.name.toLowerCase() === match!.raw.toLowerCase(),
  );
  if (detail) {
    if (typeof detail.size === 'number' && detail.size <= 0) {
      return {
        installed: false,
        matchedTag: match.raw,
        matchKind,
        corrupted: true,
        reason: `Model "${match.raw}" reports 0 bytes on disk (incomplete download).`,
      };
    }
    if (typeof detail.digest === 'string' && detail.digest.trim().length < 8) {
      return {
        installed: false,
        matchedTag: match.raw,
        matchKind,
        corrupted: true,
        reason: `Model "${match.raw}" has an invalid or missing manifest digest.`,
      };
    }
  }

  return {
    installed: true,
    matchedTag: match.raw,
    matchKind,
    corrupted: false,
    reason:
      matchKind === 'exact'
        ? `Exact model match confirmed: ${match.raw}`
        : `Verified via documented alias: ${match.raw} -> ${requestedTag}`,
  };
}

export type HardwareProfileLabel = 'LIMITED' | 'STANDARD' | 'ADVANCED';

export function getHardwareProfileLabel(
  tier: HardwareTier,
): HardwareProfileLabel {
  if (tier === 'workstation') return 'ADVANCED';
  if (tier === 'standard') return 'STANDARD';
  return 'LIMITED';
}

export interface SelectedModelPair {
  planner: OpenSourceModelSpec;
  coder: OpenSourceModelSpec;
  reviewer: OpenSourceModelSpec;
  tier: HardwareTier;
  profileLabel: HardwareProfileLabel;
  enforceSequentialSwap: boolean;
  reason: string;
}

export function selectOptimalModelsForHardware(
  hw: HardwareProfile,
  forceEconomyMode = false,
): SelectedModelPair {
  let targetTier: HardwareTier = hw.recommendedTier;
  if (forceEconomyMode) {
    targetTier = 'economy';
  }

  const planner =
    VERIFIED_OPEN_SOURCE_MODELS.find(
      (m) => m.role === 'planner' && m.tier === targetTier,
    ) ?? VERIFIED_OPEN_SOURCE_MODELS[2];

  const useFlagship32B =
    targetTier === 'workstation' && hw.totalRamGb >= 48 && hw.vramGb >= 24;
  const coder =
    (useFlagship32B
      ? VERIFIED_OPEN_SOURCE_MODELS.find((m) => m.id === 'coder-qwen25-32b')
      : VERIFIED_OPEN_SOURCE_MODELS.find(
          (m) => m.role === 'coder' && m.tier === targetTier && m.id !== 'coder-qwen25-32b',
        )) ?? VERIFIED_OPEN_SOURCE_MODELS[5];

  const reviewer = targetTier === 'workstation' ? coder : planner;
  const profileLabel = getHardwareProfileLabel(targetTier);

  // Never keep both models loaded simultaneously on <= 24 GB RAM or < 14 GB VRAM
  const combinedVramNeeded = planner.minVramGb + coder.minVramGb;
  const enforceSequentialSwap =
    hw.vramGb < combinedVramNeeded + 4 || hw.totalRamGb < 24;

  const reason = forceEconomyMode
    ? 'LIMITED profile (Economy Mode): 3B Q4_K_M quantized models with strict single-model memory swapping.'
    : `Selected ${profileLabel} (${targetTier}) profile (${planner.parameterSize}/${coder.parameterSize} Q4_K_M) based on ${hw.totalRamGb.toFixed(1)} GB RAM and ${hw.vramGb.toFixed(1)} GB VRAM (${hw.gpuVendor}).`;

  return {
    planner,
    coder,
    reviewer,
    tier: targetTier,
    profileLabel,
    enforceSequentialSwap,
    reason,
  };
}

export interface MemorySchedulerLimits {
  minFreeRamForUbtGb: number;
  minFreeRamForBlenderGb: number;
  minFreeRamForAiGb: number;
  maxConcurrentHeavyOps: number;
  allowSimultaneousModels: boolean;
}

export class MemoryAwareScheduler {
  public readonly limits: MemorySchedulerLimits;
  private activeHeavyOps = new Set<string>();
  private readonly getFreeRamGb?: () => number;

  constructor(
    hw?: Pick<HardwareProfile, 'totalRamGb' | 'vramGb'>,
    overrides?: Partial<MemorySchedulerLimits> & { getFreeRamGb?: () => number },
  ) {
    const isConstrained = (hw?.totalRamGb ?? 12) <= 14;
    this.getFreeRamGb = overrides?.getFreeRamGb;
    this.limits = {
      minFreeRamForUbtGb: overrides?.minFreeRamForUbtGb ?? (isConstrained ? 2.0 : 3.5),
      minFreeRamForBlenderGb: overrides?.minFreeRamForBlenderGb ?? 1.5,
      minFreeRamForAiGb: overrides?.minFreeRamForAiGb ?? 1.5,
      maxConcurrentHeavyOps: overrides?.maxConcurrentHeavyOps ?? 1,
      allowSimultaneousModels:
        overrides?.allowSimultaneousModels ??
        Boolean(hw && hw.totalRamGb >= 32 && hw.vramGb >= 16),
    };
  }

  getActiveHeavyOps(): string[] {
    return Array.from(this.activeHeavyOps);
  }

  canScheduleHeavyTask(
    taskKind: 'ubt' | 'blender' | 'ai_inference',
    freeRamGb: number,
  ): { allowed: boolean; reason: string } {
    if (this.activeHeavyOps.size >= this.limits.maxConcurrentHeavyOps) {
      return {
        allowed: false,
        reason: `Heavy task "${taskKind}" deferred: another heavy operation (${Array.from(this.activeHeavyOps).join(', ')}) is active.`,
      };
    }
    const minRam =
      taskKind === 'ubt'
        ? this.limits.minFreeRamForUbtGb
        : taskKind === 'blender'
          ? this.limits.minFreeRamForBlenderGb
          : this.limits.minFreeRamForAiGb;

    if (freeRamGb > 0 && freeRamGb < minRam) {
      return {
        allowed: false,
        reason: `Insufficient free RAM for ${taskKind}: ${freeRamGb.toFixed(1)} GB available, requires >= ${minRam.toFixed(1)} GB.`,
      };
    }
    return {
      allowed: true,
      reason: `Memory check passed (${freeRamGb.toFixed(1)} GB free >= ${minRam.toFixed(1)} GB required).`,
    };
  }

  beginHeavyTask(taskName: string): void {
    this.activeHeavyOps.add(taskName);
  }

  endHeavyTask(taskName: string): void {
    this.activeHeavyOps.delete(taskName);
  }

  async prepareForUnrealBuild(
    modelManager: AIModelManager,
    freeRamGbOverride?: number,
    signal?: AbortSignal,
  ): Promise<{
    ok: boolean;
    unloadedModels: string[];
    remainingModels: string[];
    freeRamGb: number;
    reason: string;
  }> {
    const unloadRes = await modelManager.unloadAllModels(undefined, signal);
    const freeRamGb =
      freeRamGbOverride ??
      (this.getFreeRamGb ? this.getFreeRamGb() : 0);

    if (!unloadRes.ok) {
      return {
        ok: false,
        unloadedModels: unloadRes.unloadedModels,
        remainingModels: unloadRes.remainingModels,
        freeRamGb,
        reason: `Failed to confirm Ollama model unload before compilation: ${unloadRes.error ?? unloadRes.remainingModels.join(', ')}`,
      };
    }

    const memCheck = this.canScheduleHeavyTask('ubt', freeRamGb);
    return {
      ok: memCheck.allowed,
      unloadedModels: unloadRes.unloadedModels,
      remainingModels: unloadRes.remainingModels,
      freeRamGb,
      reason: memCheck.reason,
    };
  }
}

function createLinkedController(timeoutMs: number, externalSignal?: AbortSignal): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onExternalAbort = () => controller.abort();

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    controller,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

export class AIModelManager {
  private endpoint: string;

  constructor(endpoint = 'http://127.0.0.1:11434') {
    this.endpoint = endpoint.replace(/\/+$/, '');
  }

  setEndpoint(endpoint: string): void {
    this.endpoint = endpoint.replace(/\/+$/, '');
  }

  getEndpoint(): string {
    return this.endpoint;
  }

  async getLoadedModels(signal?: AbortSignal): Promise<{
    reachable: boolean;
    models: string[];
    error?: string;
  }> {
    if (signal?.aborted) {
      return { reachable: false, models: [], error: 'Aborted' };
    }
    const { controller, cleanup } = createLinkedController(2500, signal);
    try {
      const psRes = await fetch(`${this.endpoint}/api/ps`, {
        signal: controller.signal,
      });
      if (!psRes.ok) {
        return {
          reachable: false,
          models: [],
          error: `Ollama /api/ps HTTP ${psRes.status}`,
        };
      }
      const psJson = (await psRes.json()) as {
        models?: Array<{ name?: string }>;
      };
      const models = (psJson.models ?? [])
        .map((m) => m.name)
        .filter((n): n is string => typeof n === 'string' && n.length > 0);
      return { reachable: true, models };
    } catch (err) {
      return {
        reachable: false,
        models: [],
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      cleanup();
    }
  }

  async checkStatus(signal?: AbortSignal): Promise<OllamaStatus> {
    if (signal?.aborted) {
      const abortErr = new Error('Ollama status check aborted.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    const { controller, cleanup } = createLinkedController(2500, signal);
    try {
      const versionRes = await fetch(`${this.endpoint}/api/version`, {
        signal: controller.signal,
      });

      if (!versionRes.ok) {
        return {
          installed: false,
          running: false,
          endpoint: this.endpoint,
          version: null,
          installedModels: [],
          modelDetails: [],
          activeLoadedModel: null,
          loadedModels: [],
          error: `Ollama HTTP ${versionRes.status}`,
        };
      }

      const versionJson = (await versionRes.json()) as { version?: string };
      const tagsLink = createLinkedController(2500, signal);
      let tagsJson: {
        models?: Array<{
          name: string;
          size?: number;
          digest?: string;
          modified_at?: string;
        }>;
      } = { models: [] };
      try {
        const tagsRes = await fetch(`${this.endpoint}/api/tags`, {
          signal: tagsLink.controller.signal,
        });
        if (tagsRes.ok) {
          tagsJson = (await tagsRes.json()) as typeof tagsJson;
        }
      } finally {
        tagsLink.cleanup();
      }

      const psState = await this.getLoadedModels(signal);
      if (signal?.aborted) {
        const abortErr = new Error('Ollama status check aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const modelDetails: OllamaModelInventoryEntry[] = (
        tagsJson.models ?? []
      ).map((m) => ({
        name: m.name,
        size: m.size,
        digest: m.digest,
        modifiedAt: m.modified_at,
      }));

      return {
        installed: true,
        running: true,
        endpoint: this.endpoint,
        version: versionJson.version ?? 'unknown',
        installedModels: modelDetails.map((m) => m.name),
        modelDetails,
        activeLoadedModel: psState.models[0] ?? null,
        loadedModels: psState.models,
        error: null,
      };
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError' && signal?.aborted)) {
        const abortErr = new Error('Ollama status check aborted.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const message = err instanceof Error ? err.message : String(err);
      return {
        installed: false,
        running: false,
        endpoint: this.endpoint,
        version: null,
        installedModels: [],
        modelDetails: [],
        activeLoadedModel: null,
        loadedModels: [],
        error: `Ollama daemon unreachable at ${this.endpoint} (${message})`,
      };
    } finally {
      cleanup();
    }
  }

  /**
   * Unloads a model via keep_alive: 0 and confirms removal by polling /api/ps.
   * Never reports success unless /api/ps confirms the model is no longer resident.
   */
  async unloadModel(
    modelTag: string,
    maxVerifyPolls = 4,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; stillLoaded: boolean; error?: string }> {
    const { controller, cleanup } = createLinkedController(5000, signal);
    try {
      const res = await fetch(`${this.endpoint}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelTag,
          prompt: '',
          keep_alive: 0,
        }),
      });
      cleanup();
      if (!res.ok) {
        return {
          ok: false,
          stillLoaded: true,
          error: `Unload request HTTP ${res.status}`,
        };
      }

      const targetParsed = parseOllamaModelRef(modelTag);
      for (let attempt = 0; attempt < maxVerifyPolls; attempt += 1) {
        if (signal?.aborted) {
          return { ok: false, stillLoaded: true, error: 'Aborted during unload verification' };
        }
        const ps = await this.getLoadedModels(signal);
        if (!ps.reachable) {
          return {
            ok: false,
            stillLoaded: true,
            error: ps.error ?? 'Could not query /api/ps to confirm unload.',
          };
        }
        const stillPresent = ps.models.some((loaded) => {
          if (loaded === modelTag) return true;
          const lp = parseOllamaModelRef(loaded);
          return Boolean(
            lp &&
              targetParsed &&
              lp.name === targetParsed.name &&
              lp.tag === targetParsed.tag,
          );
        });
        if (!stillPresent) {
          return { ok: true, stillLoaded: false };
        }
        await new Promise((r) => setTimeout(r, 150));
      }

      return {
        ok: false,
        stillLoaded: true,
        error: `Model ${modelTag} still reported resident in /api/ps after unload attempts.`,
      };
    } catch (err) {
      cleanup();
      return {
        ok: false,
        stillLoaded: true,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Queries live /api/ps and unloads all currently loaded models (except optional keepModelTag),
   * verifying completion via /api/ps.
   */
  async unloadAllModels(
    keepModelTag?: string,
    signal?: AbortSignal,
  ): Promise<{
    ok: boolean;
    unloadedModels: string[];
    remainingModels: string[];
    error?: string;
  }> {
    const ps = await this.getLoadedModels(signal);
    if (!ps.reachable) {
      // If Ollama daemon is offline, no models are occupying Ollama VRAM/RAM
      return {
        ok: true,
        unloadedModels: [],
        remainingModels: [],
      };
    }

    const unloadedModels: string[] = [];
    const remainingModels: string[] = [];
    const keepParsed = keepModelTag
      ? parseOllamaModelRef(keepModelTag)
      : null;

    for (const loaded of ps.models) {
      if (signal?.aborted) {
        remainingModels.push(loaded);
        continue;
      }
      const lp = parseOllamaModelRef(loaded);
      const shouldKeep = Boolean(
        keepParsed &&
          lp &&
          lp.name === keepParsed.name &&
          lp.tag === keepParsed.tag,
      );
      if (shouldKeep) continue;

      const res = await this.unloadModel(loaded, 4, signal);
      if (res.ok) {
        unloadedModels.push(loaded);
      } else {
        remainingModels.push(loaded);
      }
    }

    // Final re-check of /api/ps to guarantee no unrequested model remains resident
    if (remainingModels.length === 0 && !signal?.aborted) {
      const verifyPs = await this.getLoadedModels(signal);
      if (verifyPs.reachable) {
        for (const resident of verifyPs.models) {
          const rp = parseOllamaModelRef(resident);
          const isKept = Boolean(
            keepParsed && rp && rp.name === keepParsed.name && rp.tag === keepParsed.tag,
          );
          if (!isKept) {
            remainingModels.push(resident);
          }
        }
      }
    }

    return {
      ok: remainingModels.length === 0,
      unloadedModels,
      remainingModels,
      error:
        remainingModels.length > 0
          ? `Failed to unload: ${remainingModels.join(', ')}`
          : undefined,
    };
  }

  async generateCompletion(
    modelTag: string,
    systemPrompt: string,
    userPrompt: string,
    options?: {
      temperature?: number;
      numCtx?: number;
      enforceSequentialSwap?: boolean;
      formatJson?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<{ ok: boolean; text: string; durationMs: number; error?: string }> {
    const started = Date.now();
    if (options?.signal?.aborted) {
      return {
        ok: false,
        text: '',
        durationMs: 0,
        error: 'Operation aborted.',
      };
    }

    const enforceSwap = options?.enforceSequentialSwap ?? true;
    if (enforceSwap) {
      const unloadRes = await this.unloadAllModels(modelTag, options?.signal);
      if (!unloadRes.ok) {
        return {
          ok: false,
          text: '',
          durationMs: Date.now() - started,
          error: `Memory scheduler blocked simultaneous models: ${unloadRes.error}`,
        };
      }
    }

    const { controller, cleanup } = createLinkedController(120_000, options?.signal);
    try {
      const response = await fetch(`${this.endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: modelTag,
          stream: false,
          format: options?.formatJson ? 'json' : undefined,
          keep_alive: '5m',
          options: {
            temperature: options?.temperature ?? 0.2,
            num_ctx: options?.numCtx ?? 8192,
          },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      });

      if (!response.ok) {
        const bodyText = await response.text();
        return {
          ok: false,
          text: '',
          durationMs: Date.now() - started,
          error: `Ollama returned HTTP ${response.status}: ${bodyText}`,
        };
      }

      const data = (await response.json()) as {
        message?: { content?: string };
      };
      return {
        ok: true,
        text: data.message?.content ?? '',
        durationMs: Date.now() - started,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        text: '',
        durationMs: Date.now() - started,
        error: `Local Ollama inference failed: ${message}`,
      };
    } finally {
      cleanup();
    }
  }

  /**
   * Streams real NDJSON download progress from Ollama POST /api/pull.
   * Never fakes download bytes or speed when daemon is offline or HTTP fails.
   */
  async pullModel(
    modelTag: string,
    onProgress?: (progress: {
      status: string;
      completedBytes: number;
      totalBytes: number | null;
      percent: number;
      speedBytesPerSec: number | null;
      etaSeconds: number | null;
    }) => void,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; status: string; downloadedBytes: number; error?: string }> {
    const parsed = parseOllamaModelRef(modelTag);
    if (!parsed) {
      return { ok: false, status: 'invalid_tag', downloadedBytes: 0, error: `Invalid model tag: ${modelTag}` };
    }
    if (signal?.aborted) {
      return { ok: false, status: 'cancelled', downloadedBytes: 0, error: 'Model pull cancelled.' };
    }

    const startedMs = Date.now();
    const { controller, cleanup } = createLinkedController(1_800_000, signal);
    let lastCompleted = 0;
    let finalStatus = 'starting';

    try {
      const res = await fetch(`${this.endpoint}/api/pull`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ model: modelTag, stream: true }),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return {
          ok: false,
          status: 'http_error',
          downloadedBytes: lastCompleted,
          error: `Ollama /api/pull HTTP ${res.status}: ${body}`,
        };
      }

      const reader = res.body?.getReader();
      if (!reader) {
        const json = (await res.json().catch(() => ({}))) as { status?: string; error?: string };
        if (json.error) {
          return { ok: false, status: 'failed', downloadedBytes: 0, error: json.error };
        }
        return { ok: true, status: json.status ?? 'success', downloadedBytes: 0 };
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const evt = JSON.parse(trimmed) as {
              status?: string;
              completed?: number;
              total?: number;
              error?: string;
            };
            if (evt.error) {
              return { ok: false, status: 'failed', downloadedBytes: lastCompleted, error: evt.error };
            }
            if (evt.status) finalStatus = evt.status;
            const completed = typeof evt.completed === 'number' ? evt.completed : lastCompleted;
            lastCompleted = completed;
            const total = typeof evt.total === 'number' && evt.total > 0 ? evt.total : null;
            const elapsedSec = Math.max(0.1, (Date.now() - startedMs) / 1000);
            const speedBytesPerSec = completed > 0 ? Math.round(completed / elapsedSec) : null;
            const percent =
              finalStatus === 'success'
                ? 100
                : total
                  ? Math.min(99, Math.round((completed / total) * 100))
                  : 0;
            const etaSeconds =
              total && speedBytesPerSec && speedBytesPerSec > 0
                ? Math.max(0, Math.round((total - completed) / speedBytesPerSec))
                : null;

            onProgress?.({
              status: finalStatus,
              completedBytes: completed,
              totalBytes: total,
              percent,
              speedBytesPerSec,
              etaSeconds,
            });
          } catch {
            // Skip malformed NDJSON fragment
          }
        }
      }

      if (buffer.trim()) {
        try {
          const evt = JSON.parse(buffer.trim()) as { status?: string; error?: string };
          if (evt.error) {
            return { ok: false, status: 'failed', downloadedBytes: lastCompleted, error: evt.error };
          }
          if (evt.status) finalStatus = evt.status;
        } catch {
          // Ignore trailing noise
        }
      }

      return {
        ok: true,
        status: finalStatus,
        downloadedBytes: lastCompleted,
      };
    } catch (err) {
      return {
        ok: false,
        status: signal?.aborted ? 'cancelled' : 'failed',
        downloadedBytes: lastCompleted,
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      cleanup();
    }
  }
}

export interface CloudProviderConfig {
  enabled: boolean;
  provider: 'none' | 'openai_compatible' | 'anthropic' | 'gemini';
  endpoint: string;
  model: string;
  envKeyName: string;
}

export const DEFAULT_CLOUD_PROVIDER_CONFIG: CloudProviderConfig = {
  enabled: false,
  provider: 'none',
  endpoint: '',
  model: '',
  envKeyName: '',
};

/**
 * Strictly opt-in cloud adapter check. Disabled by default; reads API credentials
 * solely from runtime environment variables (never hardcoded or logged).
 */
export function resolveOptInCloudProvider(
  config: Partial<CloudProviderConfig> | undefined,
  env: Record<string, string | undefined> = {},
): { active: boolean; reason: string; provider: CloudProviderConfig['provider']; model: string } {
  if (!config?.enabled || !config.provider || config.provider === 'none') {
    return {
      active: false,
      reason: 'Cloud provider disabled (local Ollama Qwen 2.5 models remain primary).',
      provider: 'none',
      model: '',
    };
  }
  const keyName = (config.envKeyName ?? '').trim();
  const hasKey = Boolean(keyName && /^[A-Z0-9_]{3,64}$/.test(keyName) && env[keyName]?.trim());
  if (!hasKey) {
    return {
      active: false,
      reason: `Opt-in cloud provider "${config.provider}" requires environment variable ${keyName || '<UNSPECIFIED>'} — staying local.`,
      provider: config.provider,
      model: config.model ?? '',
    };
  }
  return {
    active: true,
    reason: `Opt-in cloud provider "${config.provider}" enabled via ${keyName}.`,
    provider: config.provider,
    model: config.model ?? '',
  };
}

export interface External3DGeneratorConfig {
  enabled: boolean;
  backend: 'none' | 'trellis' | 'hunyuan3d' | 'triposr';
  endpoint: string;
}

export const DEFAULT_EXTERNAL_3D_CONFIG: External3DGeneratorConfig = {
  enabled: false,
  backend: 'none',
  endpoint: 'http://127.0.0.1:8080',
};

/**
 * Validates that any optional local 3D generator server (TRELLIS / Hunyuan3D / TripoSR)
 * is strictly bound to loopback (127.0.0.1 / localhost) and skips gracefully if offline.
 */
export async function probeOptInLocal3DGenerator(
  config?: Partial<External3DGeneratorConfig>,
  signal?: AbortSignal,
): Promise<{ available: boolean; backend: External3DGeneratorConfig['backend']; reason: string }> {
  const backend = config?.backend ?? 'none';
  if (!config?.enabled || backend === 'none') {
    return { available: false, backend: 'none', reason: 'Optional external 3D generator disabled.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(config.endpoint ?? DEFAULT_EXTERNAL_3D_CONFIG.endpoint);
  } catch {
    return { available: false, backend, reason: 'Invalid external 3D endpoint URL.' };
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') {
    return {
      available: false,
      backend,
      reason: `Blocked non-loopback external 3D host "${host}" (127.0.0.1 required).`,
    };
  }

  const { controller, cleanup } = createLinkedController(1500, signal);
  try {
    const res = await fetch(`${parsed.origin}/health`, { signal: controller.signal });
    if (!res.ok) {
      return { available: false, backend, reason: `${backend} returned HTTP ${res.status}; skipped.` };
    }
    return { available: true, backend, reason: `Local ${backend} 3D server reachable at ${parsed.origin}.` };
  } catch {
    return { available: false, backend, reason: `Local ${backend} 3D server offline; skipped gracefully.` };
  } finally {
    cleanup();
  }
}

