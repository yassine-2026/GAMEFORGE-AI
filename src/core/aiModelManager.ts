import type {
  HardwareProfile,
  HardwareTier,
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
];

export type HardwareProfileLabel = 'LIMITED' | 'STANDARD' | 'ADVANCED';

export function getHardwareProfileLabel(tier: HardwareTier): HardwareProfileLabel {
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

  const coder =
    VERIFIED_OPEN_SOURCE_MODELS.find(
      (m) => m.role === 'coder' && m.tier === targetTier,
    ) ?? VERIFIED_OPEN_SOURCE_MODELS[5];

  // Reviewer reuses the local coder/planner weights so zero extra disk download is required
  const reviewer = targetTier === 'workstation' ? coder : planner;
  const profileLabel = getHardwareProfileLabel(targetTier);

  // Never keep both models resident simultaneously unless VRAM + RAM have abundant headroom
  const combinedVramNeeded = planner.minVramGb + coder.minVramGb;
  const enforceSequentialSwap = hw.vramGb < combinedVramNeeded + 4 || hw.totalRamGb < 32;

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

export class AIModelManager {
  private endpoint: string;
  private activeModel: string | null = null;

  constructor(endpoint = 'http://127.0.0.1:11434') {
    this.endpoint = endpoint.replace(/\/+$/, '');
  }

  setEndpoint(endpoint: string): void {
    this.endpoint = endpoint.replace(/\/+$/, '');
  }

  getEndpoint(): string {
    return this.endpoint;
  }

  async checkStatus(): Promise<OllamaStatus> {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const versionRes = await fetch(`${this.endpoint}/api/version`, {
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!versionRes.ok) {
        return {
          installed: false,
          running: false,
          endpoint: this.endpoint,
          version: null,
          installedModels: [],
          activeLoadedModel: null,
          error: `Ollama HTTP ${versionRes.status}`,
        };
      }

      const versionJson = (await versionRes.json()) as { version?: string };
      const tagsRes = await fetch(`${this.endpoint}/api/tags`);
      const tagsJson = tagsRes.ok
        ? ((await tagsRes.json()) as { models?: Array<{ name: string }> })
        : { models: [] };

      const psRes = await fetch(`${this.endpoint}/api/ps`);
      const psJson = psRes.ok
        ? ((await psRes.json()) as { models?: Array<{ name: string }> })
        : { models: [] };

      const loaded = psJson.models?.[0]?.name ?? null;
      this.activeModel = loaded;

      return {
        installed: true,
        running: true,
        endpoint: this.endpoint,
        version: versionJson.version ?? 'unknown',
        installedModels: (tagsJson.models ?? []).map((m) => m.name),
        activeLoadedModel: loaded,
        error: null,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        installed: false,
        running: false,
        endpoint: this.endpoint,
        version: null,
        installedModels: [],
        activeLoadedModel: null,
        error: `Ollama daemon unreachable at ${this.endpoint} (${message})`,
      };
    }
  }

  /**
   * Unloads any previously loaded model (keep_alive: 0) before loading the requested model
   * so RAM/VRAM is never exhausted by holding both Planner and Coder simultaneously.
   */
  async unloadModel(modelTag: string): Promise<void> {
    try {
      await fetch(`${this.endpoint}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelTag,
          prompt: '',
          keep_alive: 0,
        }),
      });
      if (this.activeModel === modelTag) {
        this.activeModel = null;
      }
    } catch {
      // Best-effort unload when Ollama is offline
    }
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
    },
  ): Promise<{ ok: boolean; text: string; error?: string }> {
    const enforceSwap = options?.enforceSequentialSwap ?? true;
    if (enforceSwap && this.activeModel && this.activeModel !== modelTag) {
      await this.unloadModel(this.activeModel);
    }

    try {
      const response = await fetch(`${this.endpoint}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
          error: `Ollama returned HTTP ${response.status}: ${bodyText}`,
        };
      }

      const data = (await response.json()) as {
        message?: { content?: string };
      };
      this.activeModel = modelTag;
      return {
        ok: true,
        text: data.message?.content ?? '',
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        text: '',
        error: `Local Ollama inference failed: ${message}`,
      };
    }
  }
}
