import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { mapExtension, resolvePath, validateManifest, zipProvider, prepareMap } from '../src/lib/archive.js';
import { spawnSync } from 'node:child_process';
const root = new URL('../public/manual/', import.meta.url);
const manifest = validateManifest(JSON.parse(await readFile(new URL('versions.json', root), 'utf8')));
for (const version of manifest.versions) {
  const file = new URL(version.id + '.zip', root);
  const provider = await zipProvider(new Uint8Array(await readFile(file)), version.id, true);
  const extension = mapExtension(version.typeVersion);
  const maps = provider.paths.filter(p => p.startsWith('maps/') && p.endsWith(extension));
  if (!maps.length) throw new Error('No maps in ' + fileURLToPath(file));
  for (const path of maps) await prepareMap(provider, path);
  for (const path of provider.paths.filter(p => p.endsWith('.tsj'))) {
    const ts = JSON.parse(await provider.text(path));
    for (const tile of ts.tiles || []) {
      if (!tile.image) continue;
      const localImage = resolvePath(path, tile.image);
      const rootImage = resolvePath('file', tile.image);
      if (!provider.has(localImage) && !provider.has(rootImage)) throw new Error(`Missing image in ${path}: ${tile.image}`);
    }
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

// Validate the local tooltip artwork inventory as well as archive artwork.
const publicRoot = new URL('../public/', import.meta.url);
const mobManifest = JSON.parse(await readFile(new URL('mobs/manifest.json', publicRoot), 'utf8'));
const mobSvgs = [];
for (const path of Object.values(mobManifest.available)) {
  if (!/^mobs\/\d+\.svg$/.test(path)) throw new Error('Invalid local mob path: ' + path);
  mobSvgs.push([path, await readFile(new URL(path, publicRoot), 'utf8')]);
}
const mobCheck = spawnSync('python3', [fileURLToPath(new URL('./validate-svg.py', import.meta.url))], {input: JSON.stringify(mobSvgs), encoding:'utf8', maxBuffer:16*1024*1024});
if (mobCheck.error || mobCheck.status !== 0) throw new Error(mobCheck.error?.message || mobCheck.stderr);
console.log(`Local tooltip mob artwork: ${mobSvgs.length} SVGs validated`);
