import { BudgetCache } from './cache.js';
import { prepareMap, zipProvider } from './archive.js';
import { publishPerformance } from './performance.js';

export const imageBytes = image => image.width * image.height * 4;
export class MapAssets {
  constructor() {
    // Prepared maps own their decoded sprite references. By default retain all
    // prepared maps; users can set a finite map count in Settings.
    this.maps = new BudgetCache({maxEntries:Infinity,maxBytes:Infinity});
    this.images = new BudgetCache({maxEntries:512,maxBytes:64*1024*1024});
    this.pendingImages = new Map();
    this.lastPreparationMs = 0;
    this.generation = 0;
  }
  setMapCacheLimit(limit) {
    const count = Number.isFinite(limit) && limit > 0 ? Math.max(1,Math.floor(limit)) : Infinity;
    this.maps.maxEntries = count;
    this.maps.maxBytes = Infinity;
    while (this.maps.entries.size > count) {
      this.maps.delete(this.maps.entries.keys().next().value);
      this.maps.evictions++;
    }
  }
  snapshot() { return {maps:this.maps.snapshot(),decodedArtwork:this.images.snapshot(),lastPreparationMs:this.lastPreparationMs}; }
  async image(provider,path,definition,decode) {
    const width=Math.min(definition.imagewidth || 512,512);
    const height=Math.max(1,Math.round(width*(definition.imageheight||512)/(definition.imagewidth||512)));
    const key=`${provider.id}\0${path}\0${width}x${height}`;
    const cached=this.images.get(key);
    if(cached) return cached;
    if(this.pendingImages.has(key)) return this.pendingImages.get(key);
    const generation=this.generation;
    const promise=(async()=>{
      const image=await decode(await provider.text(path),width,height);
      if(!image) throw new Error(`SVG decoding failed: ${path}`);
      return generation===this.generation ? this.images.set(key,image,imageBytes(image)) : image;
    })();
    this.pendingImages.set(key,promise);
    try { return await promise; } finally { if(this.pendingImages.get(key)===promise)this.pendingImages.delete(key); }
  }
  async load(provider,path,decode,parse,{cancelled=()=>false,progress=()=>{}}={}) {
    const start=performance.now(), key=`${provider.id}\0${path}`, generation=this.generation;
    const hit=this.maps.get(key);
    if(hit) { this.lastPreparationMs=performance.now()-start; return hit; }
    const prepared=await prepareMap(provider,path);
    const sprites=new Map(), decoded=new Map();
    let done=0;
    for(const [imagePath,definition] of prepared.images) {
      if(cancelled() || generation!==this.generation) throw new DOMException('Map selection superseded','AbortError');
      const image=await this.image(provider,imagePath,definition,decode);
      decoded.set(imagePath,image);
      progress(++done,prepared.images.size);
      // Yield periodically while preparing a first visit, not on every image.
      if(done%8===0) await new Promise(resolve=>setTimeout(resolve,0));
    }
    if(cancelled() || generation!==this.generation) throw new DOMException('Map selection superseded','AbortError');
    for(const gid of prepared.used) sprites.set(gid,decoded.get(prepared.definitions.get(gid).image));
    const jsonBytes=JSON.stringify(prepared.data).length*2;
    const data=parse(prepared.data,path);
    data.assetKey=key;
    const result={data,sprites};
    this.maps.set(key,result,jsonBytes+[...decoded.values()].reduce((n,image)=>n+imageBytes(image),0));
    this.lastPreparationMs=performance.now()-start;
    publishPerformance('assets',()=>this.snapshot());
    return result;
  }
  clear() { this.generation++;this.maps.clear();this.images.clear();this.pendingImages.clear(); }
}

export class ArchiveAssets {
  constructor() {
    // Budget includes each provider's bounded decoded-text/TSJ caches.
    this.cache=new BudgetCache({maxEntries:2,maxBytes:48*1024*1024,dispose:p=>p.dispose()});
    this.generation=0;
  }
  snapshot() {
    return {...this.cache.snapshot(),versions:[...this.cache.entries].map(([id,entry])=>({id,...entry.value.cacheStats?.()}))};
  }
  async load(id,url,{signal,fetcher=fetch}={}) {
    const generation=this.generation;
    if(signal?.aborted) throw new DOMException('Archive request superseded','AbortError');
    const hit=this.cache.get(id);
    if(hit) { publishPerformance('archives',()=>this.snapshot());return hit; }
    const response=await fetcher(url,{signal});
    if(!response.ok) throw new Error('Archive unavailable: '+response.status);
    const bytes=new Uint8Array(await response.arrayBuffer());
    if(signal?.aborted || generation!==this.generation) throw new DOMException('Archive request superseded','AbortError');
    const provider=await zipProvider(bytes,id);
    if(signal?.aborted || generation!==this.generation) {provider.dispose();throw new DOMException('Archive request superseded','AbortError');}
    this.cache.set(id,provider,bytes.byteLength+10*1024*1024);
    publishPerformance('archives',()=>this.snapshot());
    return provider;
  }
  clear() { this.generation++;this.cache.clear(); }
}
