import fs from 'node:fs';
import path from 'node:path';
import { AssetPipeline } from '../../src/core/assetPipeline.ts';
import { PromptUnderstandingEngine } from '../../src/core/promptEngine.ts';

const outDir = path.resolve(process.cwd(), 'blender-ci-output');
fs.rmSync(outDir, { recursive: true, force: true });

const spec = new PromptUnderstandingEngine().extractDeterministicSpecification(
  'Create a 3D open world city with cars, trees, and rocks.',
);
const { files } = new AssetPipeline().generateAssetScripts(spec);
const blenderScripts = files.filter((f) => f.category === 'blender_py');

for (const script of blenderScripts) {
  const abs = path.join(outDir, script.relativePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, script.content, 'utf8');
}

console.log(`Generated ${blenderScripts.length} Blender verification script(s) under ${outDir}`);
