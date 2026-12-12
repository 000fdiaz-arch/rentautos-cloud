import { build } from 'esbuild';
import path from 'node:path';
export async function loadFleetTs(file) {
  const result = await build({ entryPoints: [path.resolve(file)], bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
