import type { GameSpecification } from './types';

export const ASSET_VAULT_SUBDIRS = [
  'vehicles',
  'environments',
  'props',
  'textures',
  'hdri',
  'audio',
  'cache',
  'generated',
] as const;

export type VaultAssetCategory = (typeof ASSET_VAULT_SUBDIRS)[number];

export const POLY_HAVEN_USER_AGENT = 'GAMEFORGE-AI/1.0 (local UE5 game studio)';
export const POLY_HAVEN_ATTRIBUTION = 'Powered by Poly Haven';
export const POLY_HAVEN_ALLOWED_HOSTS = new Set([
  'api.polyhaven.com',
  'dl.polyhaven.org',
]);

export type WeatherLightingPreset =
  | 'ClearDay'
  | 'GoldenHour'
  | 'Sunset'
  | 'NightCity'
  | 'RainFog'
  | 'DesertHeat';

export type AssetSourceMode = 'vault_and_cc0' | 'mixed' | 'procedural_fallback';

export type VehicleClassArchetype =
  | 'hypercar'
  | 'drift_sedan'
  | 'rally_offroad'
  | 'police_interceptor'
  | 'gt_sport';

export interface PbrTextureSet {
  setName: string;
  albedoPath?: string;
  normalPath?: string;
  roughnessPath?: string;
  metallicPath?: string;
  ormPath?: string;
}

export interface VaultAssetEntry {
  id: string;
  fileName: string;
  relativePath: string;
  absolutePath: string;
  category: VaultAssetCategory;
  kind: 'mesh' | 'texture' | 'hdri' | 'audio' | 'uasset';
  extension: string;
  sizeBytes: number;
  sha256: string;
  source: 'local_vault' | 'polyhaven' | 'external_3d';
  license: 'CC0' | 'USER_SUPPLIED' | 'GENERATED_LOCAL';
  tags: string[];
  textureRole?: 'albedo' | 'normal' | 'roughness' | 'metallic' | 'orm' | 'unknown';
}

export interface VaultManifest {
  schemaVersion: '1.0';
  vaultRoot: string;
  scannedAt: string;
  entries: VaultAssetEntry[];
  pbrSets: PbrTextureSet[];
  countsByCategory: Record<VaultAssetCategory, number>;
}

export interface PolyHavenAssetSummary {
  id: string;
  name: string;
  type: 'textures' | 'hdris' | 'models';
  categories: string[];
  tags: string[];
  downloadCount?: number;
}

export interface PolyHavenDownloadResult {
  url: string;
  bytes: Uint8Array;
  sha256: string;
  byteLength: number;
}

export interface SceneDirectorSelection {
  weatherPreset: WeatherLightingPreset;
  assetSourceMode: AssetSourceMode;
  vehicleAsset: VaultAssetEntry | null;
  hdriAsset: VaultAssetEntry | null;
  trackTextureSet: PbrTextureSet | null;
  terrainTextureSet: PbrTextureSet | null;
  environmentAssets: VaultAssetEntry[];
  roadsidePropAssets: VaultAssetEntry[];
  audioAssets: VaultAssetEntry[];
  catalogSummary: string;
  attribution: string;
}

export interface VehicleTuningPreset {
  schemaVersion: '1.0';
  archetype: VehicleClassArchetype;
  displayName: string;
  massKg: number;
  dragCoefficient: number;
  downforceFactor: number;
  maxTorqueNm: number;
  maxRpm: number;
  idleRpm: number;
  gearCount: number;
  gearRatios: number[];
  finalDriveRatio: number;
  frontSuspensionStiffness: number;
  rearSuspensionStiffness: number;
  suspensionDamping: number;
  suspensionMaxRaiseCm: number;
  suspensionMaxDropCm: number;
  tireFriction: number;
  driftLateralSlipFactor: number;
  baseFovDeg: number;
  maxSpeedFovDeg: number;
  fovScaleMaxSpeedKmh: number;
  clearCoatPaintColor: [number, number, number];
}

export interface TrackSpecConfig {
  schemaVersion: '1.0';
  circuitName: string;
  weatherPreset: WeatherLightingPreset;
  closedLoop: boolean;
  controlPointCount: number;
  radiusXCm: number;
  radiusYCm: number;
  roadWidthCm: number;
  maxBankAngleDeg: number;
  checkpointCount: number;
  totalLaps: number;
  roadsideClearanceCm: number;
  scatterCount: number;
  points: Array<{ x: number; y: number; z: number; bankDeg: number }>;
}

export interface StarterPolyHavenSpec {
  key: string;
  assetType: 'textures' | 'hdris';
  preferredId: string;
  fallbackCategories: string[];
  targetSubdir: 'cache/polyhaven/textures' | 'cache/polyhaven/hdri';
  description: string;
}

export const STARTER_POLYHAVEN_PACK: StarterPolyHavenSpec[] = [
  {
    key: 'asphalt_track_pbr',
    assetType: 'textures',
    preferredId: 'asphalt_02',
    fallbackCategories: ['asphalt', 'road', 'concrete'],
    targetSubdir: 'cache/polyhaven/textures',
    description: 'Clean asphalt PBR texture set for road/circuit tracks (CC0)',
  },
  {
    key: 'terrain_rock_pbr',
    assetType: 'textures',
    preferredId: 'rock_face_03',
    fallbackCategories: ['rock', 'ground', 'terrain', 'soil'],
    targetSubdir: 'cache/polyhaven/textures',
    description: 'Natural rock/ground PBR texture set for terrain (CC0)',
  },
  {
    key: 'daytime_sky_hdri',
    assetType: 'hdris',
    preferredId: 'kloofendal_48d_partly_cloudy_puresky',
    fallbackCategories: ['outdoor', 'skies', 'day', 'clear'],
    targetSubdir: 'cache/polyhaven/hdri',
    description: 'Daytime 2K equirectangular HDRI sky dome for SkyLight (CC0)',
  },
];

/**
 * Enforces an HTTPS-only SSRF-safe allowlist restricted to Poly Haven API & CDN hosts.
 */
export function validatePolyHavenUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid Poly Haven URL: "${rawUrl}"`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`Blocked insecure Poly Haven protocol "${parsed.protocol}" (HTTPS required).`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Blocked URL containing embedded credentials.');
  }
  const host = parsed.hostname.toLowerCase();
  if (!POLY_HAVEN_ALLOWED_HOSTS.has(host)) {
    throw new Error(
      `Blocked non-allowlisted host "${host}". Only api.polyhaven.com and dl.polyhaven.org are permitted.`,
    );
  }
  return parsed;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

async function computeSha256Hex(data: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);
    const digest = await subtle.digest('SHA-256', copy.buffer);
    return bytesToHex(new Uint8Array(digest));
  }
  // Fallback FNV-expanded 64-hex deterministic checksum if WebCrypto subtle is absent
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < data.length; i += 1) {
    h1 ^= data[i];
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= data[i] + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`.repeat(4);
}

function createAbortError(message = 'Poly Haven request aborted.'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export class PolyHavenClient {
  private readonly timeoutMs: number;
  private readonly maxDownloadBytes: number;
  private readonly fetchFn: typeof fetch;

  constructor(options?: {
    timeoutMs?: number;
    maxDownloadBytes?: number;
    fetchFn?: typeof fetch;
  }) {
    this.timeoutMs = options?.timeoutMs ?? 12_000;
    this.maxDownloadBytes = options?.maxDownloadBytes ?? 64 * 1024 * 1024;
    this.fetchFn = options?.fetchFn ?? fetch;
  }

  private async fetchWithTimeout(
    url: URL,
    signal?: AbortSignal,
  ): Promise<Response> {
    if (signal?.aborted) {
      throw createAbortError();
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onExternalAbort = () => controller.abort();
    signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
      const res = await this.fetchFn(url.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': POLY_HAVEN_USER_AGENT,
          Accept: 'application/json, */*',
        },
        signal: controller.signal,
      });
      return res;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async listAssets(
    type: 'textures' | 'hdris' | 'models' = 'textures',
    categories: string[] = [],
    signal?: AbortSignal,
  ): Promise<PolyHavenAssetSummary[]> {
    const query = new URLSearchParams({ type });
    if (categories.length > 0) {
      query.set('categories', categories.join(','));
    }
    const url = validatePolyHavenUrl(`https://api.polyhaven.com/assets?${query.toString()}`);
    const res = await this.fetchWithTimeout(url, signal);
    if (!res.ok) {
      throw new Error(`Poly Haven /assets HTTP ${res.status}`);
    }
    const raw = (await res.json()) as Record<
      string,
      {
        name?: string;
        categories?: string[];
        tags?: string[];
        download_count?: number;
      }
    >;
    return Object.entries(raw).map(([id, meta]) => ({
      id,
      name: meta.name ?? id,
      type,
      categories: Array.isArray(meta.categories) ? meta.categories : [],
      tags: Array.isArray(meta.tags) ? meta.tags : [],
      downloadCount: meta.download_count,
    }));
  }

  async getAssetFiles(
    assetId: string,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const cleanedId = assetId.trim();
    if (!/^[a-zA-Z0-9_-]{2,80}$/.test(cleanedId)) {
      throw new Error(`Invalid Poly Haven asset ID: "${assetId}"`);
    }
    const url = validatePolyHavenUrl(`https://api.polyhaven.com/files/${cleanedId}`);
    const res = await this.fetchWithTimeout(url, signal);
    if (!res.ok) {
      throw new Error(`Poly Haven /files/${cleanedId} HTTP ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async downloadAssetFile(
    rawUrl: string,
    signal?: AbortSignal,
  ): Promise<PolyHavenDownloadResult> {
    const url = validatePolyHavenUrl(rawUrl);
    const res = await this.fetchWithTimeout(url, signal);
    if (!res.ok) {
      throw new Error(`Poly Haven download failed (${res.status}) at ${url.toString()}`);
    }

    const contentLengthHeader = res.headers.get('content-length');
    if (contentLengthHeader) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > this.maxDownloadBytes) {
        throw new Error(
          `Poly Haven asset exceeds max download cap (${declared} > ${this.maxDownloadBytes} bytes).`,
        );
      }
    }

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength <= 0) {
      throw new Error(`Poly Haven download returned 0 bytes for ${url.toString()}`);
    }
    if (arrayBuf.byteLength > this.maxDownloadBytes) {
      throw new Error(
        `Downloaded asset exceeds size cap (${arrayBuf.byteLength} > ${this.maxDownloadBytes} bytes).`,
      );
    }

    const bytes = new Uint8Array(arrayBuf);
    const sha256 = await computeSha256Hex(bytes);
    return {
      url: url.toString(),
      bytes,
      sha256,
      byteLength: bytes.byteLength,
    };
  }
}

export function detectWeatherPresetFromPrompt(prompt: string): WeatherLightingPreset {
  const lower = prompt.toLowerCase();
  if (/(rain|storm|wet|fog|mist|overcast|مطر|عاصفة|ضباب|pluie|brouillard)/i.test(lower)) {
    return 'RainFog';
  }
  if (/(night|midnight|neon|cyberpunk|ليل|ليلي|نيون|nuit)/i.test(lower)) {
    return 'NightCity';
  }
  if (/(sunset|dusk|twilight|غروب|شفق|crépuscule)/i.test(lower)) {
    return 'Sunset';
  }
  if (/(golden hour|sunrise|dawn|شروق|ذهبي|aube)/i.test(lower)) {
    return 'GoldenHour';
  }
  if (/(desert|sand|dune|canyon|صحراء|رمال|désert)/i.test(lower)) {
    return 'DesertHeat';
  }
  return 'ClearDay';
}

export function detectVehicleArchetypeFromPrompt(prompt: string): VehicleClassArchetype {
  const lower = prompt.toLowerCase();
  if (/(police|interceptor|cop|شرطة|مطاردة|police chase)/i.test(lower)) {
    return 'police_interceptor';
  }
  if (/(hypercar|supercar|formula|ferrari|lamborghini|forza|سيارة فائقة|خارقة|سباق حلبة)/i.test(lower)) {
    return 'hypercar';
  }
  if (/(drift|touge|تطعيس|تفحيط|انجراف|درفت)/i.test(lower)) {
    return 'drift_sedan';
  }
  if (/(rally|offroad|off-road|desert|suv|buggy|ترابي|جبلية|وعرة)/i.test(lower)) {
    return 'rally_offroad';
  }
  return 'gt_sport';
}

export function buildVehicleTuningSpec(
  spec: GameSpecification,
  weatherPreset: WeatherLightingPreset,
): VehicleTuningPreset {
  const archetype = detectVehicleArchetypeFromPrompt(spec.originalPrompt);
  const wetGripMultiplier = weatherPreset === 'RainFog' ? 0.84 : 1.0;

  switch (archetype) {
    case 'hypercar':
      return {
        schemaVersion: '1.0',
        archetype,
        displayName: 'Apex V12 Hypercar',
        massKg: 1360,
        dragCoefficient: 0.29,
        downforceFactor: 2.35,
        maxTorqueNm: 920,
        maxRpm: 9000,
        idleRpm: 1150,
        gearCount: 7,
        gearRatios: [3.2, 2.32, 1.76, 1.38, 1.12, 0.92, 0.76],
        finalDriveRatio: 3.45,
        frontSuspensionStiffness: 68,
        rearSuspensionStiffness: 74,
        suspensionDamping: 0.62,
        suspensionMaxRaiseCm: 6,
        suspensionMaxDropCm: 8,
        tireFriction: Number((2.35 * wetGripMultiplier).toFixed(2)),
        driftLateralSlipFactor: 0.72,
        baseFovDeg: 86,
        maxSpeedFovDeg: 108,
        fovScaleMaxSpeedKmh: 310,
        clearCoatPaintColor: [0.82, 0.08, 0.1],
      };
    case 'drift_sedan':
      return {
        schemaVersion: '1.0',
        archetype,
        displayName: 'Touge Twin-Turbo Drift Coupe',
        massKg: 1420,
        dragCoefficient: 0.34,
        downforceFactor: 1.05,
        maxTorqueNm: 760,
        maxRpm: 8200,
        idleRpm: 1050,
        gearCount: 6,
        gearRatios: [3.55, 2.35, 1.68, 1.28, 1.0, 0.82],
        finalDriveRatio: 3.9,
        frontSuspensionStiffness: 56,
        rearSuspensionStiffness: 52,
        suspensionDamping: 0.54,
        suspensionMaxRaiseCm: 8,
        suspensionMaxDropCm: 10,
        tireFriction: Number((1.72 * wetGripMultiplier).toFixed(2)),
        driftLateralSlipFactor: 0.45,
        baseFovDeg: 84,
        maxSpeedFovDeg: 104,
        fovScaleMaxSpeedKmh: 245,
        clearCoatPaintColor: [0.06, 0.36, 0.78],
      };
    case 'rally_offroad':
      return {
        schemaVersion: '1.0',
        archetype,
        displayName: 'Baja AWD Rally Spec',
        massKg: 1580,
        dragCoefficient: 0.41,
        downforceFactor: 0.85,
        maxTorqueNm: 690,
        maxRpm: 7600,
        idleRpm: 980,
        gearCount: 6,
        gearRatios: [3.8, 2.48, 1.78, 1.35, 1.04, 0.84],
        finalDriveRatio: 4.1,
        frontSuspensionStiffness: 42,
        rearSuspensionStiffness: 44,
        suspensionDamping: 0.68,
        suspensionMaxRaiseCm: 16,
        suspensionMaxDropCm: 18,
        tireFriction: Number((1.88 * wetGripMultiplier).toFixed(2)),
        driftLateralSlipFactor: 0.55,
        baseFovDeg: 82,
        maxSpeedFovDeg: 100,
        fovScaleMaxSpeedKmh: 215,
        clearCoatPaintColor: [0.85, 0.45, 0.05],
      };
    case 'police_interceptor':
      return {
        schemaVersion: '1.0',
        archetype,
        displayName: 'Pursuit V8 Interceptor',
        massKg: 1790,
        dragCoefficient: 0.35,
        downforceFactor: 1.35,
        maxTorqueNm: 790,
        maxRpm: 7400,
        idleRpm: 900,
        gearCount: 6,
        gearRatios: [3.4, 2.28, 1.66, 1.26, 0.98, 0.78],
        finalDriveRatio: 3.62,
        frontSuspensionStiffness: 60,
        rearSuspensionStiffness: 62,
        suspensionDamping: 0.6,
        suspensionMaxRaiseCm: 10,
        suspensionMaxDropCm: 12,
        tireFriction: Number((2.05 * wetGripMultiplier).toFixed(2)),
        driftLateralSlipFactor: 0.62,
        baseFovDeg: 84,
        maxSpeedFovDeg: 103,
        fovScaleMaxSpeedKmh: 260,
        clearCoatPaintColor: [0.05, 0.1, 0.24],
      };
    default:
      return {
        schemaVersion: '1.0',
        archetype: 'gt_sport',
        displayName: 'Forge GT3 Clubsport',
        massKg: 1460,
        dragCoefficient: 0.31,
        downforceFactor: 1.8,
        maxTorqueNm: 780,
        maxRpm: 8400,
        idleRpm: 1020,
        gearCount: 6,
        gearRatios: [3.35, 2.24, 1.64, 1.26, 1.0, 0.81],
        finalDriveRatio: 3.55,
        frontSuspensionStiffness: 62,
        rearSuspensionStiffness: 65,
        suspensionDamping: 0.58,
        suspensionMaxRaiseCm: 8,
        suspensionMaxDropCm: 10,
        tireFriction: Number((2.12 * wetGripMultiplier).toFixed(2)),
        driftLateralSlipFactor: 0.64,
        baseFovDeg: 85,
        maxSpeedFovDeg: 105,
        fovScaleMaxSpeedKmh: 280,
        clearCoatPaintColor: [0.07, 0.28, 0.62],
      };
  }
}

export function buildTrackSpecConfig(
  spec: GameSpecification,
  weatherPreset: WeatherLightingPreset,
): TrackSpecConfig {
  const isOpenWorld = spec.environments[0]?.scale === 'open_world';
  const radiusXCm = isOpenWorld ? 9500 : 6500;
  const radiusYCm = isOpenWorld ? 6200 : 4200;
  const roadWidthCm = 1400;
  const controlPointCount = 16;
  const points: TrackSpecConfig['points'] = [];

  for (let i = 0; i < controlPointCount; i += 1) {
    const theta = (i / controlPointCount) * Math.PI * 2;
    // Slight technical chicane wave on the backstretch so circuits feel Forza-like rather than plain ovals
    const chicaneOffset = Math.sin(theta * 3) * (isOpenWorld ? 720 : 420);
    const x = Math.round(Math.cos(theta) * (radiusXCm + chicaneOffset));
    const y = Math.round(Math.sin(theta) * (radiusYCm - chicaneOffset * 0.45));
    const z = Math.round(25 + Math.sin(theta * 2) * 140);
    const bankDeg = Number((Math.abs(Math.cos(theta)) * 8.5).toFixed(2));
    points.push({ x, y, z, bankDeg });
  }

  return {
    schemaVersion: '1.0',
    circuitName: `${spec.projectName}_HorizonCircuit`,
    weatherPreset,
    closedLoop: true,
    controlPointCount,
    radiusXCm,
    radiusYCm,
    roadWidthCm,
    maxBankAngleDeg: 8.5,
    checkpointCount: 6,
    totalLaps: 3,
    roadsideClearanceCm: Math.round(roadWidthCm * 0.95),
    scatterCount: isOpenWorld ? 36 : 24,
    points,
  };
}

export function formatVaultCatalogForDirector(
  manifest: VaultManifest | null | undefined,
  maxEntries = 24,
): string {
  if (!manifest || manifest.entries.length === 0) {
    return 'VAULT_EMPTY: No local FBX/GLB meshes, PBR textures, or HDRIs cached yet.';
  }

  const lines: string[] = [
    `VAULT_ROOT=${manifest.vaultRoot}`,
    `CATEGORIES=${Object.entries(manifest.countsByCategory)
      .map(([k, v]) => `${k}:${v}`)
      .join(', ')}`,
  ];

  for (const entry of manifest.entries.slice(0, maxEntries)) {
    lines.push(
      `- [${entry.category}/${entry.kind}] ${entry.fileName} (${entry.license}) rel=${entry.relativePath}`,
    );
  }
  if (manifest.pbrSets.length > 0) {
    lines.push(
      `PBR_SETS=${manifest.pbrSets
        .slice(0, 8)
        .map((s) => s.setName)
        .join(', ')}`,
    );
  }
  return lines.join('\n');
}

function scoreEntryForPrompt(entry: VaultAssetEntry, promptTokens: string[]): number {
  const hay = `${entry.fileName} ${entry.relativePath} ${entry.tags.join(' ')}`.toLowerCase();
  let score = 0;
  for (const token of promptTokens) {
    if (token.length >= 3 && hay.includes(token)) {
      score += 3;
    }
  }
  if (entry.kind === 'mesh') score += 2;
  if (entry.license === 'CC0') score += 1;
  return score;
}

export function selectSceneDirectionForSpec(
  spec: GameSpecification,
  manifest?: VaultManifest | null,
): SceneDirectorSelection {
  const weatherPreset = detectWeatherPresetFromPrompt(spec.originalPrompt);
  const catalogSummary = formatVaultCatalogForDirector(manifest);
  const tokens = spec.originalPrompt
    .toLowerCase()
    .split(/[^a-z0-9\u0600-\u06FF]+/i)
    .filter((t) => t.length >= 3);

  const entries = manifest?.entries ?? [];
  const pbrSets = manifest?.pbrSets ?? [];

  const vehicles = entries
    .filter((e) => e.category === 'vehicles' && e.kind === 'mesh')
    .sort((a, b) => scoreEntryForPrompt(b, tokens) - scoreEntryForPrompt(a, tokens));
  const vehicleAsset = vehicles[0] ?? null;

  const hdris = entries.filter((e) => e.kind === 'hdri');
  const hdriAsset =
    hdris.find((h) =>
      weatherPreset === 'NightCity'
        ? /night|dusk|evening/i.test(h.fileName)
        : /sky|day|kloofendal|sun|clear/i.test(h.fileName),
    ) ??
    hdris[0] ??
    null;

  const trackTextureSet =
    pbrSets.find((s) => /asphalt|road|tarmac|pavement|street/i.test(s.setName)) ??
    pbrSets[0] ??
    null;
  const terrainTextureSet =
    pbrSets.find((s) => /rock|ground|terrain|dirt|sand|grass/i.test(s.setName)) ??
    pbrSets.find((s) => s.setName !== trackTextureSet?.setName) ??
    null;

  const environmentAssets = entries
    .filter((e) => e.category === 'environments' && e.kind === 'mesh')
    .slice(0, 6);
  const roadsidePropAssets = entries
    .filter((e) => (e.category === 'props' || e.category === 'generated') && e.kind === 'mesh')
    .slice(0, 8);
  const audioAssets = entries.filter((e) => e.category === 'audio').slice(0, 6);

  const hasMeshAsset = Boolean(
    vehicleAsset || environmentAssets.length > 0 || roadsidePropAssets.length > 0,
  );
  const hasSurfaceAsset = Boolean(hdriAsset || trackTextureSet || terrainTextureSet);

  const assetSourceMode: AssetSourceMode =
    hasMeshAsset && hasSurfaceAsset
      ? 'vault_and_cc0'
      : hasMeshAsset || hasSurfaceAsset
        ? 'mixed'
        : 'procedural_fallback';

  return {
    weatherPreset,
    assetSourceMode,
    vehicleAsset,
    hdriAsset,
    trackTextureSet,
    terrainTextureSet,
    environmentAssets,
    roadsidePropAssets,
    audioAssets,
    catalogSummary,
    attribution: POLY_HAVEN_ATTRIBUTION,
  };
}
