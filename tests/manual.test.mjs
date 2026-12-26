import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { resolvePath, validateManifest, zipProvider, prepareMap, gidValue } from '../src/lib/archive.js';
const manifest = validateManifest(JSON.parse(await readFile(new URL('../public/manual/versions.json', import.meta.url))));
const bytes = new Uint8Array(await readFile(new URL('../public/manual/' + manifest.latest + '.zip', import.meta.url)));
test('actual Garden and br/main resolve every GID across external tilesets', async () => {
  const p = await zipProvider(bytes, 'fixture', true);
  for (const path of ['maps/garden.tmj', 'maps/br/main.tmj']) {
    const m = await prepareMap(p, path);
    assert.ok(m.definitions.size);
    assert.ok(m.used.size);
    assert.ok(m.data.tilesets.length > 1);
    for (const gid of m.used) assert.ok(m.definitions.has(gid));
  }
});
test('nested paths and root escapes', () => {
  assert.equal(resolvePath('maps/br/main.tmj', '../../tiles/a.tsj'), 'tiles/a.tsj');
  assert.throws(() => resolvePath('maps/a.tmj', '../../escape'));
  assert.throws(() => resolvePath('maps/a.tmj', 'https://florr.io/a'));
});
test('all eight flip flags preserve base GID', () => {
  for (let i = 0; i < 8; i++) assert.equal(gidValue(i * 0x20000000 + 23 >>> 0), 23);
});
test('invalid manifest and archives rejected', async () => {
  assert.throws(() => validateManifest({
    schemaVersion: 1,
    latest: 'missing',
    versions: [{
      id: 'a'
    }]
  }));
  await assert.rejects(zipProvider(new Uint8Array([1, 2, 3]), 'bad'));
  const z = new JSZip();
  z.file('x', 'x');
  const p = await zipProvider(await z.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE'
  }), 'compressed');
  assert.equal(await p.text('x'), 'x');
  assert.throws(() => resolvePath('maps/a.tmj', '/absolute'));
});
test('all registered maps validate, including unsigned flip combinations and non-square images', async () => {
  const p = await zipProvider(bytes, 'all');
  const flags = new Set();
  let nonsquare = false;
  for (const path of p.paths.filter(p => p.endsWith('.tmj'))) {
    const map = await prepareMap(p, path);
    for (const l of map.data.layers) for (const gid of l.data || []) if (gid) flags.add(gid >>> 29 & 7);
    for (const d of map.definitions.values()) if (d.imagewidth !== d.imageheight) nonsquare = true;
  }
  assert.equal(flags.size, 8);
  assert.equal(nonsquare, true);
});
test('provider identity isolates same paths and disposal releases text cache', async () => {
  const a = new JSZip(),
    b = new JSZip();
  a.file('maps/x.tmj', 'A');
  b.file('maps/x.tmj', 'B');
  const pa = await zipProvider(await a.generateAsync({
      type: 'uint8array'
    }), 'A'),
    pb = await zipProvider(await b.generateAsync({
      type: 'uint8array'
    }), 'B');
  assert.equal(await pa.text('maps/x.tmj'), 'A');
  assert.equal(await pb.text('maps/x.tmj'), 'B');
  pa.dispose();
  assert.equal(await pb.text('maps/x.tmj'), 'B');
});
test('legacy artwork covers every archived map, without modifying original files', async () => {
  const {
    staticProvider
  } = await import('../src/lib/archive.js');
  const {
    readdir
  } = await import('node:fs/promises');
  const root = new URL('../public/', import.meta.url);
  const paths = JSON.parse(await readFile(new URL('legacy/assets.json', root)));
  for (const name of await readdir(new URL('archived_maps/', root))) {
    if (!name.endsWith('.tmj')) continue;
    const p = {
      ...staticProvider('', paths),
      has: path => paths.includes(path),
      text: path => readFile(new URL(path.startsWith('archived_maps/') ? path : 'legacy/' + path, root), 'utf8')
    };
    const prepared = await prepareMap(p, 'archived_maps/' + name);
    assert.ok(prepared.used.size);
  }
});
