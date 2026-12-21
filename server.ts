import { execFile } from 'node:child_process';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { ApplicationCore } from './src/core/appCore.ts';
import { POLY_HAVEN_ATTRIBUTION } from './src/core/assetLibrary.ts';
import {
  cacheStarterPolyHavenPack,
  ensureAssetVaultStructure,
  getDefaultAssetVaultRoot,
  scanAssetVault,
} from './src/core/assetVaultFs.ts';
import { isTrustedOrigin } from './src/core/security.ts';

const PORT = Number(process.env.PORT || 3000);
const BIND_HOST = process.env.GAMEFORGE_BIND_HOST || '0.0.0.0';
const core = new ApplicationCore();

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '4mb' }));

  // Localhost-first Origin & security headers guard for /api/*
  app.use('/api', (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    const host = typeof req.headers.host === 'string' ? req.headers.host : undefined;
    if (!isTrustedOrigin(origin, host)) {
      res.status(403).json({
        error: `Untrusted origin rejected by local studio security policy: ${origin}`,
      });
      return;
    }
    next();
  });

  // 1. System & Hardware Snapshot
  app.get('/api/system/snapshot', async (req, res) => {
    try {
      const economy = req.query.economy === 'true';
      const snapshot = await core.getSystemSnapshot(economy);
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 2. Update Installation Paths
  app.post('/api/system/paths', (req, res) => {
    try {
      const body = req.body as Record<string, unknown>;
      const updated = core.updateInstallPaths({
        unrealEnginePath:
          typeof body.unrealEnginePath === 'string' ? body.unrealEnginePath : undefined,
        modelsDirectory:
          typeof body.modelsDirectory === 'string' ? body.modelsDirectory : undefined,
        projectsDirectory:
          typeof body.projectsDirectory === 'string' ? body.projectsDirectory : undefined,
        blenderPath:
          typeof body.blenderPath === 'string' ? body.blenderPath : undefined,
        ollamaEndpoint:
          typeof body.ollamaEndpoint === 'string' ? body.ollamaEndpoint : undefined,
      });
      res.json({ paths: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 2.5 Get persisted installer state
  app.get('/api/installer/state', (_req, res) => {
    try {
      const state = core.getSavedInstallState();
      res.json({ state });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 3. Synchronous 20-stage installer verification
  app.post('/api/installer/run', async (req, res) => {
    try {
      const snap = core.getInstallerTaskSnapshot();
      if (snap.running) {
        res.status(409).json({
          error: 'An installer verification run is already in progress.',
          runId: snap.runId,
          conflict: true,
        });
        return;
      }
      const body = (req.body ?? {}) as { economyMode?: boolean };
      const result = await core.runInstallerStages(Boolean(body.economyMode));
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 3.1 Start background installer task with duplicate lock
  app.post('/api/installer/start', (req, res) => {
    const body = (req.body ?? {}) as { economyMode?: boolean };
    const started = core.startInstallerTask(Boolean(body.economyMode));
    if (started.conflict) {
      res.status(409).json({
        error: started.message ?? 'Installer run already active.',
        runId: started.runId,
        conflict: true,
      });
      return;
    }
    res.status(202).json(started);
  });

  // 3.2 Cancel active installer task
  app.post('/api/installer/cancel', (_req, res) => {
    res.json(core.cancelInstallerTask());
  });

  // 3.3 Current installer progress snapshot
  app.get('/api/installer/progress', (_req, res) => {
    res.json(core.getInstallerTaskSnapshot());
  });

  // 3.4 SSE stream for live installer progress
  app.get('/api/installer/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (name: string, payload: unknown) => {
      res.write(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const snap = core.getInstallerTaskSnapshot();
    if (snap.latestEvent) {
      sendEvent('progress', snap.latestEvent);
      if (
        snap.latestEvent.status === 'completed' ||
        snap.latestEvent.status === 'failed' ||
        snap.latestEvent.status === 'cancelled'
      ) {
        sendEvent('done', { event: snap.latestEvent, result: snap.result });
        res.end();
        return;
      }
    }

    const unsubscribe = core.subscribeInstallerEvents((ev) => {
      sendEvent('progress', ev);
      if (ev.status === 'completed' || ev.status === 'failed' || ev.status === 'cancelled') {
        const current = core.getInstallerTaskSnapshot();
        sendEvent('done', { event: ev, result: current.result });
        unsubscribe();
        res.end();
      }
    });

    req.on('close', () => {
      unsubscribe();
    });
  });

  // 4. List all generated projects on disk (enriched with trace & acceptanceReport)
  app.get('/api/projects', (_req, res) => {
    try {
      const projects = core.projectManager.listProjects().map((record) => {
        let trace: unknown = null;
        let acceptanceReport: unknown = null;
        try {
          trace = JSON.parse(core.projectManager.readProjectFile(record.slug, 'pipeline_state.json'));
        } catch {
          trace = null;
        }
        try {
          acceptanceReport = JSON.parse(core.projectManager.readProjectFile(record.slug, 'acceptance_report.json'));
        } catch {
          acceptanceReport = null;
        }
        return {
          ...record,
          trace,
          acceptanceReport,
        };
      });
      res.json({ projects });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 4.1 Persistent Background Jobs & Resume
  app.get('/api/jobs', (_req, res) => {
    try {
      res.json(core.getJobState());
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/jobs/:id/resume', (req, res) => {
    try {
      const resumed = core.resumeIncompleteJob(req.params.id);
      res.status(resumed.started ? 202 : 400).json(resumed);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 4.2 Asset Vault Scan & Poly Haven CC0 Starter Pack Download (zero API key required)
  app.get('/api/vault', (_req, res) => {
    try {
      const manifest = scanAssetVault();
      res.json({
        manifest,
        attribution: `${POLY_HAVEN_ATTRIBUTION} (CC0)`,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/vault/download-starter', async (_req, res) => {
    try {
      ensureAssetVaultStructure();
      const result = await cacheStarterPolyHavenPack();
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 4.3 Open allowed local workspace/vault directory
  app.post('/api/system/open-folder', (req, res) => {
    try {
      const body = (req.body ?? {}) as { targetPath?: string };
      const rawTarget = typeof body.targetPath === 'string' ? body.targetPath.trim() : 'projects';
      const projectsRoot = path.resolve(core.projectManager.getProjectsRoot());
      const vaultRoot = path.resolve(getDefaultAssetVaultRoot());
      const homeStudioRoot = path.resolve(os.homedir(), '.GameForgeAI');
      const dataRoot = path.resolve(projectsRoot, '..');

      let resolved = projectsRoot;
      if (rawTarget.toLowerCase() === 'vault') {
        ensureAssetVaultStructure();
        resolved = vaultRoot;
      } else if (rawTarget.toLowerCase() === 'projects' || rawTarget === '') {
        fs.mkdirSync(projectsRoot, { recursive: true });
        resolved = projectsRoot;
      } else {
        const candidate = path.resolve(rawTarget);
        const allowedRoots = [projectsRoot, vaultRoot, homeStudioRoot, dataRoot];
        const ok = allowedRoots.some(
          (r) => candidate === r || candidate.startsWith(`${r}${path.sep}`),
        );
        if (!ok) {
          res.status(403).json({
            error: 'Requested path is outside allowed GameForgeAI workspace or ~/.GameForgeAI directories.',
          });
          return;
        }
        resolved = candidate;
      }

      if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
        res.status(404).json({ error: 'Target folder does not exist.' });
        return;
      }

      if (process.platform === 'win32') {
        execFile('explorer.exe', [resolved], { windowsHide: true }, () => undefined);
      } else if (process.platform === 'darwin') {
        execFile('open', [resolved], () => undefined);
      } else if (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) {
        execFile('xdg-open', [resolved], () => undefined);
      }

      res.json({ ok: true, path: resolved });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 5. Generate & verify a real UE5 game project synchronously
  app.post('/api/projects/generate', async (req, res) => {
    try {
      const body = req.body as {
        prompt?: string;
        economyMode?: boolean;
        clarifications?: Record<string, string>;
        customProjectName?: string;
        skipIfConflicts?: boolean;
      };

      if (!body.prompt || typeof body.prompt !== 'string' || body.prompt.trim().length < 8) {
        res.status(400).json({
          error: 'Please enter a valid game description (minimum 8 characters).',
        });
        return;
      }

      const result = await core.createAndVerifyGameProject({
        prompt: body.prompt,
        economyMode: Boolean(body.economyMode),
        clarifications: body.clarifications as Parameters<
          typeof core.createAndVerifyGameProject
        >[0]['clarifications'],
        customProjectName: body.customProjectName,
        skipIfConflicts: Boolean(body.skipIfConflicts),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 5.1 Start background project generation task with SSE + Cancel support
  app.post('/api/projects/start', (req, res) => {
    const body = req.body as {
      prompt?: string;
      economyMode?: boolean;
      clarifications?: Record<string, string>;
      customProjectName?: string;
      skipIfConflicts?: boolean;
    };

    if (!body.prompt || typeof body.prompt !== 'string' || body.prompt.trim().length < 8) {
      res.status(400).json({
        error: 'Please enter a valid game description (minimum 8 characters).',
      });
      return;
    }

    const started = core.startProjectGenerationTask({
      prompt: body.prompt,
      economyMode: Boolean(body.economyMode),
      clarifications: body.clarifications as Parameters<
        typeof core.startProjectGenerationTask
      >[0]['clarifications'],
      customProjectName: body.customProjectName,
      skipIfConflicts: Boolean(body.skipIfConflicts),
    });

    if (started.conflict) {
      res.status(409).json({
        error: started.message ?? 'Project generation already in progress.',
        runId: started.runId,
        conflict: true,
      });
      return;
    }
    res.status(202).json(started);
  });

  // 5.2 Cancel active project generation
  app.post('/api/projects/cancel', (_req, res) => {
    res.json(core.cancelProjectGenerationTask());
  });

  // 5.3 Current project generation task snapshot
  app.get('/api/projects/progress', (_req, res) => {
    res.json(core.getProjectTaskSnapshot());
  });

  // 5.4 SSE stream for live project generation progress
  app.get('/api/projects/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (name: string, payload: unknown) => {
      res.write(`event: ${name}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const snap = core.getProjectTaskSnapshot();
    if (snap.latestEvent) {
      sendEvent('progress', snap.latestEvent);
      if (snap.latestEvent.status !== 'running') {
        sendEvent('done', { event: snap.latestEvent, result: snap.result });
        res.end();
        return;
      }
    }

    const unsubscribe = core.subscribeProjectEvents((ev) => {
      sendEvent('progress', ev);
      if (ev.status !== 'running') {
        const current = core.getProjectTaskSnapshot();
        sendEvent('done', { event: ev, result: current.result });
        unsubscribe();
        res.end();
      }
    });

    req.on('close', () => {
      unsubscribe();
    });
  });

  // 6.1 Modify existing project from follow-up prompt (sync & background SSE)
  app.post('/api/projects/:slug/modify', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { modificationPrompt?: string; economyMode?: boolean };
      if (!body.modificationPrompt || typeof body.modificationPrompt !== 'string' || body.modificationPrompt.trim().length < 4) {
        res.status(400).json({ error: 'Please describe the requested modification (minimum 4 characters).' });
        return;
      }
      const result = await core.modifyGameProject({
        projectSlug: req.params.slug,
        modificationPrompt: body.modificationPrompt.trim(),
        economyMode: Boolean(body.economyMode),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/projects/:slug/modify/start', (req, res) => {
    const body = (req.body ?? {}) as { modificationPrompt?: string; economyMode?: boolean };
    if (!body.modificationPrompt || typeof body.modificationPrompt !== 'string' || body.modificationPrompt.trim().length < 4) {
      res.status(400).json({ error: 'Please describe the requested modification (minimum 4 characters).' });
      return;
    }
    const started = core.startProjectModifyTask({
      projectSlug: req.params.slug,
      modificationPrompt: body.modificationPrompt.trim(),
      economyMode: Boolean(body.economyMode),
    });
    if (started.conflict) {
      res.status(409).json({
        error: started.message ?? 'A game pipeline run is already in progress.',
        runId: started.runId,
        conflict: true,
      });
      return;
    }
    res.status(202).json(started);
  });

  // 6.2 Delete saved project safely
  app.delete('/api/projects/:slug', (req, res) => {
    try {
      const deleted = core.projectManager.deleteProject(req.params.slug);
      if (!deleted) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      res.json({ deleted: true, slug: req.params.slug });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 6. Get specific project metadata, file list, and saved trace/acceptance artifacts
  app.get('/api/projects/:slug', (req, res) => {
    try {
      const found = core.projectManager.getProject(req.params.slug);
      if (!found) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      let trace: unknown = null;
      let acceptanceReport: unknown = null;
      try {
        trace = JSON.parse(core.projectManager.readProjectFile(req.params.slug, 'pipeline_state.json'));
      } catch {
        trace = null;
      }
      try {
        acceptanceReport = JSON.parse(core.projectManager.readProjectFile(req.params.slug, 'acceptance_report.json'));
      } catch {
        acceptanceReport = null;
      }
      res.json({ ...found, trace, acceptanceReport });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 7. Read single project file safely
  app.get('/api/projects/:slug/file', (req, res) => {
    try {
      const relPath = req.query.path;
      if (typeof relPath !== 'string' || !relPath) {
        res.status(400).json({ error: 'Missing path query parameter.' });
        return;
      }
      const content = core.projectManager.readProjectFile(req.params.slug, relPath);
      res.json({ relativePath: relPath, content });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 8. Re-run Auto QA + Error Repair on an existing project
  app.post('/api/projects/:slug/qa', async (req, res) => {
    try {
      const found = core.projectManager.getProject(req.params.slug);
      if (!found) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      const { record, files } = found;
      const loadedFiles = files
        .filter((f) => !f.relativePath.startsWith('backups/') && !f.relativePath.startsWith('Exports/'))
        .map((f) => {
          const content = core.projectManager.readProjectFile(record.slug, f.relativePath);
          let category: 'uproject' | 'config' | 'cpp_header' | 'cpp_source' | 'build_cs' | 'blender_py' | 'ue_python' | 'spec' | 'test' = 'spec';
          if (f.relativePath.endsWith('.uproject')) category = 'uproject';
          else if (f.relativePath.endsWith('.ini')) category = 'config';
          else if (f.relativePath.endsWith('.Build.cs') || f.relativePath.endsWith('.Target.cs')) category = 'build_cs';
          else if (f.relativePath.includes('/Tests/')) category = 'test';
          else if (f.relativePath.endsWith('.h')) category = 'cpp_header';
          else if (f.relativePath.endsWith('.cpp')) category = 'cpp_source';
          else if (f.relativePath.startsWith('Assets/BlenderScripts/')) category = 'blender_py';
          else if (f.relativePath.startsWith('Content/Python/')) category = 'ue_python';

          return {
            relativePath: f.relativePath,
            content,
            category,
          };
        });

      const paths = core.getInstallPaths();
      const toolchain = await core.buildManager.detectToolchain(
        paths.unrealEnginePath,
        paths.blenderPath,
      );

      let report = core.autoQA.runVerification(record.specification, loadedFiles, {
        unrealEngineDetected: toolchain.unrealEngineFound,
        compileCheckExecuted: false,
        assetLimitations: record.qaReport?.remainingLimitations ?? [],
      });

      if (!report.overallPassed) {
        const snapshot = await core.getSystemSnapshot();
        const repaired = await core.errorRepair.repairProjectWithAI(
          record.specification,
          loadedFiles,
          report,
          {
            modelManager: core.modelManager,
            coderModelTag: snapshot.selectedModels.coder.ollamaTag,
            enforceSequentialSwap: snapshot.selectedModels.enforceSequentialSwap,
          },
        );
        report = repaired.report;
      }

      res.json({ report, toolchain });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 9. Attempt Win64 UE5 executable packaging
  app.post('/api/projects/:slug/export-win64', async (req, res) => {
    try {
      const paths = core.getInstallPaths();
      const toolchain = await core.buildManager.detectToolchain(
        paths.unrealEnginePath,
        paths.blenderPath,
      );
      const exportResult = await core.exportManager.packageWin64(
        req.params.slug,
        core.projectManager,
        toolchain,
      );
      res.json(exportResult);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 10. Download complete UE5 Project source archive (.zip)
  app.get('/api/projects/:slug/export-zip', async (req, res) => {
    try {
      const bundle = await core.exportManager.createProjectZipBundle(
        req.params.slug,
        core.projectManager,
      );
      if (!bundle.ok || !bundle.zipBuffer) {
        res.status(404).json({ error: bundle.message });
        return;
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${bundle.fileName}"`,
      );
      res.send(bundle.zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 11. Download Native Windows Studio (Tauri + Rust + PS1 Installer) Source Bundle
  app.get('/api/studio/windows-bundle', async (_req, res) => {
    try {
      const bundle = await core.exportManager.createWindowsStudioBundle(process.cwd());
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${bundle.fileName}"`,
      );
      res.send(bundle.zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 12. Execution Logs
  app.get('/api/logs', (req, res) => {
    const slug = typeof req.query.slug === 'string' ? req.query.slug : undefined;
    res.json({ entries: core.logger.getEntries(slug) });
  });

  // Vite middleware in dev, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, BIND_HOST, () => {
    console.log(`GAMEFORGE AI Studio running on http://localhost:${PORT} (bind ${BIND_HOST})`);
  });
}

startServer();
