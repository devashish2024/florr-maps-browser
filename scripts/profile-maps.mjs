import {readFile} from 'node:fs/promises';
import {zipProvider,prepareMap,gidValue} from '../src/lib/archive.js';
import {mapDrawCommands} from '../src/lib/tilegeometry.js';
import {TileRenderer} from '../src/lib/renderer.js';
import {withRecordingCanvas} from './lib/recording-gl.mjs';
const root=new URL('../public/manual/',import.meta.url);
const manifest=JSON.parse(await readFile(new URL('versions.json',root)));
const p=await zipProvider(new Uint8Array(await readFile(new URL(manifest.latest+'.zip',root))),manifest.latest);
const names=process.argv.slice(2);
const maps=names.length?names:['garden','shipwreck','br/victory'];
const rows=[];
await withRecordingCanvas(async()=>{
  const renderer=new TileRenderer(1200,800,new Map());
  for(const name of maps){
    const path=`maps/${name}.tmj`;
    const start=performance.now();
    const {data,definitions}=await prepareMap(p,path);
    const prepareMs=performance.now()-start;
    const tw=data.tilewidth*.75,th=data.tileheight*.75;
    const commands=mapDrawCommands(data.layers,tw,th,data.resolvedTiles,data.renderorder);
    const byImage=new Map(),sprites=new Map();
    for(const command of commands){
      const gid=gidValue(command.raw),d=definitions.get(gid);
      if(!byImage.has(d.image)){
        const width=Math.min(d.imagewidth||512,512);
        byImage.set(d.image,{width,height:Math.round(width*(d.imageheight||512)/(d.imagewidth||512))});
      }
      sprites.set(gid,byImage.get(d.image));
    }
    let baselineBinds=0,last;
    for(const command of commands){const image=sprites.get(gidValue(command.raw));if(image!==last){baselineBinds++;last=image;}}
    renderer.setSprites(sprites);
    renderer.render(1,0,0,data.width*tw,data.height*th,data.width,data.height,1/tw,1/th,tw,th,data.layers,data.resolvedTiles,data.renderorder);
    const full={...renderer.stats};
    renderer.render(1,0,0,1200,800,data.width,data.height,1/tw,1/th,tw,th,data.layers,data.resolvedTiles,data.renderorder);
    const detail={...renderer.stats};
    renderer.render(1,0,0,1200,800,data.width,data.height,1/tw,1/th,tw,th,data.layers,data.resolvedTiles,data.renderorder);
    rows.push({map:name,grid:`${data.width}x${data.height}`,baselineFullDraws:commands.length,baselineFullBinds:baselineBinds,
      batchedFullDraws:full.drawCalls,batchedFullBinds:full.textureBinds,detailDraws:detail.drawCalls,
      detailSubmittedInstances:detail.processedInstances,staticTerrainRedrawCalls:renderer.stats.drawCalls,
      artworkMiB:+(full.estimatedTextureBytes/1048576).toFixed(2),nodePrepareMs:+prepareMs.toFixed(2)});
  }
  renderer.dispose();
});
console.log('Source/recording-GL submission profile. These are NOT browser frame times or GPU/FPS measurements.');
console.table(rows);
