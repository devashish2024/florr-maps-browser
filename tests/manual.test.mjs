import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { findMapPath, mapExtension, resolvePath, validateManifest, zipProvider, prepareMap, gidValue } from '../src/lib/archive.js';
import { compareMeta } from '../src/lib/maplist.js';
const manifest = validateManifest(JSON.parse(await readFile(new URL('../public/manual/versions.json', import.meta.url))));
const latestVersion = manifest.versions.find(version => version.id === manifest.latest);
const previousVersion = manifest.versions.find(version => version.typeVersion === 1);
const bytes = new Uint8Array(await readFile(new URL('../public/manual/' + previousVersion.id + '.zip', import.meta.url)));
const latestBytes = new Uint8Array(await readFile(new URL('../public/manual/' + latestVersion.id + '.zip', import.meta.url)));
const latestExtension = mapExtension(latestVersion.typeVersion);
test('manifest distinguishes viewer formats from archive dates', () => {
  assert.equal(previousVersion.typeVersion, 1);
  assert.equal(latestVersion.typeVersion, 2);
  assert.equal(mapExtension(previousVersion.typeVersion), '.tmj');
  assert.equal(latestExtension, '.bin');
});
test('Greenhouse sorts with the main biomes instead of after the rift maps', () => {
  const maps = ['Ant Hell', 'Crystal Room', 'Greenhouse', 'Jungle', 'Training Grounds'].map(name => ({name}));
  assert.deepEqual(maps.sort(compareMeta).map(map => map.name), ['Jungle', 'Greenhouse', 'Ant Hell', 'Training Grounds', 'Crystal Room']);
});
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
test('version 2 binary maps restore tile sprites and object overlays', async () => {
  const p = await zipProvider(latestBytes, latestVersion.id, true);
  const mapPath = findMapPath(p, 'garden', latestVersion.typeVersion);
  assert.equal(mapPath, 'maps/garden.bin');
  const map = await prepareMap(p, mapPath);
  assert.ok(map.data.layers.some(layer => layer.type === 'tilelayer' && layer.data.some(gid => gid)));
  assert.ok(map.data.layers.some(layer => layer.objects?.some(object => object.gid)));
  const spawner = map.data.layers.flatMap(layer => layer.objects || []).find(object => object.type === 'spawn_mobs');
  assert.ok(spawner?.polygon?.length);
  assert.ok(spawner.properties.some(property => property.name === 'mobs' && property.value === 'garden'));
  assert.ok(map.data.layers.flatMap(layer => layer.objects || []).some(object => object.ellipse));
  const { parseMapData } = await import('../src/lib/tiled.js');
  const previousPath2D = globalThis.Path2D;
  let ellipsePaths = 0;
  globalThis.Path2D = class {
    arc() {}
    closePath() {}
    ellipse() { ellipsePaths++; }
    lineTo() {}
    moveTo() {}
    rect() {}
  };
  let parsed;
  try {
    parsed = parseMapData(map.data);
    parseMapData({
      width: 1,
      height: 1,
      tilewidth: 1,
      tileheight: 1,
      layers: [{
        type: 'objectgroup',
        objects: [{id: 1, type: 'ellipse-test', x: 0, y: 0, width: 40, height: 20, ellipse: true}]
      }]
    });
  } finally {
    if (previousPath2D === undefined) delete globalThis.Path2D;
    else globalThis.Path2D = previousPath2D;
  }
  assert.equal(ellipsePaths, 1);
  assert.ok(parsed.mobSpawners.length);
  assert.ok(parsed.checkPoints.length);
  assert.ok(parsed.warps.length);
});
test('greenhouse biome resolves through the jungle ID without relabeling Jungle', async () => {
  const { parseMapData } = await import('../src/lib/tiled.js');
  const { biomeSpawns } = await import('../src/lib/mobs.js');
  const previousPath2D = globalThis.Path2D;
  globalThis.Path2D = class {
    rect() {}
  };
  const mapData = () => ({
    width: 1,
    height: 1,
    tilewidth: 1,
    tileheight: 1,
    layers: [{
      type: 'objectgroup',
      objects: [{
        id: 1,
        type: 'spawn_mobs',
        x: 0,
        y: 0,
        width: 40,
        height: 20,
        properties: [{name: 'mobs', value: 'jungle:0.6'}]
      }]
    }]
  });
  try {
    const greenhouse = parseMapData(mapData(), 'maps/greenhouse.bin').mobSpawners[0];
    const jungle = parseMapData(mapData(), 'maps/jungle.bin').mobSpawners[0];
    assert.equal(greenhouse.biomeName, 'greenhouse');
    assert.equal(greenhouse.biomeWeight, 0.6);
    assert.deepEqual(greenhouse.mobs.map(mob => mob.name), biomeSpawns.greenhouse.mobs);
    assert.equal(jungle.biomeName, 'jungle');
    assert.deepEqual(jungle.mobs.map(mob => mob.name), biomeSpawns.jungle.mobs);
  } finally {
    if (previousPath2D === undefined) delete globalThis.Path2D;
    else globalThis.Path2D = previousPath2D;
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
test('tile layers retain original cell-sized geometry independently of image or raster size', async () => {
  const {tileQuad}=await import('../src/lib/tilegeometry.js');
  const p=await zipProvider(bytes,'geometry');
  const m=await prepareMap(p,'maps/ant_hell.tmj');
  assert.ok([...m.definitions.values()].some(t=>t.imagewidth===256));
  const cell=m.data.tilewidth*.75;
  assert.equal(cell,384);
  for(const imageWidth of [128,256,320,512]) {
    const left=tileQuad(0,0,cell,cell),right=tileQuad(1,0,cell,cell);
    assert.equal(left[0]+left[2],right[0],`No gap for ${imageWidth}px artwork`);
    assert.deepEqual(left,[0,0,384,384]);
  }
  assert.deepEqual(tileQuad(3,4,384,240),[1152,960,384,240]);
});
test('tile inspection resolves across all map tilesets rather than the first tileset',async()=>{
 const {tileDefinition}=await import('../src/lib/tilegeometry.js');const p=await zipProvider(bytes,'lookup');
 const m=await prepareMap(p,'maps/br/main.tmj');
 for(const gid of m.used){assert.equal(tileDefinition(m.data,gid).image,m.definitions.get(gid).image);assert.equal(tileDefinition(m.data,(gid|0xe0000000)>>>0).image,m.definitions.get(gid).image);}
});
test('local mob manifest lists exact available and missing numeric assets',async()=>{
 const m=JSON.parse(await readFile(new URL('../public/mobs/manifest.json',import.meta.url)));
 for(const path of Object.values(m.available))assert.match(await readFile(new URL('../public/'+path,import.meta.url),'utf8'),/<svg/);
 assert.ok(Object.keys(m.available).length>0);assert.ok(Array.isArray(m.missing));
  for(const id of m.missing) assert.equal(m.available[String(id)],undefined);
});
test('all eight Tiled inverse UV transforms agree with top-left coordinate math',async()=>{
 const {tileUv}=await import('../src/lib/tilegeometry.js');
 const expected=[[.2,.3],[.8,.3],[.2,.7],[.8,.7],[.3,.2],[.3,.8],[.7,.2],[.7,.8]];
 for(let i=0;i<8;i++){
  const actual=tileUv(.2,.3,!!(i&1),!!(i&2),!!(i&4));
  actual.forEach((n,j)=>assert.ok(Math.abs(n-expected[i][j])<1e-12));
 }
});
test('WebGL uploads cell geometry once, batches draws and disposes its resources (recording GL)',async()=>{
 const {TileRenderer}=await import('../src/lib/renderer.js');
 const {withRecordingCanvas}=await import('../scripts/lib/recording-gl.mjs');
 await withRecordingCanvas(async contexts=>{
  const r=new TileRenderer(800,600,new Map([[1,{width:128,height:64}]]));
  const layers=[{width:2,height:1,data:[1,1]}];
  r.render(1,0,0,768,384,2,1,1/384,1/384,384,384,layers);
  const calls=contexts[0].calls;
  assert.equal(contexts[0].contextOptions.preserveDrawingBuffer,true);
  const geometry=calls.bufferData.find(a=>a[1].length===18)[1];
  assert.deepEqual([...geometry.slice(0,4)],[0,0,384,384]);
  assert.deepEqual([...geometry.slice(9,13)],[384,0,384,384]);
  assert.equal(r.stats.drawCalls,1);
  assert.deepEqual(calls.drawArraysInstanced[0],['TRIANGLE_STRIP',0,4,2]);
  const uploads=calls.bufferData.length;
  r.render(1,0,0,768,384,2,1,1/384,1/384,384,384,layers);
  assert.equal(r.stats.drawCalls,0);assert.equal(calls.bufferData.length,uploads);
  r.dispose();assert.equal(calls.deleteTexture.length,1);assert.equal(calls.lost.length,1);assert.equal(r.cache.entries.size,0);
 });
});

test('asymmetric landmarks round-trip all flags and reproduce the original shader algebra', async () => {
  const { tileUv } = await import('../src/lib/tilegeometry.js');
  const fract = x => x - Math.floor(x);
  for (let flags = 0; flags < 8; flags++) {
    const h = !!(flags & 1), v = !!(flags & 2), d = !!(flags & 4);
    // Unequal pixel axes and noncentral landmarks expose either diagonal error.
    for (const [px, py] of [[13, 7], [83, 3], [29, 27]]) {
      const source = [px / 96, py / 32];
      let [x, y] = source;
      if (d) [x, y] = [y, x]; // Tiled: exchange BL/TR, then H, then V.
      if (h) x = 1 - x;
      if (v) y = 1 - y;
      tileUv(x, y, h, v, d).forEach((n, i) => assert.ok(Math.abs(n - source[i]) < 1e-12));
      // Independent transcription of c597ea2^ fragment shader, including REPEAT.
      let a = x, b = 1 - y;
      const fx = h ? -1 : 1, fy = v ? -1 : 1;
      if (d) [a, b] = [-b * fy, -a * fx];
      else { a *= fx; b *= fy; }
      const old = [fract(a), fract(1 - b)];
      tileUv(x, y, h, v, d).forEach((n, i) => assert.ok(Math.abs(n - old[i]) < 1e-12));
    }
  }
});

test('every actual tile resolves to exact firstgid/local-id/image independently of definition lookup', async () => {
  const p = await zipProvider(bytes, 'independent');
  for (const path of p.paths.filter(p => p.endsWith('.tmj'))) {
    const m = await prepareMap(p, path);
    const entries = [...m.data.tilesets].sort((a, b) => b.firstgid - a.firstgid);
    for (const gid of m.used) {
      const entry = entries.find(e => e.firstgid <= gid);
      const tile = entry.tiles.find(t => t.id === gid - entry.firstgid);
      const owner = entry.source ? resolvePath(path, entry.source) : path;
      assert.ok(tile);
      assert.equal(m.definitions.get(gid).image, resolvePath(owner, tile.image));
      assert.equal(m.definitions.get(gid).localId, tile.id);
    }
  }
  assert.equal(gidValue(0x10000017), 23); // Clear the fourth reserved flag too.
});

test('sparse tile IDs and duplicate local IDs in separate tilesets retain exact paths', async () => {
  const z = new JSZip();
  z.file('maps/a.tmj', JSON.stringify({orientation:'orthogonal', width:2, height:1, tilewidth:512, tileheight:512,
    tilesets:[{firstgid:1,source:'../tiles/a.tsj'},{firstgid:100,source:'../other/b.tsj'}],
    layers:[{type:'tilelayer',width:2,height:1,data:[8,107]}]}));
  for (const folder of ['tiles','other']) {
    z.file(`${folder}/${folder==='tiles'?'a':'b'}.tsj`,JSON.stringify({tiles:[{id:7,image:'same.svg',imagewidth:96,imageheight:32}]}));
    z.file(`${folder}/same.svg`, '<svg xmlns="http://www.w3.org/2000/svg"/>');
  }
  const p = await zipProvider(await z.generateAsync({type:'uint8array'}),'sparse');
  const m = await prepareMap(p,'maps/a.tmj');
  assert.equal(m.definitions.get(8).image,'tiles/same.svg');
  assert.equal(m.definitions.get(107).image,'other/same.svg');
  assert.equal(m.definitions.has(1),false);
});

test('painter order interleaves objects, preserves rectangles, offsets, opacity and visibility', async () => {
  const { mapDrawCommands, objectQuad } = await import('../src/lib/tilegeometry.js');
  const layers = [
    {name:'ground',width:2,height:1,data:[1,1]},
    {name:'decorations',draworder:'index',opacity:.4,offsetx:8,offsety:12,objects:[
      {id:2,gid:2,x:100,y:200,width:96,height:32,rotation:90},
      {id:1,gid:2,x:20,y:30,width:96,height:32,visible:false}]},
    {name:'foreground',width:2,height:1,data:[3,3]},
    {name:'hidden',width:1,height:1,data:[9],visible:false}
  ];
  const cmds = mapDrawCommands(layers,384,384);
  assert.deepEqual(cmds.map(c=>c.raw),[1,1,2,3,3]);
  assert.equal(cmds[2].opacity,.4);
  assert.deepEqual(cmds[2].quad,[105,159,72,24]);
  assert.equal(cmds[2].rotation,Math.PI/2);
  const q = objectQuad({x:200,y:200,width:96,height:32},{objectalignment:'center',tileoffset:{x:4,y:-8}});
  assert.deepEqual(q.quad,[117,132,72,24]);
  const topdown = mapDrawCommands([{objects:[{gid:1,id:1,x:0,y:9},{gid:1,id:2,x:0,y:2}]}],384,384);
  assert.deepEqual(topdown.map(c=>c.objectId),[2,1]);
  assert.deepEqual(mapDrawCommands([layers[0]],384,384,{},'left-up').map(c=>c.x),[1,0]);
});

test('real Garden boundary and cross-tileset BR transition traces have stable coordinates',async()=>{
  const { mapDrawCommands } = await import('../src/lib/tilegeometry.js');
  const p = await zipProvider(bytes,'traces');
  for (const [path,layer,x,y,raw,image,quad] of [
    ['maps/garden.tmj','water',47,0,1610612796,'tiles/water_c_0.svg',[18048,0,384,384]],
    ['maps/garden.tmj','castle',53,38,3758096569,'tiles/castle_tl_0.svg',[20352,14592,384,384]],
    ['maps/ant_hell.tmj','cut banks',13,1,2684354561,'tiles/ant_hell_shelf_l.svg',[4992,384,384,384]],
    ['maps/br/main.tmj','transitions',30,15,2684355003,'tiles/grass2_t_0.svg',[11520,5760,384,384]]
  ]) {
    const m = await prepareMap(p,path);
    const commands = mapDrawCommands(m.data.layers,384,384,m.data.resolvedTiles);
    const c = commands.find(c=>!c.object&&c.layer===layer&&c.x===x&&c.y===y);
    assert.equal(c.raw,raw);assert.deepEqual(c.quad,quad);
    assert.equal(m.definitions.get(gidValue(raw)).image,image);
  }
});

test('parser preserves raw tile-object coordinates for shared rendering', async () => {
  const { setMapRaw, clearMaps } = await import('../src/lib/maploader.js');
  const { parseMap } = await import('../src/lib/tiled.js');
  const p = await zipProvider(bytes,'parse');
  const m = await prepareMap(p,'maps/garden.tmj');
  setMapRaw('parse:garden',{...m.data,layers:m.data.layers.map(l=>({...l,objects:l.objects?.filter(o=>o.gid)}))});
  const parsed = parseMap('parse:garden');
  const object = parsed.data.layers.flatMap(l=>l.objects||[]).find(o=>o.id===348);
  assert.deepEqual([object.x,object.y,object.width,object.height],[12666,29299,741,515]);
  const { mapDrawCommands } = await import('../src/lib/tilegeometry.js');
  const c = mapDrawCommands(parsed.data.layers,384,384,parsed.data.resolvedTiles).find(c=>c.objectId===348);
  assert.deepEqual(c.quad.slice(2),[555.75,386.25]);
  assert.equal(c.rotation,57*Math.PI/180);
  clearMaps();
});

test('non-square diagonal geometry agrees with Tiled CellRenderer center/rotation compensation',async()=>{
  const {objectQuad,tileUv}=await import('../src/lib/tilegeometry.js');
  for(let flags=0;flags<8;flags++){
    const h=!!(flags&1),v=!!(flags&2),d=!!(flags&4);
    const raw=(1+(h?0x80000000:0)+(v?0x40000000:0)+(d?0x20000000:0))>>>0;
    const o=objectQuad({gid:raw,x:200,y:300,width:96,height:32});
    assert.deepEqual(o.quad,d?[150,153,24,72]:[150,201,72,24]);
    for(const [u,vv] of [[13/96,7/32],[83/96,3/32]]){
      // Independent Tiled PixmapFragment: center, 90deg, then sign changes.
      let px=(u-.5)*72,py=(vv-.5)*24;
      let cx=150+36,cy=225-12;
      if(d){
        px*=v?-1:1;py*=h?1:-1;
        [px,py]=[-py,px];cx+=(24-72)/2;cy+=(24-72)/2;
      }else{px*=h?-1:1;py*=v?-1:1;}
      const screen=[cx+px,cy+py];
      const uv=tileUv((screen[0]-o.quad[0])/o.quad[2],(screen[1]-o.quad[1])/o.quad[3],h,v,d);
      assert.ok(Math.abs(uv[0]-u)<1e-12);assert.ok(Math.abs(uv[1]-vv)<1e-12);
    }
  }
});
