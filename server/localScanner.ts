import fs from 'node:fs';
import path from 'node:path';
import type { DaemonConfig, GgufSecurityReport, LocalGgufFile } from '../shared/types.ts';
import { detectModelCapabilities } from '../shared/modelCapabilities.ts';
import { estimateVramGb, extractQuantization } from './hfService.ts';
import {
  getCachedGgufScan,
  readGgufArchitectureMetadata,
  readGgufCapabilityHints,
  scanGgufFile,
} from './ggufSecurityScanner.ts';
import {
  estimateComputeOverheadGb,
  estimateKvCacheGb,
  measureGgufDiskSize,
} from './autoTunerService.ts';

const MAX_SCAN_DEPTH = 3;
const MAX_FILES = 200;

function suggestLocalAlias(filename: string): string {
  const withoutExt = filename.replace(/\.gguf$/i, '');
  const cleaned = withoutExt
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase()
    .slice(0, 64);
  return /^[a-zA-Z0-9]/.test(cleaned) ? cleaned : `local-${cleaned}`;
}

export function scanLocalGgufFiles(config: DaemonConfig): {
  modelsDir: string;
  resolvedDir: string;
  exists: boolean;
  files: LocalGgufFile[];
} {
  const configuredDir = config.modelsDir || './models';
  const resolvedDir = path.resolve(process.cwd(), configuredDir);

  if (!fs.existsSync(resolvedDir)) {
    return {
      modelsDir: configuredDir,
      resolvedDir,
      exists: false,
      files: [],
    };
  }

  let realBaseDir: string;
  try {
    realBaseDir = fs.realpathSync(resolvedDir);
  } catch {
    return {
      modelsDir: configuredDir,
      resolvedDir,
      exists: false,
      files: [],
    };
  }

  // Map normalized paths to registered aliases so user immediately sees which files are already configured
  const aliasByPath = new Map<string, string[]>();
  const aliasByFilename = new Map<string, string[]>();
  for (const model of Object.values(config.models)) {
    if (model.ggufPath) {
      const abs = path.resolve(process.cwd(), model.ggufPath);
      const list = aliasByPath.get(abs) || [];
      list.push(model.alias);
      aliasByPath.set(abs, list);

      const base = path.basename(model.ggufPath).toLowerCase();
      const fnList = aliasByFilename.get(base) || [];
      fnList.push(model.alias);
      aliasByFilename.set(base, fnList);
    }
  }

  const found: LocalGgufFile[] = [];

  const walk = (dir: string, depth: number) => {
    if (depth > MAX_SCAN_DEPTH || found.length >= MAX_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (found.length >= MAX_FILES) break;
      if (entry.isSymbolicLink()) continue; // skip symlinks to avoid traversal/loops

      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.gguf')) {
        try {
          const realFile = fs.realpathSync(fullPath);
          if (!realFile.startsWith(realBaseDir + path.sep)) continue;
          const stat = fs.statSync(fullPath);
          const relToCwd = path.relative(process.cwd(), fullPath);
          const relativePath =
            !relToCwd.startsWith('..') && !path.isAbsolute(relToCwd)
              ? `./${relToCwd.split(path.sep).join('/')}`
              : fullPath;

          const matched = new Set<string>([
            ...(aliasByPath.get(fullPath) || []),
            ...(aliasByFilename.get(entry.name.toLowerCase()) || []),
          ]);

          let securityScan: GgufSecurityReport | undefined;
          try {
            if (config.ggufSecurityScan) {
              securityScan = scanGgufFile(fullPath, { displayPath: relativePath });
            } else {
              securityScan = getCachedGgufScan(fullPath) ?? undefined;
            }
          } catch {
            // Keep file entry even if passive scan could not open file
          }

          const hints = readGgufCapabilityHints(fullPath);
          const suggestedAlias = suggestLocalAlias(entry.name);
          const isMmproj = entry.name.toLowerCase().includes('mmproj');
          const detectedCaps = detectModelCapabilities({
            alias: suggestedAlias,
            filename: entry.name,
            ggufPath: relativePath,
            architecture: hints?.architecture ?? securityScan?.architecture ?? null,
            modelName: hints?.modelName ?? null,
            chatTemplate: hints?.chatTemplate ?? null,
            hasVisionEncoder: hints?.hasVisionEncoder ?? false,
          });

          const measuredDisk = measureGgufDiskSize(fullPath);
          const combinedBytes = measuredDisk ? measuredDisk.totalBytes : stat.size;
          let localEstVramGb = estimateVramGb(combinedBytes, { isMmproj });
          if (!isMmproj) {
            const archMeta = readGgufArchitectureMetadata(
              measuredDisk?.primaryShardPath || fullPath
            );
            if (archMeta && (archMeta.totalKvHeadsAcrossLayers || archMeta.kvLoraRank)) {
              const weightsGb = combinedBytes / 1024 ** 3;
              const defaultCtx = Math.min(8192, archMeta.contextLength ?? 8192);
              const { kvGb } = estimateKvCacheGb({
                ctxSize: defaultCtx,
                cacheTypeK: 'q8_0',
                cacheTypeV: 'q8_0',
                ggufMeta: archMeta,
                flashAttn: 'on',
              });
              const overheadGb = estimateComputeOverheadGb(weightsGb, 1024, 256, true);
              localEstVramGb = Number((weightsGb + kvGb + overheadGb).toFixed(1));
            }
          }

          found.push({
            filename: entry.name,
            relativePath,
            absolutePath: fullPath,
            sizeBytes: combinedBytes,
            quant: isMmproj ? 'MMPROJ' : extractQuantization(entry.name),
            estimatedVramGb: localEstVramGb,
            suggestedAlias,
            registeredAliases: Array.from(matched),
            modifiedAt: stat.mtimeMs,
            detectedArchitecture: hints?.architecture ?? securityScan?.architecture ?? null,
            detectedCapabilities: detectedCaps.capabilities,
            securityScan,
          });
        } catch {
          // ignore unreadable file
        }
      }
    }
  };

  walk(resolvedDir, 0);

  // Auto-pair sibling mmproj*.gguf files in the same directory with their vision model GGUF
  const mmprojByDir = new Map<string, LocalGgufFile[]>();
  for (const f of found) {
    if (f.quant === 'MMPROJ') {
      const dir = path.dirname(f.relativePath);
      const list = mmprojByDir.get(dir) || [];
      list.push(f);
      mmprojByDir.set(dir, list);
    }
  }
  for (const f of found) {
    if (f.quant === 'MMPROJ') continue;
    const dir = path.dirname(f.relativePath);
    const candidates = mmprojByDir.get(dir);
    if (!candidates || candidates.length === 0) continue;
    const stemTokens = f.filename
      .toLowerCase()
      .replace(/\.gguf$/i, '')
      .split(/[-_.]+/)
      .filter((t) => t.length >= 3 && !/^(q\d|iq\d|f16|f32|bf16|instruct|chat|gguf)$/.test(t));
    let best: LocalGgufFile | null = null;
    let bestScore = -1;
    for (const cand of candidates) {
      const lower = cand.filename.toLowerCase();
      const score = stemTokens.reduce((acc, tok) => (lower.includes(tok) ? acc + 1 : acc), 0);
      if (score > bestScore) {
        bestScore = score;
        best = cand;
      }
    }
    if (best && (bestScore >= 1 || candidates.length === 1)) {
      f.detectedMmprojPath = best.relativePath;
      const reDetected = detectModelCapabilities({
        alias: f.suggestedAlias,
        filename: f.filename,
        ggufPath: f.relativePath,
        architecture: f.detectedArchitecture ?? null,
        hasSiblingMmproj: true,
      });
      f.detectedCapabilities = reDetected.capabilities;
    }
  }

  found.sort((a, b) => b.modifiedAt - a.modifiedAt);

  return {
    modelsDir: configuredDir,
    resolvedDir,
    exists: true,
    files: found,
  };
}
