import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ASSET_VAULT_SUBDIRS,
  POLY_HAVEN_ATTRIBUTION,
  PolyHavenClient,
  STARTER_POLYHAVEN_PACK,
  type PbrTextureSet,
  type VaultAssetCategory,
  type VaultAssetEntry,
  type VaultManifest,
} from './assetLibrary';

const MESH_EXTS = new Set(['.fbx', '.glb', '.gltf', '.obj', '.uasset']);
const HDRI_EXTS = new Set(['.hdr', '.exr']);
const TEX_EXTS = new Set(['.png', '.jpg', '.jpeg', '.tga']);
const AUDIO_EXTS = new Set(['.wav', '.ogg', '.mp3']);

export function getDefaultAssetVaultRoot(customRoot?: string): string {
  if (customRoot && customRoot.trim().length > 0) {
    return path.resolve(customRoot);
  }
  return path.join(os.homedir(), '.GameForgeAI', 'asset_vault');
}

export function ensureAssetVaultStructure(customRoot?: string): {
  vaultRoot: string;
  subdirs: string[];
} {
  const vaultRoot = getDefaultAssetVaultRoot(customRoot);
  fs.mkdirSync(vaultRoot, { recursive: true });
  const subdirs: string[] = [];
  for (const sub of ASSET_VAULT_SUBDIRS) {
    const abs = path.join(vaultRoot, sub);
    fs.mkdirSync(abs, { recursive: true });
    subdirs.push(abs);
  }
  return { vaultRoot, subdirs };
}

/**
 * Resolves a relative path inside the Asset Vault while blocking null bytes,
 * path traversal (`..`), absolute paths, and symbolic links at any path segment.
 */
export function resolveVaultSafePath(vaultRoot: string, relPath: string): string {
  if (!relPath || relPath.includes('\0')) {
    throw new Error('Invalid empty or null-byte vault path.');
  }
  const normalizedInput = relPath.replace(/\\/g, '/').trim();
  if (
    normalizedInput.startsWith('/') ||
    /^[A-Za-z]:/.test(normalizedInput)
  ) {
    throw new Error(`Absolute vault paths are forbidden: "${relPath}"`);
  }
  const segments = normalizedInput.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((s) => s === '.' || s === '..')) {
    throw new Error(`Path traversal rejected for vault path: "${relPath}"`);
  }

  const rootAbs = path.resolve(vaultRoot);
  if (fs.existsSync(rootAbs) && fs.lstatSync(rootAbs).isSymbolicLink()) {
    throw new Error(`Vault root must not be a symbolic link: "${rootAbs}"`);
  }

  let current = rootAbs;
  for (const seg of segments) {
    current = path.join(current, seg);
    if (fs.existsSync(current)) {
      const st = fs.lstatSync(current);
      if (st.isSymbolicLink()) {
        throw new Error(`Symbolic links are forbidden inside asset_vault: "${current}"`);
      }
    }
  }

  const resolvedTarget = path.resolve(rootAbs, ...segments);
  const rootPrefix = rootAbs.endsWith(path.sep) ? rootAbs : `${rootAbs}${path.sep}`;
  if (resolvedTarget !== rootAbs && !resolvedTarget.startsWith(rootPrefix)) {
    throw new Error(`Escaped vault root rejected: "${relPath}"`);
  }
  return resolvedTarget;
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const data = fs.readFileSync(filePath);
  hash.update(data);
  return hash.digest('hex');
}

function inferTextureRole(
  fileName: string,
): VaultAssetEntry['textureRole'] {
  const lower = fileName.toLowerCase();
  if (/(_albedo|_basecolor|_diff|_col)\b/i.test(lower)) return 'albedo';
  if (/(_normal|_nor_gl|_nor_dx|_n)\./i.test(lower)) return 'normal';
  if (/(_roughness|_rough)\b/i.test(lower)) return 'roughness';
  if (/(_metallic|_metal)\b/i.test(lower)) return 'metallic';
  if (/(_orm|_arm)\b/i.test(lower)) return 'orm';
  return 'unknown';
}

function stripTextureSuffix(baseName: string): string {
  return baseName.replace(
    /(_Albedo|_BaseColor|_diff|_col|_Normal|_nor_gl|_nor_dx|_N|_Roughness|_rough|_Metallic|_metal|_ORM|_arm)(?:_\d+k)?$/i,
    '',
  );
}

function classifyFileKind(ext: string): VaultAssetEntry['kind'] | null {
  if (ext === '.uasset') return 'uasset';
  if (MESH_EXTS.has(ext)) return 'mesh';
  if (HDRI_EXTS.has(ext)) return 'hdri';
  if (TEX_EXTS.has(ext)) return 'texture';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return null;
}

export function scanAssetVault(customRoot?: string): VaultManifest {
  const { vaultRoot } = ensureAssetVaultStructure(customRoot);
  const entries: VaultAssetEntry[] = [];
  const countsByCategory: Record<VaultAssetCategory, number> = {
    vehicles: 0,
    environments: 0,
    props: 0,
    textures: 0,
    hdri: 0,
    audio: 0,
    cache: 0,
    generated: 0,
  };

  const walk = (category: VaultAssetCategory, dirAbs: string) => {
    if (!fs.existsSync(dirAbs)) return;
    if (fs.lstatSync(dirAbs).isSymbolicLink()) return;
    for (const dirent of fs.readdirSync(dirAbs, { withFileTypes: true })) {
      const childAbs = path.join(dirAbs, dirent.name);
      const st = fs.lstatSync(childAbs);
      if (st.isSymbolicLink()) {
        // Strictly ignore symlinks to prevent escaping asset_vault
        continue;
      }
      if (st.isDirectory()) {
        walk(category, childAbs);
        continue;
      }
      if (!st.isFile()) continue;

      const ext = path.extname(dirent.name).toLowerCase();
      const kind = classifyFileKind(ext);
      if (!kind) continue;
      if (st.size <= 0) continue;

      const relPath = path.relative(vaultRoot, childAbs).replace(/\\/g, '/');
      const source: VaultAssetEntry['source'] =
        relPath.includes('/polyhaven/') || relPath.startsWith('cache/polyhaven/')
          ? 'polyhaven'
          : category === 'generated'
            ? 'external_3d'
            : 'local_vault';
      const license: VaultAssetEntry['license'] =
        source === 'polyhaven'
          ? 'CC0'
          : category === 'generated'
            ? 'GENERATED_LOCAL'
            : 'USER_SUPPLIED';

      const base = path.basename(dirent.name, ext);
      const tags = base
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 2);

      entries.push({
        id: `${category}_${base}`.replace(/[^A-Za-z0-9_]/g, '_'),
        fileName: dirent.name,
        relativePath: relPath,
        absolutePath: childAbs,
        category,
        kind,
        extension: ext,
        sizeBytes: st.size,
        sha256: computeFileSha256(childAbs),
        source,
        license,
        tags,
        textureRole: kind === 'texture' ? inferTextureRole(dirent.name) : undefined,
      });
      countsByCategory[category] += 1;
    }
  };

  for (const sub of ASSET_VAULT_SUBDIRS) {
    walk(sub, path.join(vaultRoot, sub));
  }

  entries.sort((a, b) => a.relativePath.localeCompare(b.relativePath));

  // Build PBR texture sets by base stem
  const pbrMap = new Map<string, PbrTextureSet>();
  for (const e of entries) {
    if (e.kind !== 'texture') continue;
    const base = path.basename(e.fileName, e.extension);
    const stem = stripTextureSuffix(base);
    if (!stem) continue;
    const existing = pbrMap.get(stem) ?? { setName: stem };
    if (e.textureRole === 'albedo') existing.albedoPath = e.absolutePath;
    else if (e.textureRole === 'normal') existing.normalPath = e.absolutePath;
    else if (e.textureRole === 'roughness') existing.roughnessPath = e.absolutePath;
    else if (e.textureRole === 'metallic') existing.metallicPath = e.absolutePath;
    else if (e.textureRole === 'orm') existing.ormPath = e.absolutePath;
    pbrMap.set(stem, existing);
  }

  const manifest: VaultManifest = {
    schemaVersion: '1.0',
    vaultRoot,
    scannedAt: new Date().toISOString(),
    entries,
    pbrSets: Array.from(pbrMap.values()),
    countsByCategory,
  };

  const manifestPath = resolveVaultSafePath(vaultRoot, 'vault_manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

function extractFirstDownloadUrl(
  filesTree: Record<string, unknown>,
  preferredExtensions: string[],
): { url: string; ext: string } | null {
  const queue: unknown[] = [filesTree];
  while (queue.length > 0) {
    const cur = queue.shift();
    if (!cur || typeof cur !== 'object') continue;
    const rec = cur as Record<string, unknown>;
    if (typeof rec.url === 'string' && rec.url.startsWith('https://')) {
      const lower = rec.url.toLowerCase();
      for (const ext of preferredExtensions) {
        if (lower.endsWith(ext)) {
          return { url: rec.url, ext };
        }
      }
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === 'object') {
        queue.push(val);
      }
    }
  }
  return null;
}

function pickTextureFileMap(
  filesTree: Record<string, unknown>,
): Array<{ roleSuffix: string; url: string; ext: string }> {
  const chosen: Array<{ roleSuffix: string; url: string; ext: string }> = [];
  const channelDefs: Array<{ keys: string[]; roleSuffix: string; exts: string[] }> = [
    { keys: ['Diffuse', 'diff', 'col', 'Albedo'], roleSuffix: 'Albedo', exts: ['.png', '.jpg'] },
    { keys: ['nor_gl', 'nor_dx', 'Normal'], roleSuffix: 'Normal', exts: ['.png', '.jpg'] },
    { keys: ['Rough', 'roughness'], roleSuffix: 'Roughness', exts: ['.png', '.jpg'] },
    { keys: ['arm', 'ARM'], roleSuffix: 'ORM', exts: ['.png', '.jpg'] },
  ];

  for (const ch of channelDefs) {
    for (const k of ch.keys) {
      const node = filesTree[k];
      if (!node || typeof node !== 'object') continue;
      const resNode =
        (node as Record<string, unknown>)['2k'] ??
        (node as Record<string, unknown>)['1k'] ??
        node;
      if (resNode && typeof resNode === 'object') {
        const found = extractFirstDownloadUrl(resNode as Record<string, unknown>, ch.exts);
        if (found) {
          chosen.push({ roleSuffix: ch.roleSuffix, url: found.url, ext: found.ext });
          break;
        }
      }
    }
  }
  return chosen;
}

export interface StarterPackCacheResult {
  ok: boolean;
  offline: boolean;
  downloadedCount: number;
  cachedCount: number;
  downloadedFiles: string[];
  errors: string[];
  attribution: string;
  manifest: VaultManifest;
}

/**
 * Pre-downloads starter CC0 Poly Haven HDRIs & 2K PBR textures into `asset_vault/cache/`.
 * Gracefully degrades on offline machines without throwing or faking downloads.
 */
export async function cacheStarterPolyHavenPack(
  customRoot?: string,
  client = new PolyHavenClient({ timeoutMs: 8_000 }),
  signal?: AbortSignal,
): Promise<StarterPackCacheResult> {
  const { vaultRoot } = ensureAssetVaultStructure(customRoot);
  let downloadedCount = 0;
  let cachedCount = 0;
  const downloadedFiles: string[] = [];
  const errors: string[] = [];
  let offline = false;

  for (const starter of STARTER_POLYHAVEN_PACK) {
    if (signal?.aborted) {
      break;
    }
    try {
      let targetId = starter.preferredId;
      let filesTree: Record<string, unknown> | null = null;
      try {
        filesTree = await client.getAssetFiles(targetId, signal);
      } catch {
        const candidates = await client.listAssets(
          starter.assetType,
          starter.fallbackCategories,
          signal,
        );
        if (candidates.length > 0) {
          targetId = candidates[0].id;
          filesTree = await client.getAssetFiles(targetId, signal);
        }
      }

      if (!filesTree) {
        errors.push(`No Poly Haven files metadata resolved for ${starter.key}`);
        continue;
      }

      if (starter.assetType === 'hdris') {
        const hdriRoot =
          (filesTree.hdri as Record<string, unknown> | undefined)?.['2k'] ??
          (filesTree.hdri as Record<string, unknown> | undefined)?.['1k'] ??
          filesTree;
        const found = extractFirstDownloadUrl(hdriRoot as Record<string, unknown>, ['.hdr', '.exr']);
        if (!found) {
          errors.push(`No 2K/1K HDRI file URL found for ${targetId}`);
          continue;
        }
        const relOut = `${starter.targetSubdir}/${targetId}_2k${found.ext}`;
        const destAbs = resolveVaultSafePath(vaultRoot, relOut);
        if (fs.existsSync(destAbs) && fs.statSync(destAbs).size > 0) {
          cachedCount += 1;
          downloadedFiles.push(relOut);
          continue;
        }
        const dl = await client.downloadAssetFile(found.url, signal);
        fs.mkdirSync(path.dirname(destAbs), { recursive: true });
        fs.writeFileSync(destAbs, dl.bytes);
        downloadedCount += 1;
        downloadedFiles.push(relOut);
      } else {
        const maps = pickTextureFileMap(filesTree);
        if (maps.length === 0) {
          errors.push(`No 2K PBR texture maps found for ${targetId}`);
          continue;
        }
        for (const m of maps) {
          if (signal?.aborted) break;
          const relOut = `${starter.targetSubdir}/${targetId}_${m.roleSuffix}${m.ext}`;
          const destAbs = resolveVaultSafePath(vaultRoot, relOut);
          if (fs.existsSync(destAbs) && fs.statSync(destAbs).size > 0) {
            cachedCount += 1;
            downloadedFiles.push(relOut);
            continue;
          }
          const dl = await client.downloadAssetFile(m.url, signal);
          fs.mkdirSync(path.dirname(destAbs), { recursive: true });
          fs.writeFileSync(destAbs, dl.bytes);
          downloadedCount += 1;
          downloadedFiles.push(relOut);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${starter.key}: ${msg}`);
      if (/fetch failed|enotfound|etimedout|econnrefused|network|abort/i.test(msg)) {
        offline = true;
        break;
      }
    }
  }

  const manifest = scanAssetVault(vaultRoot);
  return {
    ok: errors.length === 0 || downloadedCount > 0 || cachedCount > 0,
    offline,
    downloadedCount,
    cachedCount,
    downloadedFiles,
    errors,
    attribution: POLY_HAVEN_ATTRIBUTION,
    manifest,
  };
}
