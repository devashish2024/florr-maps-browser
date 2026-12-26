// Development-only coordinate/GID trace. No browser or rendered-image comparison.
// node scripts/trace-tile.mjs garden water 47 0 [version-id]
import { readFile } from 'node:fs/promises';
import { zipProvider, prepareMap, validateManifest } from '../src/lib/archive.js';
import { mapDrawCommands, tileFlags, tileUv } from '../src/lib/tilegeometry.js';
const [name, layerName, sx, sy, version] = process.argv.slice(2);
if (!name || !layerName || sx === undefined || sy === undefined) throw new Error('Usage: node scripts/trace-tile.mjs <map> <layer> <x> <y> [version-id]');
const root = new URL('../public/manual/', import.meta.url);
const manifest = validateManifest(JSON.parse(await readFile(new URL('versions.json', root))));
const id = version || manifest.latest;
if (!manifest.versions.some(v => v.id === id)) throw new Error('Unregistered version');
const provider = await zipProvider(new Uint8Array(await readFile(new URL(id + '.zip', root))), id, true);
const path = `maps/${name}.tmj`;
const {data, definitions} = await prepareMap(provider, path);
const x = Number(sx), y = Number(sy);
const commands = mapDrawCommands(data.layers, data.tilewidth * .75, data.tileheight * .75, data.resolvedTiles, data.renderorder);
const command = commands.find(c => !c.object && c.layer === layerName && c.x === x && c.y === y);
if (!command) throw new Error('No nonempty cell at requested coordinates');
const definition = definitions.get(command.raw & 0x0fffffff);
const flags = tileFlags(command.raw);
console.log(JSON.stringify({version:id, path, layer:layerName, x, y, rawGid:command.raw, flags,
  tileset:definition.owner, firstgid:definition.firstgid, localId:definition.localId,
  image:definition.image, imageDimensions:[definition.imagewidth,definition.imageheight],
  quad:command.quad, rotation:command.rotation, opacity:command.opacity,
  uvCorners:[[0,0],[1,0],[0,1],[1,1]].map(([u,v])=>tileUv(u,v,flags.horizontal,flags.vertical,flags.diagonal))
}, null, 2));
provider.dispose();
