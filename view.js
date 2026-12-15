// The 3D ship: plain WebGL2, no library. One mesh, one draw call, light read from a baked map.
// The map has three channels (key light, fill light, glow that the windows and engine throw on the hull), so the glow is
// true to the ship's shape and only needs to be multiplied by the live level.
// Draws only when something has changed or is moving: call wake() after changing anything from outside.

const FOV = 24 * Math.PI / 180, QUIET_MS = 20000;
// The two lit areas in ship space (origin = centre of the ship): corners and outward direction. Same numbers as model/build.mjs.
const REACH = [[1.9, -1.4, 1.85], [1.9, -1.4, -3.45], [1.4, -.45, 3.4], [1.95, -.45, -3.3], [1.2, 1.4, -3.35], [1.1, 1.4, 1.5]]; // outer points, mirrored in x
const up = [0, 0.7327, -0.6806], at = (x, s) => [x, -0.464 + up[1] * s, 3.236 + up[2] * s];
const AREAS = {
  white: { corners: [at(-1.03, 1.25), at(1.03, 1.25), at(1.03, 1.95), at(-1.03, 1.95)], out: [0, 0.6806, 0.7327] },
  blue: { corners: [[1.03, .57, -3.02], [-1.03, .57, -3.02], [-1.03, 1.08, -3.02], [1.03, 1.08, -3.02]], out: [0, 0, -1] },
};
export const VIEWS = { home: [0.66, 0.24], front: [0.12, 0.2], rear: [Math.PI - 0.42, 0.2], flare: [Math.PI - 0.4, 0.1, .8] };

const VS_SHIP = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aOct; layout(location=2) in vec2 aUv; layout(location=3) in float aPaint;
uniform mat4 uVP; uniform float uScale; uniform vec4 uPaint[16];
out vec3 vP; out vec3 vN; out vec2 vUv; flat out vec4 vC;
void main(){ vec2 e=aOct; vec3 n=vec3(e,1.-abs(e.x)-abs(e.y)); float t=max(-n.z,0.); n.x+=n.x>=0.?-t:t; n.y+=n.y>=0.?-t:t;
 vP=aPos*uScale; vN=normalize(n); vUv=aUv; vC=uPaint[int(aPaint+.5)]; gl_Position=uVP*vec4(vP,1.); }`;

const EMIT = `
uniform vec2 uLevel;                                         // light out, linear
const vec3 WARM=vec3(1.,.61,.25), BLUE=vec3(.035,.15,1.);
// How each lit part looks: hottest in front of its one LED, as on the real ship.
vec3 emit(float glow, vec3 p){
 if(glow<.5) return vec3(0.);
 if(glow<1.5){ float d=length(vec2(p.x*.95,(p.y-.62)*1.5)); return WARM*uLevel.x*(1.15+3.6*exp(-d*d*3.2)); }
 float d=length(vec2(p.x*.75,(p.y-.60)*1.6)); return (BLUE*(2.6+3.*exp(-d*d*2.))+vec3(.62,.60,.2)*(.25+exp(-d*d*2.4)))*uLevel.y; }`;

const FS_SHIP = `#version 300 es
precision highp float;
in vec3 vP; in vec3 vN; in vec2 vUv; flat in vec4 vC; out vec4 o;
uniform sampler2D uMap; uniform vec3 uEye, uRange;
${EMIT}
float ch(float k){ float v=texture(uMap,vec2(vUv.x,(clamp(vUv.y,.001,.999)+k)/3.)).r; return v*v; }
void main(){
 float key=ch(0.)*uRange.x, fill=ch(1.)*uRange.y, spill=ch(2.)*uRange.z;
 vec3 n=normalize(vN), e=normalize(uEye-vP), k=normalize(vec3(.62,.78,.62)), h=normalize(e+k);
 bool front=vP.z>0.;
 vec3 glow=front?WARM*vec3(1.,1.06,1.15)*uLevel.x*2.6:BLUE*vec3(1.,.85,1.)*uLevel.y*7.5;
 vec3 light=vec3(1.,.955,.90)*key*.54+vec3(.58,.72,.95)*fill*.115+glow*spill;
 float shiny=vC.a>.5?.5:.10;
 float lit=min(1.,key*1.4);
 float fres=pow(1.-max(dot(n,e),0.),4.);
 vec3 c=vC.rgb*light+vec3(1.,.97,.92)*pow(max(dot(n,h),0.),vC.a>.5?180.:38.)*shiny*lit+vec3(.5,.62,.8)*fres*fill*.10+emit(vC.a,vP);
 c=1.-exp(-c*1.25);
 c=pow(c,vec3(1./2.2));
 o=vec4(c+(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)/255.,1.); }`;

const FS_EMIT = `#version 300 es
precision highp float;
in vec3 vP; in vec3 vN; in vec2 vUv; flat in vec4 vC; out vec4 o;
${EMIT}
void main(){ o=vec4(emit(vC.a,vP)*.125,1.); }`;

const VS_FULL = `#version 300 es
out vec2 vT; void main(){ vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.); vT=p*.5+.5; gl_Position=vec4(p,1.,1.); }`;

const FS_SKY = `#version 300 es
precision highp float;
in vec2 vT; out vec4 o; uniform vec3 uX,uY,uZ; uniform vec2 uTan; uniform float uBlue;
void main(){ vec2 q=vT*2.-1.; vec3 d=normalize(uX*q.x*uTan.x+uY*q.y*uTan.y-uZ);
 float a=max(dot(d,normalize(vec3(-.28,-.20,-.94))),0.), b=max(dot(d,normalize(vec3(.85,.1,-.5))),0.), g=max(dot(d,normalize(vec3(-.10,.05,.99))),0.);
  // Two soft washes of colour, like the gels on the old sets: red behind the front view, blue-green behind the rear view.
 float w=.5+.5*sin(d.x*5.1+sin(d.y*7.3+d.z*3.)*1.3+d.z*2.);
 vec3 c=vec3(.0007,.0008,.0011)+vec3(.019,.0034,.0036)*pow(a,9.)*(.35+.65*w)+vec3(.0016,.0085,.0105)*pow(b,8.)*(.3+.7*w)+vec3(.0016,.0070,.0120)*pow(g,7.)*(.3+.7*w);
 c=pow(c,vec3(1./2.2));
 o=vec4(c+(fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453)-.5)*1.4/255.,1.); }`;

const VS_STAR = `#version 300 es
precision highp float;
layout(location=0) in vec4 aStar; layout(location=1) in float aTint;
uniform mat4 uVP; uniform vec2 uPx; uniform float uTravel,uStretch,uSize; out vec2 vQ; out float vH; out vec4 vC;
void main(){ float s=float(gl_VertexID&1)*2.-1., e=float(gl_VertexID>>1)*2.-1.;
 vec3 p=aStar.xyz; p.z=mod(p.z-uTravel+80.,160.)-80.;
 vec4 a=uVP*vec4(p.xy,p.z-uStretch,1.), b=uVP*vec4(p.xy,p.z+uStretch,1.);
 float edge=smoothstep(80.,64.,abs(p.z));
 if(a.w<1.||b.w<1.){ gl_Position=vec4(2.,2.,2.,1.); vQ=vec2(0.); vH=0.; vC=vec4(0.); return; }
 vec2 A=a.xy/a.w/uPx, B=b.xy/b.w/uPx, d=B-A; float l=length(d); vec2 t=l>.001?d/l:vec2(1.,0.), n=vec2(-t.y,t.x);
 float r=uSize*aStar.w; vec2 m=e<0.?A-t*r:B+t*r; vec2 c=m+n*s*r;
 vH=l*.5/r; vQ=vec2(s,e*(1.+vH)); vC=vec4(mix(vec3(1.,.80,.62),vec3(.72,.84,1.),aTint),edge*min(1.,3.*r/(r*2.+l)+.25)); vC.a*=.30+.35*aStar.w; gl_Position=vec4(c*uPx,.9999,1.); }`;
const FS_STAR = `#version 300 es
precision mediump float;
in vec2 vQ; in float vH; in vec4 vC; out vec4 o; void main(){ float a=max(0.,1.-length(vec2(vQ.x,max(0.,abs(vQ.y)-vH)))); o=vec4(vC.rgb*vC.a*min(1.,a*a*1.6),1.); }`;

const FS_DOWN = `#version 300 es
precision mediump float;
in vec2 vT; out vec4 o; uniform sampler2D uTex; uniform vec2 uD;
void main(){ o=.25*(texture(uTex,vT+uD*vec2(-1.,-1.))+texture(uTex,vT+uD*vec2(1.,-1.))+texture(uTex,vT+uD*vec2(-1.,1.))+texture(uTex,vT+uD)); }`;
const FS_UP = `#version 300 es
precision mediump float;
in vec2 vT; out vec4 o; uniform sampler2D uTex; uniform vec2 uD; uniform float uGain;
void main(){ vec4 c=texture(uTex,vT)*4.; c+=2.*(texture(uTex,vT+vec2(uD.x,0.))+texture(uTex,vT-vec2(uD.x,0.))+texture(uTex,vT+vec2(0.,uD.y))+texture(uTex,vT-vec2(0.,uD.y)));
 c+=texture(uTex,vT+uD)+texture(uTex,vT-uD)+texture(uTex,vT+uD*vec2(1.,-1.))+texture(uTex,vT+uD*vec2(-1.,1.)); o=c*uGain/16.; }`;
const FS_BLOOM = `#version 300 es
precision highp float;
in vec2 vT; out vec4 o; uniform sampler2D uTex; uniform float uGain;
void main(){ vec3 c=texture(uTex,vT).rgb*uGain; c=1.-exp(-c); c=pow(c,vec3(1./2.2)); c*=smoothstep(vec3(0.),vec3(.10),c);
 o=vec4(max(vec3(0.),c+(fract(sin(dot(gl_FragCoord.xy,vec2(39.3468,11.135)))*43758.5453)-.5)/200.*step(.004,c)),1.); }`;

// ---- small vector and matrix helpers (column-major) ------------------------------------------------------------------
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = x => { x = clamp(x, 0, 1); return x * x * x * (x * (6 * x - 15) + 10); };
const near = a => { a %= 2 * Math.PI; return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; };

async function loadShip(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  let buf = await r.arrayBuffer(); const b = new Uint8Array(buf);
  // Gzipped by the build. Some servers undo that on the way, so look before unpacking.
  if (b[0] === 0x1f && b[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const n = new DataView(buf).getUint32(0, true), info = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
  const bytes = new Uint8Array(buf, 4 + n); let at = 0;
  const plane = len => { const o = new Int16Array(len); let p = 0; for (let i = 0; i < len; i++) { p += bytes[at + i] | bytes[at + len + i] << 8; o[i] = p; } at += len * 2; return o; };
  const p = [...Array(8)].map(() => plane(info.vertices)), index = new Uint16Array(plane(info.indices).buffer);
  const data = new ArrayBuffer(info.vertices * 16), s = new Int16Array(data), c = new Int8Array(data); // pos 3×i16, uv 2×i16, normal 2×i8, paint i8
  for (let i = 0; i < info.vertices; i++) { for (let k = 0; k < 5; k++) s[i * 8 + k] = p[k][i]; c[i * 16 + 10] = p[5][i]; c[i * 16 + 11] = p[6][i]; c[i * 16 + 12] = p[7][i]; }
  return { info, index, data };
}
async function loadImage(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const blob = await r.blob();
  if (window.createImageBitmap) try { return await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }); } catch { /* try the old way */ }
  const img = new Image(), u = URL.createObjectURL(blob); img.src = u; await img.decode(); URL.revokeObjectURL(u); return img;
}

/**
 * levels(now) → { white, blue, boost, moving }: what to show now, perceived 0–1; boost 0–1 stretches the stars.
 * onTap('white' | 'blue' | null), onMove(byUser): the camera changed, onLost(): the drawing context is gone for good.
 */
export async function createView(canvas, { base, levels, onTap, onMove, onLost }) {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, depth: true, powerPreference: 'default' });
  if (!gl) throw new Error('no WebGL2');
  const [ship, map] = await Promise.all([loadShip(base + 'ship.bin'), loadImage(base + 'light.webp')]);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let G = null, bloom = null, frames = 0;

  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); p.log = () => [...gl.getAttachedShaders(p)].map(x => gl.getShaderInfoLog(x)).join(' ') + gl.getProgramInfoLog(p); }
    gl.linkProgram(p); return p;
  }
  function setup() {
    const P = { ship: program(VS_SHIP, FS_SHIP), emit: program(VS_SHIP, FS_EMIT), sky: program(VS_FULL, FS_SKY), star: program(VS_STAR, FS_STAR), down: program(VS_FULL, FS_DOWN), up: program(VS_FULL, FS_UP), bloom: program(VS_FULL, FS_BLOOM) };
    for (const k in P) { if (!gl.getProgramParameter(P[k], gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(k + ': ' + P[k].log()); const p = P[k], u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const n = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[n] = gl.getUniformLocation(p, n); } P[k] = { p, u }; }
    const shipVao = gl.createVertexArray(); gl.bindVertexArray(shipVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, ship.data, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ship.index, gl.STATIC_DRAW);
    [[0, 3, gl.SHORT, false, 0], [1, 2, gl.BYTE, true, 10], [2, 2, gl.SHORT, true, 6], [3, 1, gl.BYTE, false, 12]].forEach(([i, n, t, norm, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, t, norm, 16, o); });
    // Stars: fixed random places in a tube around the ship, none close to it.
    const N = 1100, st = new Float32Array(N * 5); let seed = 1701; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < N; i++) { const a = rnd() * 2 * Math.PI, r = 13 + 62 * Math.sqrt(rnd()), big = rnd(); st.set([Math.cos(a) * r, Math.sin(a) * r, rnd() * 160 - 80, big > .96 ? 2 : big > .8 ? 1.35 : .8 + rnd() * .3, rnd()], i * 5); }
    const starVao = gl.createVertexArray(); gl.bindVertexArray(starVao); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, st, gl.STATIC_DRAW);
    [[0, 4, 0], [1, 1, 16]].forEach(([i, n, o]) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, n, gl.FLOAT, false, 20, o); gl.vertexAttribDivisor(i, 1); });
    const fullVao = gl.createVertexArray(); gl.bindVertexArray(null);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, map);
    if (gl.getError()) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, map); // grey either way: the shader reads red
    linear();
    const lin = c => ((c / 255 + .055) / 1.055) ** 2.4, paint = new Float32Array(64); ship.info.paint.forEach((c, i) => paint.set([...c.map(lin), ship.info.glow[i]], i * 4));
    for (const k of ['ship', 'emit']) { gl.useProgram(P[k].p); gl.uniform1f(P[k].u.uScale, ship.info.scale); gl.uniform4fv(P[k].u.uPaint, paint); }
    gl.useProgram(P.ship.p); gl.uniform3fv(P.ship.u.uRange, ship.info.light);
    G = { P, shipVao, starVao, fullVao, tex, N, half: !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float')) }; bloom = null;
  }
  const linear = () => { for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); };
  function makeBloom(W, H) {
    if (bloom) { for (const l of bloom) { gl.deleteTexture(l.t); gl.deleteFramebuffer(l.f); if (l.d) gl.deleteRenderbuffer(l.d); } }
    bloom = []; let w = Math.max(8, W >> 2), h = Math.max(8, H >> 2);
    for (let i = 0; i < 6 && Math.min(w, h) > 5; i++) {
      const t = gl.createTexture(), f = gl.createFramebuffer(); gl.bindTexture(gl.TEXTURE_2D, t);
      if (G.half) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null); else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      linear(); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      const l = { t, f, w, h }; if (!i) { l.d = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, l.d); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, l.d); }
      bloom.push(l); w = Math.max(1, w >> 1); h = Math.max(1, h >> 1);
    }
  }

  // ---- camera: orbits the ship -----------------------------------------------------------------------------------------
  const cam = { yaw: VIEWS.home[0], pitch: VIEWS.home[1], zoom: 1, vy: 0, vp: 0, eye: null, VP: null };
  let flight = null, W = 1, H = 1, cssW = 1, cssH = 1, pad = { top: 0, bottom: 0 };
  function place() {
    const cp = Math.cos(cam.pitch), dir = [Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), Math.cos(cam.yaw) * cp];
    const usable = Math.max(60, cssH - pad.top - pad.bottom), tan = Math.tan(FOV / 2) * cssH / usable;
    // Far enough for every outer point of the ship to fit, from whichever side it is seen.
    const z = dir, x = unit(cross([0, 1, 0], z)), y = cross(z, x), tx = Math.tan(FOV / 2) * cssW / usable; let fit = 0;
    for (const p of REACH) for (const s of [1, -1]) { const q = [p[0] * s, p[1], p[2]]; fit = Math.max(fit, Math.abs(dot(x, q)) / (tx * .86) + dot(z, q), Math.abs(dot(y, q)) / (Math.tan(FOV / 2) * .9) + dot(z, q)); }
    const dist = fit * cam.zoom, eye = dir.map(v => v * dist);
    const n = .5, f = 260, sy = (pad.bottom - pad.top) / cssH; // shift the picture to the middle of the free area
    const pr = [1 / tx, 0, 0, 0, 0, 1 / tan, 0, 0, 0, -sy, -(f + n) / (f - n), -1, 0, 0, -2 * f * n / (f - n), 0];
    const vw = [x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1];
    const m = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += pr[k * 4 + r] * vw[c * 4 + k]; m[c * 4 + r] = s; }
    Object.assign(cam, { eye, VP: m, x, y, z, tan: [tx, tan] });
  }
  const project = p => { const m = cam.VP, w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; return [(m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w * cssW / 2 + cssW / 2, cssH / 2 - (m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w * cssH / 2]; };
  const faces = k => { const a = AREAS[k], c = [0, 1, 2].map(i => a.corners.reduce((s, p) => s + p[i] / 4, 0)), v = unit(cam.eye.map((e, i) => e - c[i])); return dot(v, a.out); };
  function area(k) { if (!cam.VP) place(); return faces(k) > .08 ? AREAS[k].corners.map(project) : null; }
  function pick(x, y) {
    for (const k of ['white', 'blue']) { const q = area(k); if (!q) continue; let inside = 0, best = 1e9;
      q.forEach((a, i) => { const b = q[(i + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1), 0, 1); best = Math.min(best, Math.hypot(a[0] + dx * t - x, a[1] + dy * t - y)); inside += Math.sign(dx * (y - a[1]) - dy * (x - a[0])); });
      if (Math.abs(inside) === 4 || best < 22) return k; }
    return null;
  }
  function fly(name, ms = 1500) {
    const [yaw, pitch] = Array.isArray(name) ? name : VIEWS[name], zoom = (Array.isArray(name) ? name : VIEWS[name])[2] ?? 1;
    if (reduced.matches) { Object.assign(cam, { yaw, pitch, zoom, vy: 0, vp: 0 }); flight = null; place(); dirty = true; wake(); onMove?.(false); return; }
    // Always swing past the port side, where the lettering reads nose first.
    flight = { t0: 0, ms, from: [cam.yaw, cam.pitch, cam.zoom], to: [cam.yaw + near(yaw - cam.yaw), pitch, zoom] }; cam.vy = cam.vp = 0; wake();
  }
  const userMoved = () => { flight = null; dirty = true; onMove?.(true); wake(); };
  const turn = (dx, dy) => { cam.yaw -= dx; cam.pitch = clamp(cam.pitch + dy, -.9, 1.35); };
  const zoomBy = f => { cam.zoom = clamp(cam.zoom * f, .38, 1.7); };

  const pointers = new Map(); let press = null, pinch = 0;
  canvas.addEventListener('pointerdown', e => {
    if (e.button) return; canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.offsetX, e.offsetY]); cam.vy = cam.vp = 0;
    press = pointers.size === 1 ? { x: e.offsetX, y: e.offsetY, t: e.timeStamp, last: e.timeStamp } : null;
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a[0] - b[0], a[1] - b[1]); }
  });
  canvas.addEventListener('pointermove', e => {
    const p = pointers.get(e.pointerId); if (!p) { if (e.pointerType === 'mouse') canvas.style.cursor = pick(e.offsetX, e.offsetY) ? 'pointer' : ''; return; }
    const dx = e.offsetX - p[0], dy = e.offsetY - p[1]; pointers.set(e.pointerId, [e.offsetX, e.offsetY]);
    if (press && Math.hypot(e.offsetX - press.x, e.offsetY - press.y) > 8) press.moved = true;
    if (press && !press.moved) return;
    const k = 5 / Math.min(cssW, 620);
    if (pointers.size === 1) { turn(dx * k, dy * k); const dt = Math.max(8, e.timeStamp - (press?.last ?? 0)) / 1000; cam.vy = clamp(.6 * cam.vy - .4 * dx * k / dt, -4, 4); cam.vp = clamp(.6 * cam.vp + .4 * dy * k / dt, -3, 3); if (press) press.last = e.timeStamp; }
    else { const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch && d) zoomBy(pinch / d); pinch = d; turn(dx * k / 2, dy * k / 2); }
    userMoved();
  });
  const release = e => {
    if (!pointers.delete(e.pointerId)) return;
    if (press && !press.moved && e.type === 'pointerup' && e.timeStamp - press.t < 500) onTap?.(pick(e.offsetX, e.offsetY));
    if (!press?.moved || e.timeStamp - press.last > 60 || reduced.matches) cam.vy = cam.vp = 0;
    press = null; wake();
  };
  canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', e => { e.preventDefault(); zoomBy(Math.exp(clamp(e.deltaY, -60, 60) * .004)); userMoved(); }, { passive: false });
  canvas.addEventListener('keydown', e => {
    const k = { ArrowLeft: [.14, 0], ArrowRight: [-.14, 0], ArrowUp: [0, .1], ArrowDown: [0, -.1] }[e.key];
    if (k) turn(...k); else if (e.key === '+' || e.key === '=') zoomBy(.9); else if (e.key === '-') zoomBy(1.1); else return;
    e.preventDefault(); userMoved();
  });

  // ---- drawing ---------------------------------------------------------------------------------------------------------
  let quietAt = 0, dirty = true, raf = 0, last = 0, travel = 20, speed = 0, stretch = 0, shown = [-1, -1], paused = false, lost = false, skip = 0;
  function draw(lv, boost) {
    const { P } = G, full = (p) => { gl.useProgram(p.p); gl.bindVertexArray(G.fullVao); };
    const lw = lv[0] ** 1.7, lb = lv[1] ** 1.7, glowing = lw + lb > 1e-5;
    const drawShip = p => { gl.useProgram(p.p); gl.uniformMatrix4fv(p.u.uVP, false, cam.VP); gl.uniform2f(p.u.uLevel, lw, lb); gl.bindVertexArray(G.shipVao); gl.drawElements(gl.TRIANGLES, ship.info.indices, gl.UNSIGNED_SHORT, 0); };
    gl.activeTexture(gl.TEXTURE0);
    if (glowing) {
      gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthMask(true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, bloom[0].f); gl.viewport(0, 0, bloom[0].w, bloom[0].h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      drawShip(P.emit); gl.disable(gl.DEPTH_TEST);
      full(P.down); for (let i = 1; i < bloom.length; i++) { const s = bloom[i - 1], d = bloom[i]; gl.bindFramebuffer(gl.FRAMEBUFFER, d.f); gl.viewport(0, 0, d.w, d.h); gl.bindTexture(gl.TEXTURE_2D, s.t); gl.uniform2f(P.down.u.uD, .5 / s.w, .5 / s.h); gl.drawArrays(gl.TRIANGLES, 0, 3); }
      full(P.up); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); for (let i = bloom.length - 1; i > 0; i--) { const s = bloom[i], d = bloom[i - 1]; gl.bindFramebuffer(gl.FRAMEBUFFER, d.f); gl.viewport(0, 0, d.w, d.h); gl.bindTexture(gl.TEXTURE_2D, s.t); gl.uniform2f(P.up.u.uD, 1 / s.w, 1 / s.h); gl.uniform1f(P.up.u.uGain, i > 3 ? .5 : .72); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.bindTexture(gl.TEXTURE_2D, G.tex); gl.useProgram(P.ship.p); gl.uniform3fv(P.ship.u.uEye, cam.eye); drawShip(P.ship);
    gl.depthMask(false); // sky and stars only where the ship is not
    full(P.sky); gl.uniform3fv(P.sky.u.uX, cam.x); gl.uniform3fv(P.sky.u.uY, cam.y); gl.uniform3fv(P.sky.u.uZ, cam.z); gl.uniform2fv(P.sky.u.uTan, cam.tan); gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(P.star.p); gl.bindVertexArray(G.starVao); gl.uniformMatrix4fv(P.star.u.uVP, false, cam.VP); gl.uniform2f(P.star.u.uPx, 2 / W, 2 / H); gl.uniform1f(P.star.u.uTravel, travel); gl.uniform1f(P.star.u.uStretch, stretch); gl.uniform1f(P.star.u.uSize, W / cssW * 1.7); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, G.N);
    if (glowing) { gl.disable(gl.DEPTH_TEST); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR); full(P.bloom); gl.bindTexture(gl.TEXTURE_2D, bloom[0].t); gl.uniform1f(P.bloom.u.uGain, 1.15 + 1.5 * boost); gl.drawArrays(gl.TRIANGLES, 0, 3); }
    gl.bindVertexArray(null); frames++;
  }
  function tick(now) {
    raf = 0; if (paused || lost || !G) return;
    const lv = levels(now), changed = lv.white !== shown[0] || lv.blue !== shown[1];
    if (dirty || flight || pointers.size || cam.vy || cam.vp || changed || lv.boost > 0) quietAt = now;
    // Nothing touched and nothing changed for a while: the stars coast to a stop and drawing ends, until the next change.
    const still = reduced.matches || now - quietAt > QUIET_MS, target = still ? 0 : 1.15 * lv.blue + 34 * lv.boost;
    // Slow light and drifting stars look the same at 30 pictures a second; hands, flights and the flare get every frame.
    const calm = !dirty && !flight && !cam.vy && !cam.vp && !pointers.size && lv.boost < .01;
    if (calm && now - last < 30) { raf = requestAnimationFrame(tick); return; }
    const dt = Math.min(.1, (now - last) / 1000 || .016); last = now;
    speed += (target - speed) * (1 - Math.exp(-dt * (lv.boost > .01 ? 5 : 1.6))); if (Math.abs(target - speed) < .004) speed = target;
    travel = (travel + speed * dt) % 160; stretch = Math.max(0, speed - 1.3) * .055;
    let moved = false;
    if (flight) { flight.t0 ||= now; const t = (now - flight.t0) / flight.ms, k = smooth(t); cam.yaw = flight.from[0] + (flight.to[0] - flight.from[0]) * k; cam.pitch = flight.from[1] + (flight.to[1] - flight.from[1]) * k; cam.zoom = flight.from[2] + (flight.to[2] - flight.from[2]) * k; if (t >= 1) { flight = null; cam.yaw = near(cam.yaw); } moved = true; }
    else if ((cam.vy || cam.vp) && !pointers.size) { turn(-cam.vy * dt, cam.vp * dt); const d = Math.exp(-dt * 4.2); cam.vy *= d; cam.vp *= d; if (Math.hypot(cam.vy, cam.vp) < .012) cam.vy = cam.vp = 0; moved = true; }
    const l = [lv.white, lv.blue]; if (moved || dirty) { place(); onMove?.(false); }
    if (moved || dirty || speed > 0 || l[0] !== shown[0] || l[1] !== shown[1]) { draw(l, lv.boost); shown = l; dirty = false; }
    if (flight || cam.vy || cam.vp || speed > 0 || target > 0 || lv.moving) raf = requestAnimationFrame(tick);
  }
  function wake() { quietAt = performance.now(); if (!raf && !paused && !lost) { raf = requestAnimationFrame(tick); } }
  function resize() {
    const r = canvas.getBoundingClientRect(); if (!r.width || !r.height) return; cssW = r.width; cssH = r.height;
    let k = Math.min(devicePixelRatio || 1, 2); k = Math.min(k, Math.sqrt(3.2e6 / (cssW * cssH))); // at most 2 pixels per point and 3.2 million in all
    const w = Math.round(cssW * k), h = Math.round(cssH * k);
    if (w !== canvas.width || h !== canvas.height || !bloom) { canvas.width = W = w; canvas.height = H = h; makeBloom(W, H); }
    place(); dirty = true; onMove?.(false); if (!paused && !lost) { cancelAnimationFrame(raf); raf = 0; tick(performance.now()); }
  }
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; cancelAnimationFrame(raf); raf = 0; onLost?.(true); });
  canvas.addEventListener('webglcontextrestored', () => { try { lost = false; setup(); resize(); onLost?.(false); } catch (e) { console.error(e); lost = true; } });
  setup(); place(); new ResizeObserver(resize).observe(canvas); resize();

  return {
    wake, fly, area, resize,
    look: () => [near(cam.yaw), cam.pitch, cam.zoom],
    heading: () => flight ? [near(flight.to[0]), flight.to[1], flight.to[2]] : [near(cam.yaw), cam.pitch, cam.zoom], // where it is, or is going
    sees: k => { if (!cam.VP) place(); return faces(k) > .25; },
    touched: () => pointers.size > 0,
    pad(top, bottom) { pad = { top, bottom }; place(); dirty = true; wake(); },
    pause(on) { paused = on; if (on) { cancelAnimationFrame(raf); raf = 0; } else { last = performance.now(); dirty = true; wake(); } },
    set(yaw, pitch, zoom = 1) { Object.assign(cam, { yaw, pitch, zoom, vy: 0, vp: 0 }); flight = null; place(); dirty = true; wake(); },
    get frames() { return frames; },
    get lost() { return lost; },
  };
}
