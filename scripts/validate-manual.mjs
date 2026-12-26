import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { validateManifest, zipProvider, prepareMap } from '../src/lib/archive.js';
import { spawnSync } from 'node:child_process';
import { resolvePath } from '../src/lib/archive.js';
const root = new URL('../public/manual/', import.meta.url);
const manifest = validateManifest(JSON.parse(await readFile(new URL('versions.json', root), 'utf8')));
for (const version of manifest.versions) {
  const file = new URL(version.id + '.zip', root);
  const provider = await zipProvider(new Uint8Array(await readFile(file)), version.id, true);
  const maps = provider.paths.filter(p => p.startsWith('maps/') && p.endsWith('.tmj'));
  if (!maps.length) throw new Error('No maps in ' + fileURLToPath(file));
  for (const path of maps) await prepareMap(provider, path);
  for (const path of provider.paths.filter(p => p.endsWith('.tsj'))) {
    const ts = JSON.parse(await provider.text(path));
    for (const tile of ts.tiles || []) if (tile.image && !provider.has(resolvePath(path, tile.image))) throw new Error(`Missing image in ${path}: ${tile.image}`);
    if (!Array.isArray(ts.tiles)) throw new Error(`Invalid image collection: ${path}`);
  }
  const svgs = [];
  for (const path of provider.paths.filter(p => p.endsWith('.svg'))) svgs.push([path, await provider.text(path)]);
  const result = spawnSync('python3', [fileURLToPath(new URL('./validate-svg.py', import.meta.url))], {
    input: JSON.stringify(svgs),
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024
  });
  if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr);
  console.log(`${version.id}: ${maps.length} maps validated; ZIP integrity passed`);
  provider.dispose();
}
