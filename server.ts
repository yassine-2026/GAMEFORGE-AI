import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { ApplicationCore } from './src/core/appCore.ts';

const PORT = 3000;
const core = new ApplicationCore();

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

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

  // 2.5 Get persisted installer state (auto-transition when all 20 checks pass)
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

  // 3. Run 20-stage real installer verification
  app.post('/api/installer/run', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { economyMode?: boolean };
      const result = await core.runInstallerStages(Boolean(body.economyMode));
      res.json(result);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 4. List all generated projects on disk
  app.get('/api/projects', (_req, res) => {
    try {
      const projects = core.projectManager.listProjects();
      res.json({ projects });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // 5. Generate & verify a real UE5 game project from user prompt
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

  // 6. Get specific project metadata & file list
  app.get('/api/projects/:slug', (req, res) => {
    try {
      const found = core.projectManager.getProject(req.params.slug);
      if (!found) {
        res.status(404).json({ error: 'Project not found.' });
        return;
      }
      res.json(found);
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
        const repaired = core.errorRepair.repairProject(
          record.specification,
          loadedFiles,
          report,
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`GAMEFORGE AI Studio running on http://localhost:${PORT}`);
  });
}

startServer();
