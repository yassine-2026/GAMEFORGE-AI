import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { promisify } from 'node:util';
import type { GpuVendor, HardwareProfile, HardwareTier } from './types';

const execFileAsync = promisify(execFile);

function classifyTier(ramGb: number, vramGb: number): HardwareTier {
  if (ramGb >= 24 && vramGb >= 10) {
    return 'workstation';
  }
  if (ramGb >= 12 && vramGb >= 6) {
    return 'standard';
  }
  return 'economy';
}

function inferVendor(gpuName: string): GpuVendor {
  const lower = gpuName.toLowerCase();
  if (lower.includes('nvidia') || lower.includes('geforce') || lower.includes('rtx') || lower.includes('gtx') || lower.includes('quadro')) {
    return 'NVIDIA';
  }
  if (lower.includes('amd') || lower.includes('radeon')) {
    return 'AMD';
  }
  if (lower.includes('intel') || lower.includes('uhd') || lower.includes('iris') || lower.includes('arc')) {
    return 'Intel';
  }
  return 'Unknown';
}

function createAbortError(message = 'Hardware detection aborted.'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createAbortError();
  }
}

async function probeGpu(
  signal?: AbortSignal,
): Promise<{ name: string; vendor: GpuVendor; vramGb: number; cuda: boolean }> {
  throwIfAborted(signal);
  // 1. Try nvidia-smi first (works on both Windows & Linux with NVIDIA drivers)
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 2500, signal },
    );
    const firstLine = stdout.trim().split('\n')[0];
    if (firstLine) {
      const [rawName, rawMemMb] = firstLine.split(',').map((s) => s.trim());
      const vramGb = Number(((Number(rawMemMb) || 0) / 1024).toFixed(1));
      return {
        name: rawName || 'NVIDIA GPU',
        vendor: 'NVIDIA',
        vramGb,
        cuda: true,
      };
    }
  } catch {
    throwIfAborted(signal);
    // nvidia-smi not available
  }

  // 2. Windows PowerShell CIM query (no shell:true, safe execFile)
  if (process.platform === 'win32') {
    throwIfAborted(signal);
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          'Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,AdapterRAM | ConvertTo-Json',
        ],
        { timeout: 3500, signal },
      );
      const parsed = JSON.parse(stdout) as { Name?: string; AdapterRAM?: number };
      const gpuName = parsed.Name ?? 'Windows Display Adapter';
      const vramGb = parsed.AdapterRAM
        ? Number((parsed.AdapterRAM / (1024 ** 3)).toFixed(1))
        : 0;
      const vendor = inferVendor(gpuName);
      return {
        name: gpuName,
        vendor,
        vramGb,
        cuda: vendor === 'NVIDIA',
      };
    } catch {
      throwIfAborted(signal);
      // Fallback below
    }
  }

  // 3. Linux lspci check if present
  if (process.platform === 'linux') {
    throwIfAborted(signal);
    try {
      const { stdout } = await execFileAsync('lspci', ['-mm'], { timeout: 2000, signal });
      const vgaLine = stdout
        .split('\n')
        .find((l) => /VGA compatible controller|3D controller/i.test(l));
      if (vgaLine) {
        const vendor = inferVendor(vgaLine);
        return {
          name: vgaLine.slice(0, 80),
          vendor,
          vramGb: 0,
          cuda: vendor === 'NVIDIA',
        };
      }
    } catch {
      throwIfAborted(signal);
      // lspci not installed in container
    }
  }

  throwIfAborted(signal);
  return {
    name: 'No Dedicated Hardware GPU Detected (CPU / Virtual Environment)',
    vendor: 'Unknown',
    vramGb: 0,
    cuda: false,
  };
}

function probeDiskSpace(targetDir: string): { freeGb: number; totalGb: number } {
  try {
    const stat = fs.statfsSync(targetDir);
    const totalBytes = Number(stat.blocks) * Number(stat.bsize);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    return {
      totalGb: Number((totalBytes / 1024 ** 3).toFixed(1)),
      freeGb: Number((freeBytes / 1024 ** 3).toFixed(1)),
    };
  } catch {
    return { freeGb: 0, totalGb: 0 };
  }
}

export class HardwareDetector {
  async detect(workspaceDir = process.cwd(), signal?: AbortSignal): Promise<HardwareProfile> {
    throwIfAborted(signal);
    const cpus = os.cpus();
    const totalRamGb = Number((os.totalmem() / 1024 ** 3).toFixed(1));
    const freeRamGb = Number((os.freemem() / 1024 ** 3).toFixed(1));
    const gpu = await probeGpu(signal);
    throwIfAborted(signal);
    const disk = probeDiskSpace(workspaceDir);
    const recommendedTier = classifyTier(totalRamGb, gpu.vramGb);

    return {
      osPlatform: os.platform(),
      osRelease: os.release(),
      osArch: os.arch(),
      isWindows: os.platform() === 'win32',
      cpuModel: cpus[0]?.model ?? 'Unknown CPU',
      cpuCores: cpus.length,
      totalRamGb,
      freeRamGb,
      gpuName: gpu.name,
      gpuVendor: gpu.vendor,
      vramGb: gpu.vramGb,
      cudaSupported: gpu.cuda,
      diskFreeGb: disk.freeGb,
      diskTotalGb: disk.totalGb,
      recommendedTier,
      economyModeRecommended: recommendedTier === 'economy',
      detectedAt: new Date().toISOString(),
    };
  }
}
