import { mapDrawCommands, flipUvGlsl } from './tilegeometry.js';
import { BudgetCache } from './cache.js';
import { SpatialIndex, quadBounds, intersects } from './spatial.js';
import { buildBatches, INSTANCE_FLOATS } from './batches.js';
import { publishPerformance } from './performance.js';

const VERT_SOURCE = `#version 300 es
precision highp float;
layout(location=0) in vec2 coord;
layout(location=1) in vec4 quad;
layout(location=2) in vec4 transformData;
layout(location=3) in float flipFlags;
uniform vec2 resolution;
uniform vec3 offset;
out vec3 uv;
flat out float opacity;
void main() {
  vec2 position = vec2((coord.x + 1.0) * 0.5, (1.0 - coord.y) * 0.5);
  vec2 delta = quad.zw * position;
  float c = transformData.x, s = transformData.y;
  vec2 world = quad.xy + vec2(c * delta.x - s * delta.y, s * delta.x + c * delta.y);
  vec2 pixel = floor((world - offset.xy) / offset.z + 0.5);
  gl_Position = vec4(pixel.x / (resolution.x * 0.5) - 1.0, 1.0 - pixel.y / (resolution.y * 0.5), 0.0, 1.0);
  uint flags = uint(flipFlags);
  bool hori = (flags & 4u) != 0u;
  bool vert = (flags & 2u) != 0u;
  bool diag = (flags & 1u) != 0u;
${flipUvGlsl}
  uv = vec3(position, transformData.w);
  opacity = transformData.z;
}`;
const FRAG_SOURCE = `#version 300 es
precision highp float;
precision highp sampler2DArray;
in vec3 uv;
flat in float opacity;
uniform sampler2DArray artwork;
out vec4 color;
void main() {
  color = texture(artwork, uv);
  color.a *= opacity;
}`;
const GPU_BUDGET = 96 * 1024 * 1024;

export class TileRenderer {
  constructor(width, height, sprites) {
    this.canvas = new OffscreenCanvas(width, height);
    // Pointer-only frames reuse this color buffer. WebGL's default disposable
    // backbuffer cannot be relied on after presentation/compositing.
    try { this.gl = this.canvas.getContext('webgl2',{preserveDrawingBuffer:true}); }
    catch { this.gl = null; }
    this.ctx = this.gl ? null : this.canvas.getContext('2d');
    if (!this.gl && !this.ctx) throw new Error('Neither WebGL2 nor Canvas 2D is available.');
    this.backend = this.gl ? 'webgl2' : 'canvas2d';
    this.initialSprites = sprites;
    this.cache = new BudgetCache({ maxEntries: 2, maxBytes: GPU_BUDGET, dispose: bundle => this.release(bundle) });
    this.commandCache = new BudgetCache({maxEntries:2,maxBytes:Infinity});
    this.lost = false;
    this.disposed = false;
    this.onLost = event => { event.preventDefault(); this.lost = true; this.onInvalidate?.(); };
    this.onRestored = () => {
      this.cache.clear();
      this.setup();
      this.lost = false;
      this.active = null;
      this.lastFrame = null;
      this.resize(this.canvas.width,this.canvas.height);
      this.onInvalidate?.();
    };
    if (this.gl) {
      this.canvas.addEventListener?.('webglcontextlost',this.onLost);
      this.canvas.addEventListener?.('webglcontextrestored',this.onRestored);
      this.setup();
    }
    this.resize(width,height);
  }
  setup() {
    const gl = this.gl;
    const shader = (type,source) => {
      const result = gl.createShader(type);
      gl.shaderSource(result,source);
      gl.compileShader(result);
      if (gl.getShaderParameter(result,gl.COMPILE_STATUS) === false) throw new Error('Map shader: '+gl.getShaderInfoLog(result));
      return result;
    };
    const vs = shader(gl.VERTEX_SHADER,VERT_SOURCE), fs = shader(gl.FRAGMENT_SHADER,FRAG_SOURCE);
    this.program = gl.createProgram();
    gl.attachShader(this.program,vs); gl.attachShader(this.program,fs); gl.linkProgram(this.program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (gl.getProgramParameter(this.program,gl.LINK_STATUS) === false) throw new Error('Map shader linking failed: '+gl.getProgramInfoLog(this.program));
    gl.useProgram(this.program);
    this.vao = gl.createVertexArray(); gl.bindVertexArray(this.vao);
    this.vertices = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,this.vertices);
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
    gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0); gl.enableVertexAttribArray(0);
    for (const index of [1,2,3]) { gl.enableVertexAttribArray(index); gl.vertexAttribDivisor(index,1); }
    this.uResolution = gl.getUniformLocation(this.program,'resolution');
    this.uOffset = gl.getUniformLocation(this.program,'offset');
    gl.uniform1i(gl.getUniformLocation(this.program,'artwork'),0);
    const limit = gl.getParameter(gl.MAX_ARRAY_TEXTURE_LAYERS);
    this.maxLayers = Number.isInteger(limit) ? Math.min(256,limit) : 256;
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    this.maxTextureSize = Number.isInteger(maxSize) ? maxSize : 2048;
  }
  setSprites(sprites) { this.initialSprites = sprites; }
  upload(sprites) {
    const gl = this.gl, groups = new Map(), locations = new Map(), pages = [];
    const identities = new Map();
    for (const [gid,image] of sprites) {
      let entry = identities.get(image);
      if (!entry) {
        const {width,height} = image;
        if (!(width > 0 && height > 0) || width > this.maxTextureSize || height > this.maxTextureSize) throw new Error('Tile image exceeds GPU texture limits');
        const key = `${width}x${height}`;
        if (!groups.has(key)) groups.set(key,[]);
        entry = { image, gids:[] };
        identities.set(image,entry); groups.get(key).push(entry);
      }
      entry.gids.push(gid);
    }
    try {
      for (const group of groups.values()) {
        const {width,height} = group[0].image;
        const capacity = Math.max(1,Math.min(this.maxLayers,Math.floor(64*1024*1024/(width*height*4))));
        for(let first=0;first<group.length;first+=capacity) {
          const entries = group.slice(first,first+capacity);
          const texture = gl.createTexture();
          const page = {texture,layers:entries.length,bytes:width*height*4*entries.length};
          pages.push(page);
          gl.bindTexture(gl.TEXTURE_2D_ARRAY,texture);
          gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,width,height,entries.length);
          gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
          entries.forEach((entry,layer)=>{
            gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,layer,width,height,1,gl.RGBA,gl.UNSIGNED_BYTE,entry.image);
            for(const gid of entry.gids) locations.set(gid,{page,layer});
          });
        }
      }
      return {locations,pages};
    } catch(error) { for(const page of pages) gl.deleteTexture(page.texture); throw error; }
  }
  prepare(layers,tileW,tileH,definitions,renderorder,identity) {
    let bundle = this.cache.get(identity);
    if (bundle) return bundle;
    const gl = this.gl;
    const commands = mapDrawCommands(layers,tileW,tileH,definitions,renderorder);
    const estimate = commands.length*INSTANCE_FLOATS*4 + [...new Set(this.initialSprites.values())].reduce((n,image)=>n+image.width*image.height*4,0);
    while (this.cache.entries.size && (this.cache.entries.size >= this.cache.maxEntries || this.cache.bytes+estimate > this.cache.maxBytes)) {
      this.cache.delete(this.cache.entries.keys().next().value);
      this.cache.evictions++;
    }
    const {locations,pages} = this.upload(this.initialSprites);
    let buffer;
    try {
      const {values,batches,count} = buildBatches(commands,locations);
      buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
      gl.bufferData(gl.ARRAY_BUFFER,values,gl.STATIC_DRAW);
      bundle = {buffer,pages,commands,batches,count,index:new SpatialIndex(batches),
        bytes:values.byteLength+pages.reduce((n,p)=>n+p.bytes,0)};
      return this.cache.set(identity,bundle,bundle.bytes);
    } catch(error) {
      if (buffer) gl.deleteBuffer(buffer);
      for(const page of pages) gl.deleteTexture(page.texture);
      throw error;
    }
  }
  prepareCanvas(layers,tileW,tileH,definitions,renderorder,identity) {
    let prepared = this.commandCache.get(identity);
    if (prepared) return prepared;
    const commands = mapDrawCommands(layers,tileW,tileH,definitions,renderorder)
      .map(command => ({...command,bounds:quadBounds(command.quad,command.rotation)}));
    prepared = {commands,index:new SpatialIndex(commands)};
    return this.commandCache.set(identity,prepared,commands.length*64);
  }
  renderCanvas(scale,x,y,w,h,tileW,tileH,layers,definitions,renderorder,showObjects,identity,frame) {
    const start = performance.now();
    const prepared = this.prepareCanvas(layers,tileW,tileH,definitions,renderorder,identity);
    const ctx = this.ctx;
    ctx.clearRect(0,0,this.canvas.width,this.canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.save();
    ctx.setTransform(1/scale,0,0,1/scale,-x/scale,-y/scale);
    const viewport = [x-scale,y-scale,x+w+scale,y+h+scale];
    const commands = prepared.index.query(viewport);
    let processedInstances = 0;
    for (const command of commands) {
      if (command.object && !showObjects) continue;
      const image = this.initialSprites.get(command.raw & 0x0fffffff);
      if (!image) continue;
      const [qx,qy,qw,qh] = command.quad;
      const raw = command.raw >>> 0;
      const horizontal = !!(raw & 0x80000000), vertical = !!(raw & 0x40000000), diagonal = !!(raw & 0x20000000);
      let a,b,c,d,e,f;
      if (diagonal) {
        a = 0; b = vertical ? -1 : 1;
        c = horizontal ? -1 : 1; d = 0;
        e = horizontal ? 1 : 0; f = vertical ? 1 : 0;
      } else {
        a = horizontal ? -1 : 1; b = 0;
        c = 0; d = vertical ? -1 : 1;
        e = horizontal ? 1 : 0; f = vertical ? 1 : 0;
      }
      ctx.save();
      ctx.globalAlpha = command.opacity;
      ctx.translate(qx,qy);
      ctx.rotate(command.rotation);
      ctx.scale(qw,qh);
      ctx.transform(a,b,c,d,e,f);
      ctx.scale(1/image.width,1/image.height);
      ctx.drawImage(image,0,0);
      ctx.restore();
      processedInstances++;
    }
    ctx.restore();
    this.lastFrame = frame;
    this.stats = {cpuSubmissionMs:performance.now()-start,drawCalls:processedInstances,textureBinds:0,
      processedInstances,totalInstances:prepared.commands.length,visibleBatches:commands.length,
      totalBatches:prepared.commands.length,textureCount:0,artworkImageCount:this.initialSprites.size,
      estimatedTextureBytes:0,commandCache:this.commandCache.snapshot(),cachedTerrain:false,backend:'canvas2d'};
    publishPerformance('renderer',this.stats);
    publishPerformance('inspectVisible',()=>{
      let tiles=0,objects=0;
      for(const command of prepared.commands) if((showObjects||!command.object)&&intersects(command.bounds,viewport)) {
        if(command.object) objects++; else tiles++;
      }
      return {visibleTileCount:tiles,visibleObjectCount:objects,visibilityTest:'quad AABB with one-pixel margin',...this.stats};
    });
  }
  release(bundle) {
    // The driver already discarded handles belonging to a lost context.
    if (!this.gl || this.lost) return;
    this.gl.deleteBuffer(bundle.buffer);
    for(const page of bundle.pages) this.gl.deleteTexture(page.texture);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.cache.clear();
    this.commandCache.clear();
    if (this.gl && !this.lost) {
      this.gl.deleteBuffer(this.vertices); this.gl.deleteVertexArray(this.vao); this.gl.deleteProgram(this.program);
    }
    if (this.gl) {
      this.canvas.removeEventListener?.('webglcontextlost',this.onLost);
      this.canvas.removeEventListener?.('webglcontextrestored',this.onRestored);
      if (!this.lost) this.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    this.initialSprites = null;
    this.active = null;
    this.lastFrame = null;
    this.onInvalidate = null;
    publishPerformance('inspectVisible',undefined);
    publishPerformance('renderer',null);
  }
  resize(width,height) {
    this.canvas.width = width; this.canvas.height = height;
    if (this.gl) {
      this.gl.viewport(0,0,width,height);
      this.gl.uniform2f(this.uResolution,width,height);
    }
    this.lastFrame = null;
  }
  render(scale,x,y,w,h,gw,gh,wf,hf,tileW,tileH,layers,definitions={},renderorder='right-down',showObjects=true,identity=layers) {
    if (this.lost || this.disposed) return;
    const frame = [scale,x,y,w,h,identity,showObjects];
    if (this.lastFrame?.every((n,i)=>n===frame[i])) {
      this.stats = {...this.stats,drawCalls:0,textureBinds:0,processedInstances:0,cachedTerrain:true};
      publishPerformance('renderer',this.stats);
      return;
    }
    if (!this.gl) {
      this.renderCanvas(scale,x,y,w,h,tileW,tileH,layers,definitions,renderorder,showObjects,identity,frame);
      return;
    }
    const start = performance.now();
    const bundle = this.prepare(layers,tileW,tileH,definitions,renderorder,identity);
    this.active = bundle;
    const gl = this.gl;
    gl.useProgram(this.program); gl.bindVertexArray(this.vao);
    gl.uniform3f(this.uOffset,x,y,scale);
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA,gl.ONE_MINUS_SRC_ALPHA,gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.ARRAY_BUFFER,bundle.buffer);
    const viewport = [x-scale,y-scale,x+w+scale,y+h+scale];
    const batches = bundle.index.query(viewport);
    let lastPage, drawCalls=0, textureBinds=0, processedInstances=0;
    for(const batch of batches) {
      if (batch.object && !showObjects) continue;
      if(lastPage!==batch.page) {
        gl.bindTexture(gl.TEXTURE_2D_ARRAY,batch.page.texture); lastPage=batch.page; textureBinds++;
      }
      const stride=INSTANCE_FLOATS*4, at=batch.first*stride;
      gl.vertexAttribPointer(1,4,gl.FLOAT,false,stride,at);
      gl.vertexAttribPointer(2,4,gl.FLOAT,false,stride,at+16);
      gl.vertexAttribPointer(3,1,gl.FLOAT,false,stride,at+32);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP,0,4,batch.count);
      drawCalls++; processedInstances+=batch.count;
    }
    this.lastFrame=frame;
    this.stats={cpuSubmissionMs:performance.now()-start,drawCalls,textureBinds,processedInstances,totalInstances:bundle.count,
      visibleBatches:batches.length,totalBatches:bundle.batches.length,textureCount:bundle.pages.length,
      artworkImageCount:bundle.pages.reduce((n,p)=>n+p.layers,0),
      estimatedTextureBytes:bundle.pages.reduce((n,p)=>n+p.bytes,0),gpuCache:this.cache.snapshot(),cachedTerrain:false};
    publishPerformance('renderer',this.stats);
    publishPerformance('inspectVisible',()=>{
      let tiles=0,objects=0;
      for(const c of bundle.commands) if((showObjects||!c.object)&&intersects(quadBounds(c.quad,c.rotation),viewport)) {
        if(c.object) objects++; else tiles++;
      }
      return {visibleTileCount:tiles,visibleObjectCount:objects,visibilityTest:'quad AABB with one-pixel margin',...this.stats};
    });
  }
}
