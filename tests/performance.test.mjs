import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import { BudgetCache } from '../src/lib/cache.js';
import { SpatialIndex, intersects, quadBounds, overlayIndex } from '../src/lib/spatial.js';
import { buildBatches, INSTANCE_FLOATS } from '../src/lib/batches.js';
import { zoomToSlider, sliderToZoom, setCameraZoom } from '../src/lib/zoom.js';
import { FrameLoop, animationActive } from '../src/lib/frames.js';
import { MapAssets, ArchiveAssets } from '../src/lib/assets.js';
import { zipProvider } from '../src/lib/archive.js';
import { TileRenderer } from '../src/lib/renderer.js';
import { withRecordingCanvas } from '../scripts/lib/recording-gl.mjs';

async function fixture(id='A') {
  const zip=new JSZip();
  const map={orientation:'orthogonal',width:2,height:1,tilewidth:512,tileheight:512,
    tilesets:[{firstgid:1,source:'../tiles/a.tsj'}],layers:[{type:'tilelayer',width:2,height:1,data:[1,1]}]};
  zip.file('maps/a.tmj',JSON.stringify(map));zip.file('maps/b.tmj',JSON.stringify(map));
  zip.file('tiles/a.tsj',JSON.stringify({tiles:[{id:0,image:'image.svg',imagewidth:96,imageheight:32}]}));
  zip.file('tiles/image.svg',`<svg xmlns="http://www.w3.org/2000/svg"><title>${id}</title></svg>`);
  const bytes=await zip.generateAsync({type:'uint8array'});
  return {bytes,provider:await zipProvider(bytes,id)};
}
const terrain = (gid=1) => [{name:'ground',width:2,height:1,data:[gid,gid]}];
const draw = (r,layers,x=0) => r.render(1,x,0,768,384,2,1,1/384,1/384,384,384,layers);

test('spatial cells preserve order, deduplicate boundaries and cover oversized/negative bounds',()=>{
  const items=[{bounds:[-4096,-3,0,4]},{bounds:[0,0,4096,4096]},{bounds:[-1e6,-1e6,1e6,1e6]},{bounds:[8192,0,8200,10]}];
  const index=new SpatialIndex(items);
  for(const b of [[0,0,0,0],[4096,0,4096,2],[-5000,-10,-1,10],[-1e7,-1e7,1e7,1e7],[8191,0,8192,2]])
    assert.deepEqual(index.query(b),items.filter(x=>intersects(x.bounds,b)));
  const bounds=quadBounds([4095,0,200,100],Math.PI/2);
  assert.deepEqual(bounds,[3995,0,4095,200]);
  const rotated=new SpatialIndex([{bounds}]);
  assert.equal(rotated.query([4000,50,4001,51]).length,1);
});

test('overlay indexing includes negative polygon coordinates, point radii and viewport-spanning regions',()=>{
  const objects=[{x:5000,y:0,rawObj:{polygon:[{x:-200,y:0},{x:0,y:0},{x:0,y:100}]},width:0,height:100},
    {x:0,y:0,width:1e6,height:1e6}, {x:0,y:0,width:0,height:0,isPoint:true}];
  const index=overlayIndex({mobSpawners:objects,warps:[{x:4096,y:0}]});
  assert.deepEqual(index.query([4700,0,4900,1]).mobSpawners,objects.slice(0,2));
  assert.ok(index.query([-109,-1,-108,1]).mobSpawners.includes(objects[2]));
  assert.equal(index.query([3990,-1,4000,1]).warps.length,1);
});

test('batch boundaries keep overlapping painter order, per-instance flags, opacity and rectangles',()=>{
  const pageA={},pageB={}, locations=new Map([[1,{page:pageA,layer:0}],[2,{page:pageB,layer:3}]]);
  const ids=[1,1,2,1,1];
  const commands=ids.map((raw,i)=>({raw:(raw|((i%8)<<29))>>>0,quad:[i*3,0,96,32],rotation:i*.1,opacity:i/5,object:i===4}));
  const {values,batches}=buildBatches(commands,locations,2);
  assert.deepEqual(batches.map(b=>[b.first,b.count,b.page===pageA,b.object]),[[0,2,true,false],[2,1,false,false],[3,1,true,false],[4,1,true,true]]);
  commands.forEach((c,i)=>{
    const v=values.slice(i*INSTANCE_FLOATS,(i+1)*INSTANCE_FLOATS);
    assert.deepEqual([...v.slice(0,4)],c.quad);assert.equal(v[8],c.raw>>>29);
    assert.ok(Math.abs(v[6]-c.opacity)<1e-7);
    assert.equal(v[7],locations.get(c.raw&0xfffffff).layer);
  });
});

test('weighted LRU evicts least recent resources and bounds a single oversized working set',()=>{
  const disposed=[],c=new BudgetCache({maxEntries:2,maxBytes:10,dispose:v=>disposed.push(v)});
  c.set('a','A',4);c.set('b','B',4);assert.equal(c.get('a'),'A');c.set('c','C',4);
  assert.deepEqual(disposed,['B']);assert.equal(c.get('b'),undefined);
  c.set('huge','H',20);assert.equal(c.entries.size,1);assert.equal(c.bytes,20);
  c.clear();assert.equal(c.bytes,0);assert.deepEqual(disposed,['B','A','C','H']);
});

test('map revisits skip JSON/Path2D preparation and shared SVG decoding; versions stay isolated',async()=>{
  const a=await fixture('A'),b=await fixture('B'),cache=new MapAssets();
  let parses=0,decodes=0;
  const parse=data=>{parses++;return data;};
  const decode=async(text,width,height)=>{decodes++;return {text,width,height};};
  const first=await cache.load(a.provider,'maps/a.tmj',decode,parse);
  await cache.load(a.provider,'maps/b.tmj',decode,parse);
  assert.equal(await cache.load(a.provider,'maps/a.tmj',decode,parse),first);
  assert.equal(parses,2);assert.equal(decodes,1);assert.ok(a.provider.cacheStats().tilesets.hits>=1);
  const other=await cache.load(b.provider,'maps/a.tmj',decode,parse);
  assert.notEqual(first.sprites.get(1),other.sprites.get(1));assert.equal(decodes,2);
  assert.match(first.sprites.get(1).text,/>A</);assert.match(other.sprites.get(1).text,/>B</);
  cache.maps.clear();
  cache.maps.maxEntries=1;
  await cache.load(a.provider,'maps/b.tmj',decode,parse);
  await cache.load(a.provider,'maps/a.tmj',decode,parse);
  assert.ok(cache.maps.evictions>0);assert.equal(cache.maps.entries.size,1);
  assert.equal(first.sprites.get(1).width,96); // eviction must not destroy a pinned image
  cache.clear();assert.equal(cache.maps.bytes,0);assert.equal(cache.images.bytes,0);
});

test('clearing caches invalidates an in-flight preparation without retaining late artwork',async()=>{
  const {provider}=await fixture(),cache=new MapAssets();
  let resolveImage,started;
  const ready=new Promise(r=>{started=r;});
  const pending=cache.load(provider,'maps/a.tmj',()=>{started();return new Promise(r=>{resolveImage=r;});},x=>x);
  await ready;cache.clear();resolveImage({width:96,height:32});
  await assert.rejects(pending,{name:'AbortError'});
  assert.equal(cache.maps.entries.size,0);assert.equal(cache.images.entries.size,0);
});

test('archive cache downloads once per retained version and disposes evicted providers',async()=>{
  const {bytes}=await fixture(),cache=new ArchiveAssets();let downloads=0;
  const fetcher=async()=>{downloads++;return {ok:true,arrayBuffer:async()=>bytes.buffer};};
  const a=await cache.load('A','local-A',{fetcher});
  assert.equal(await cache.load('A','local-A',{fetcher}),a);assert.equal(downloads,1);
  let disposed=0;const original=a.dispose;a.dispose=()=>{disposed++;original();};
  await cache.load('B','local-B',{fetcher});await cache.load('C','local-C',{fetcher});
  assert.equal(disposed,1);assert.equal(downloads,3);
  await cache.load('A','local-A',{fetcher});assert.equal(downloads,4);
  const controller=new AbortController();controller.abort();
  await assert.rejects(cache.load('D','local-D',{fetcher,signal:controller.signal}),{name:'AbortError'});
  cache.clear();assert.equal(cache.cache.entries.size,0);
});

test('renderer reuses one context/program and two GPU map bundles then disposes LRU buffers/textures',async()=>{
  await withRecordingCanvas(async contexts=>{
    const sprites=new Map([[1,{width:96,height:32}]]),r=new TileRenderer(800,600,sprites);
    const a=terrain(),b=terrain(),c=terrain();draw(r,a);draw(r,b);
    const calls=contexts[0].calls,uploads=calls.texSubImage3D.length;
    draw(r,a);assert.equal(calls.texSubImage3D.length,uploads);assert.equal(r.cache.hits,1);
    draw(r,c);assert.equal(r.cache.entries.size,2);assert.equal(calls.deleteTexture.length,1);
    draw(r,b);assert.equal(calls.texSubImage3D.length,uploads+2);
    assert.equal(contexts.length,1);assert.equal(calls.createProgram.length,1);
    r.dispose();assert.equal(calls.deleteTexture.length,calls.createTexture.length);
    assert.equal(calls.deleteBuffer.length,calls.createBuffer.length);
  });
});

test('texture arrays preserve consecutive mixed-image painter order and all eight packed flags',async()=>{
  await withRecordingCanvas(async contexts=>{
    const image={width:96,height:32},other={width:32,height:96};
    const r=new TileRenderer(800,600,new Map([[1,image],[2,other],[3,image]]));
    const layers=[{width:8,height:1,data:Array.from({length:8},(_,i)=>((i%2?2:1)|(i<<29))>>>0)}];
    r.render(1,0,0,4000,1000,8,1,1/384,1/384,384,384,layers);
    const calls=contexts[0].calls,buffer=calls.bufferData.at(-1)[1];
    assert.equal(calls.texSubImage3D.length,2);assert.equal(r.stats.drawCalls,8);
    for(let i=0;i<8;i++)assert.equal(buffer[i*INSTANCE_FLOATS+8],i);
    assert.deepEqual(calls.vertexAttribPointer.filter(c=>c[0]===1).map(c=>c[5]),Array.from({length:8},(_,i)=>i*INSTANCE_FLOATS*4));
    r.dispose();
  });
});

test('GPU context restoration rebuilds resources and invalidates previously cached terrain',async()=>{
  await withRecordingCanvas(async contexts=>{
    const r=new TileRenderer(800,600,new Map([[1,{width:96,height:32}]])),layers=terrain();let invalidations=0;
    r.onInvalidate=()=>invalidations++;draw(r,layers);
    r.canvas.events.get('webglcontextlost')({preventDefault(){}});
    assert.equal(r.lost,true);draw(r,layers);
    r.canvas.events.get('webglcontextrestored')();draw(r,layers);
    assert.equal(invalidations,2);assert.equal(contexts[0].calls.createProgram.length,2);
    assert.equal(r.stats.drawCalls,1);r.dispose();
  });
});

test('log zoom slider is monotonic, reversible and synchronized through the shared camera state',()=>{
  const min=.0001,max=10;let previous=0;
  for(let i=0;i<=1000;i++){
    const z=sliderToZoom(i/1000,min,max);assert.ok(z>=previous);previous=z;
    assert.ok(Math.abs(zoomToSlider(z,min,max)-i/1000)<1e-12);
  }
  let invalidations=0;
  const state={camera:{fov:.25,fovR:.25},minZoom:min,maxZoom:max,invalidate:()=>invalidations++};
  assert.equal(setCameraZoom(state,50,true),max);assert.equal(state.camera.fovR,max);
  setCameraZoom(state,state.camera.fov*.9); // wheel/keyboard update same camera
  assert.ok(Math.abs(sliderToZoom(zoomToSlider(state.camera.fov,min,max),min,max)-state.camera.fov)<1e-12);
  setCameraZoom(state,sliderToZoom(.25,min,max),true);
  assert.equal(state.camera.fovR,state.camera.fov);assert.equal(invalidations,3);
});

test('frame invalidation coalesces input, sleeps while idle, resumes animation and cancels cleanly',()=>{
  const requests=new Map();let id=0,draws=0,animate=false;
  const loop=new FrameLoop(()=>{draws++;return animate;},f=>{requests.set(++id,f);return id;},n=>requests.delete(n));
  const tick=()=>{const [n,f]=requests.entries().next().value;requests.delete(n);f(16);};
  loop.invalidate();loop.invalidate();assert.equal(requests.size,1);tick();
  assert.equal(draws,1);assert.equal(requests.size,0);
  animate=true;loop.invalidate();tick();assert.equal(requests.size,1);
  animate=false;tick();assert.equal(requests.size,0);
  loop.invalidate();loop.dispose();assert.equal(requests.size,0);loop.invalidate();assert.equal(requests.size,0);
  const camera={x:0,y:0,rx:0,ry:0,fov:1,fovR:1};
  assert.equal(animationActive(camera,0,0,0,0,0,0),false);
  assert.equal(animationActive({...camera,x:1},0,0,0,0,0,0),true);
  assert.equal(animationActive(camera,0,0,1,0,0,0),true);
  assert.equal(animationActive(camera,0,0,0,0,0,1),true);
});

test('GPU identities survive parsed-map eviction but never cross versions or full map paths',async()=>{
  await withRecordingCanvas(async contexts=>{
    const r=new TileRenderer(800,600,new Map([[1,{width:96,height:32}]]));
    const render=(identity)=>r.render(1,0,0,768,384,2,1,1/384,1/384,384,384,terrain(),{},'right-down',true,identity);
    render('A\0maps/nested/a.tmj');render('A\0maps/b.tmj');
    const uploads=contexts[0].calls.texSubImage3D.length;
    render('A\0maps/nested/a.tmj');assert.equal(contexts[0].calls.texSubImage3D.length,uploads);
    render('B\0maps/nested/a.tmj');assert.equal(contexts[0].calls.texSubImage3D.length,uploads+1);
    r.dispose();
  });
});

test('vertex-corner UV interpolation preserves the approved inverse transform on asymmetric rectangles',async()=>{
  const {tileUv}=await import('../src/lib/tilegeometry.js');
  for(let flags=0;flags<8;flags++){
    const h=!!(flags&4),v=!!(flags&2),d=!!(flags&1);
    const corners=[[0,0],[1,0],[0,1],[1,1]].map(([x,y])=>tileUv(x,y,h,v,d));
    const x=17/96,y=23/32,weights=[(1-x)*(1-y),x*(1-y),(1-x)*y,x*y];
    const interpolated=[0,1].map(axis=>corners.reduce((n,c,i)=>n+c[axis]*weights[i],0));
    tileUv(x,y,h,v,d).forEach((n,i)=>assert.ok(Math.abs(n-interpolated[i])<1e-12));
  }
});

test('provider-style caches return oversized reads without retaining them',()=>{
  const c=new BudgetCache({maxBytes:4,retainOversized:false});
  c.set('small','S',2);assert.equal(c.set('large','L',20),'L');
  assert.equal(c.get('large'),undefined);assert.equal(c.get('small'),'S');assert.equal(c.bytes,2);
});
