import { applyMatrix, type ColorMatrix } from '../lib/color';
import type { FrameSource } from './render';

/**
 * Couleurs appliquées par la carte graphique (WebGL) : Safari sur iPhone ne connaît pas ctx.filter.
 * Repli en JavaScript si WebGL n'est pas disponible.
 */

interface Gl {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  rows: (WebGLUniformLocation | null)[];
}

let state: Gl | null | undefined;

const VERT = 'attribute vec2 p; varying vec2 uv; void main(){ uv=vec2(p.x*.5+.5,.5-p.y*.5); gl_Position=vec4(p,0.,1.); }';
const FRAG =
  'precision mediump float; varying vec2 uv; uniform sampler2D t; uniform vec4 r; uniform vec4 g; uniform vec4 b;' +
  'void main(){ vec4 c=texture2D(t,uv); vec3 s=c.a>0.?c.rgb/c.a:c.rgb; vec4 v=vec4(s,1.);' +
  'gl_FragColor=vec4(clamp(vec3(dot(r,v),dot(g,v),dot(b,v)),0.,1.)*c.a,c.a); }';

function init(): Gl | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) return null;
  const compile = (type: number, src: string) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return s;
  };
  const prog = gl.createProgram();
  const v = compile(gl.VERTEX_SHADER, VERT);
  const f = compile(gl.FRAGMENT_SHADER, FRAG);
  if (!v || !f) return null;
  gl.attachShader(prog, v);
  gl.attachShader(prog, f);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [k, val] of [
    [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
    [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ] as const)
    gl.texParameteri(gl.TEXTURE_2D, k, val);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  canvas.addEventListener('webglcontextlost', () => {
    state = undefined;
  });
  return { canvas, gl, rows: ['r', 'g', 'b'].map((n) => gl.getUniformLocation(prog, n)) };
}

let cpu: HTMLCanvasElement | null = null;

/** Renvoie l'image corrigée. Le canvas renvoyé est réutilisé : le dessiner tout de suite. */
export function grade(src: FrameSource, w: number, h: number, m: ColorMatrix, maxSide: number): FrameSource {
  const k = Math.min(1, maxSide / Math.max(w, h));
  const W = Math.max(1, Math.round(w * k));
  const H = Math.max(1, Math.round(h * k));
  if (state === undefined) state = init();
  if (state) {
    const { gl, canvas, rows } = state;
    if (canvas.width !== W || canvas.height !== H) {
      canvas.width = W;
      canvas.height = H;
    }
    gl.viewport(0, 0, W, H);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    if (gl.getError() === gl.NO_ERROR) {
      rows.forEach((loc, i) => {
        gl.uniform4f(loc, m[i * 4] ?? 0, m[i * 4 + 1] ?? 0, m[i * 4 + 2] ?? 0, m[i * 4 + 3] ?? 0);
      });
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return canvas;
    }
  }
  cpu ??= document.createElement('canvas');
  cpu.width = W;
  cpu.height = H;
  const ctx = cpu.getContext('2d', { willReadFrequently: true });
  if (!ctx) return src;
  ctx.drawImage(src, 0, 0, W, H);
  const img = ctx.getImageData(0, 0, W, H);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const [r, g, b] = applyMatrix(m, (d[i] ?? 0) / 255, (d[i + 1] ?? 0) / 255, (d[i + 2] ?? 0) / 255);
    d[i] = r * 255;
    d[i + 1] = g * 255;
    d[i + 2] = b * 255;
  }
  ctx.putImageData(img, 0, 0);
  return cpu;
}
