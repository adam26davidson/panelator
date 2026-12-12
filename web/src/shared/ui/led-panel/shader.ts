// The LED look (spec 230 AC-15): a WebGL2 fragment shader over the frame uploaded as an RGBA8 texture. Each LED is a disc
// of diameter 0.75 of its cell, centred, the cell around it black; each lit LED's colour spreads past its disc with a
// falloff that is zero one cell from its centre; the glow of the 3 x 3 neighbourhood is added and the sum clamped.
const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uFrame;
uniform vec2 uPanel;
uniform float uCell;
uniform float uHeight;
out vec4 outColor;
vec3 led(vec2 c) {
  if (c.x < 0.0 || c.y < 0.0 || c.x >= uPanel.x || c.y >= uPanel.y) return vec3(0.0);
  return texelFetch(uFrame, ivec2(c), 0).rgb;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uHeight - gl_FragCoord.y) / uCell;
  vec2 cell = floor(p);
  float e = 0.5 / uCell;
  float d = length(p - (cell + 0.5));
  vec3 color = led(cell) * (1.0 - smoothstep(0.375 - e, 0.375 + e, d));
  vec3 glow = vec3(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 n = cell + vec2(float(i), float(j));
      float f = max(0.0, 1.0 - length(p - (n + 0.5)));
      glow += led(n) * 0.35 * f * f;
    }
  }
  outColor = vec4(min(color + glow, 1.0), 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type) as WebGLShader;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
  return shader;
}

/** RGB bytes (`width * height * 3`) as RGBA bytes with alpha 255. */
export function toRgba(frame: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    out[i * 4] = frame[i * 3] ?? 0;
    out[i * 4 + 1] = frame[i * 3 + 1] ?? 0;
    out[i * 4 + 2] = frame[i * 3 + 2] ?? 0;
    out[i * 4 + 3] = 255;
  }
  return out;
}

/** Whether this browser can create a WebGL2 context at all, probed once on a throwaway canvas. */
let probed: boolean | undefined;
export function webgl2Available(): boolean {
  if (probed !== undefined) return probed;
  if (typeof WebGL2RenderingContext === "undefined") {
    probed = false;
    return false;
  }
  const probe = document.createElement("canvas");
  const gl = probe.getContext("webgl2");
  probed = gl !== null;
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  return probed;
}

/** A drawer for the LED look on `canvas`, whose backing store is `cell` device pixels per LED. */
export function ledDrawer(canvas: HTMLCanvasElement, panel: { width: number; height: number }, cell: number) {
  // preserveDrawingBuffer: the tests (and a screenshot) read the canvas after it was drawn.
  const gl = canvas.getContext("webgl2", { preserveDrawingBuffer: true, antialias: false });
  if (!gl) return null;
  const program = gl.createProgram() as WebGLProgram;
  gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(program);
  gl.useProgram(program);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.uniform1i(gl.getUniformLocation(program, "uFrame"), 0);
  gl.uniform2f(gl.getUniformLocation(program, "uPanel"), panel.width, panel.height);
  gl.uniform1f(gl.getUniformLocation(program, "uCell"), cell);
  gl.uniform1f(gl.getUniformLocation(program, "uHeight"), panel.height * cell);
  gl.viewport(0, 0, canvas.width, canvas.height);
  return (frame: Uint8Array | null) => {
    const rgba = frame ? toRgba(frame, panel.width, panel.height) : new Uint8Array(panel.width * panel.height * 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, panel.width, panel.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
