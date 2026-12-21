import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { BackgroundJobRecord, JobStateStore } from './types';

export function getDefaultGameForgeHome(): string {
  return path.join(os.homedir(), '.GameForgeAI');
}

export function getJobStateFilePath(customBaseDir?: string): string {
  const baseDir = customBaseDir && customBaseDir.trim().length > 0
    ? path.resolve(customBaseDir)
    : getDefaultGameForgeHome();
  return path.join(baseDir, 'job_state.json');
}

export function createEmptyJobStateStore(): JobStateStore {
  return {
    schemaVersion: '1.0',
    updatedAt: new Date().toISOString(),
    jobs: [],
  };
}

export function loadJobState(customBaseDir?: string): JobStateStore {
  const filePath = getJobStateFilePath(customBaseDir);
  if (!fs.existsSync(filePath)) {
    return createEmptyJobStateStore();
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<JobStateStore>;
    if (parsed && Array.isArray(parsed.jobs)) {
      return {
        schemaVersion: '1.0',
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        jobs: parsed.jobs,
      };
    }
  } catch {
    // Fall back to empty store if corrupted
  }
  return createEmptyJobStateStore();
}

export function saveJobState(store: JobStateStore, customBaseDir?: string): JobStateStore {
  const filePath = getJobStateFilePath(customBaseDir);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const nextStore: JobStateStore = {
    schemaVersion: '1.0',
    updatedAt: new Date().toISOString(),
    jobs: store.jobs.slice(0, 50),
  };
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(nextStore, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
  return nextStore;
}

export function upsertJobRecord(
  record: BackgroundJobRecord,
  customBaseDir?: string,
): JobStateStore {
  const store = loadJobState(customBaseDir);
  const idx = store.jobs.findIndex((j) => j.jobId === record.jobId);
  const updatedJobs = [...store.jobs];
  if (idx >= 0) {
    updatedJobs[idx] = { ...record, updatedAt: new Date().toISOString() };
  } else {
    updatedJobs.unshift({ ...record, updatedAt: new Date().toISOString() });
  }
  return saveJobState(
    {
      schemaVersion: '1.0',
      updatedAt: new Date().toISOString(),
      jobs: updatedJobs,
    },
    customBaseDir,
  );
}

export function markInterruptedJobsOnBoot(customBaseDir?: string): JobStateStore {
  const store = loadJobState(customBaseDir);
  let changed = false;
  const now = new Date().toISOString();
  const nextJobs = store.jobs.map((job) => {
    if (job.status === 'running' || job.status === 'queued') {
      changed = true;
      return {
        ...job,
        status: 'interrupted' as const,
        updatedAt: now,
        detail: `${job.detail} (paused by previous exit — ready to resume)`,
      };
    }
    return job;
  });
  if (!changed) {
    return store;
  }
  return saveJobState(
    {
      schemaVersion: '1.0',
      updatedAt: now,
      jobs: nextJobs,
    },
    customBaseDir,
  );
}

export function detectIncompleteJobs(customBaseDir?: string): BackgroundJobRecord[] {
  const store = loadJobState(customBaseDir);
  return store.jobs.filter(
    (j) => j.status === 'running' || j.status === 'queued' || j.status === 'interrupted',
  );
}
