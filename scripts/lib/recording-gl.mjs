// Records WebGL submissions for deterministic functional tests/source profiles.
// It does not compile shaders, rasterize pixels, measure a GPU or simulate FPS.
export function recordingGl() {
  const calls = {};
  let next = 0;
  const gl = new Proxy({}, { get:(_,name)=>{
    if (typeof name === 'string' && /^[A-Z_0-9]+$/.test(name)) return name;
    return (...args)=>{
      (calls[name] ??= []).push(args);
      if (name === 'getParameter') return args[0] === 'MAX_ARRAY_TEXTURE_LAYERS' ? 256 : 4096;
      if (name === 'getShaderParameter' || name === 'getProgramParameter') return true;
      if (name === 'getUniformLocation') return args[1];
      if (name === 'getExtension') return {loseContext:()=>{(calls.lost??=[]).push([]);}};
      return {id:++next};
    };
  }});
  return {gl,calls};
}
export async function withRecordingCanvas(run) {
  const original = globalThis.OffscreenCanvas;
  const contexts = [];
  globalThis.OffscreenCanvas = class {
    constructor(width,height) { this.width=width;this.height=height;this.events=new Map();this.recording=recordingGl();contexts.push(this.recording); }
    getContext(kind,options) { this.recording.contextOptions=options;return this.recording.gl; }
    addEventListener(name,listener) { this.events.set(name,listener); }
    removeEventListener(name) { this.events.delete(name); }
  };
  try { return await run(contexts); }
  finally { if(original===undefined)delete globalThis.OffscreenCanvas;else globalThis.OffscreenCanvas=original; }
}
