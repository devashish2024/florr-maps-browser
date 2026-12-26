import { mapDrawCommands, flipUvGlsl } from './tilegeometry.js';
import { FLIP_HORIZONTAL, FLIP_VERTICAL, FLIP_DIAGONAL } from "./consts.js";

const VERT_SOURCE = `#version 300 es
in vec2 coord;
out vec2 vcoord;
uniform vec2 resolution;
uniform vec4 data;
uniform vec3 offset;
uniform float rotation;
void main() {
  float t = (coord.x + 1.0) * 0.5;
  float s = (1.0 - coord.y) * 0.5;
  vec2 delta = data.zw * vec2(t, s);
  float c = cos(rotation), sn = sin(rotation);
  vec2 world = data.xy + vec2(c * delta.x - sn * delta.y, sn * delta.x + c * delta.y);
  vec2 pixel = floor((world - offset.xy) / offset.z + 0.5);
  float screenX = pixel.x, screenY = pixel.y;

  gl_Position = vec4(
    screenX / (resolution.x * 0.5) - 1.0,
    1.0 - screenY / (resolution.y * 0.5),
    0.0, 1.0
  );
  vcoord = coord;
}`;

const FRAG_SOURCE = `#version 300 es
precision highp float;
in vec2 vcoord;
out vec4 color;
uniform bool hori;
uniform bool vert;
uniform bool diag;
uniform sampler2D tex;
uniform float opacity;
void main() {
  vec2 position = vec2((vcoord.x + 1.0) * 0.5, (1.0 - vcoord.y) * 0.5);
${flipUvGlsl}
  color = texture(tex, position);
  color.a *= opacity;
}`;

export class TileRenderer {
  constructor(width, height, sprites) {
    this.canvas = new OffscreenCanvas(width, height);

    const gl = this.canvas.getContext("webgl2");
    if (!gl) throw new Error("WebGL2 not supported.");

    this.gl = gl;
    this.textures = new Map();
    this._setup(sprites);
    this.resize(width, height);
  }

  _setup(sprites) {
    const gl = this.gl;

    const vertex = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vertex, VERT_SOURCE);
    gl.compileShader(vertex);

    const fragment = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fragment, FRAG_SOURCE);
    gl.compileShader(fragment);

    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.useProgram(program);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.enableVertexAttribArray(0);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 1, 2, 3]), gl.STATIC_DRAW);

    this.uResolution = gl.getUniformLocation(program, "resolution");
    this.uHori = gl.getUniformLocation(program, "hori");
    this.uVert = gl.getUniformLocation(program, "vert");
    this.uDiag = gl.getUniformLocation(program, "diag");
    this.uData = gl.getUniformLocation(program, "data");
    this.uRotation = gl.getUniformLocation(program, "rotation");
    this.uOpacity = gl.getUniformLocation(program, "opacity");
    this.uOffset = gl.getUniformLocation(program, "offset");

    for (const [id, sprite] of sprites) {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sprite);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.textures.set(id, texture);
    }
  }

  dispose() {
    for (const texture of this.textures.values()) this.gl.deleteTexture(texture);
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
    this.textures.clear();
  }

  resize(width, height) {
    const gl = this.gl;
    this.canvas.width = width;
    this.canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.uniform2f(this.uResolution, width, height);
  }

  render(scale, x, y, w, h, gw, gh, wf, hf, tileW, tileH, layers, definitions = {}, renderorder = 'right-down', showObjects = true) {
    const gl = this.gl;
    if (this.layers !== layers) {
      this.layers = layers;
      this.commands = mapDrawCommands(layers, tileW, tileH, definitions, renderorder);
    }
    gl.uniform3f(this.uOffset, x, y, scale);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    // Separate alpha factors avoid multiplying source alpha twice in the
    // transparent WebGL canvas before it is composited onto the 2D canvas.
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    let lastTexture = null;
    let lastH = -1, lastV = -1, lastD = -1;
    for (const command of this.commands) {
      if (command.object && !showObjects) continue;
      const [qx, qy, qw, qh] = command.quad;
      // Rotated objects may extend outside their unrotated box. A conservative
      // radius keeps decorations visible at the edges of the viewport.
      const radius = command.rotation ? Math.hypot(qw, qh) : 0;
      if (qx + qw + radius < x || qy + qh + radius < y || qx - radius > x + w || qy - radius > y + h) continue;
      const tid = command.raw;
      const texture = this.textures.get(tid & 0x0fffffff);
      if (!texture) continue;
      if (texture !== lastTexture) {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        lastTexture = texture;
      }
      const isHori = (tid & FLIP_HORIZONTAL) !== 0 ? 1 : 0;
      const isVert = (tid & FLIP_VERTICAL) !== 0 ? 1 : 0;
      const isDiag = (tid & FLIP_DIAGONAL) !== 0 ? 1 : 0;
      if (isHori !== lastH) gl.uniform1i(this.uHori, lastH = isHori);
      if (isVert !== lastV) gl.uniform1i(this.uVert, lastV = isVert);
      if (isDiag !== lastD) gl.uniform1i(this.uDiag, lastD = isDiag);
      gl.uniform1f(this.uRotation, command.rotation);
      gl.uniform1f(this.uOpacity, command.opacity);
      gl.uniform4f(this.uData, ...command.quad);
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
    }
    gl.flush();
  }
}
