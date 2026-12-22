// War scene, the soft parts (WebGL, drawn small and scaled up): cloudy sky, colour smoke,
// colour running down. Each pass renders into one small canvas, which the scene then draws into its 2D context.
(() => {
  const VS = "attribute vec2 p; varying vec2 uv; void main(){ uv = p * .5 + .5; gl_Position = vec4(p, 0., 1.); }";
  const FS = `precision highp float;
varying vec2 uv; uniform float T, asp, seed; uniform int mode; uniform vec4 A, B; uniform vec3 lo, hi;
float h3(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(mix(h3(i), h3(i+vec3(1,0,0)), f.x), mix(h3(i+vec3(0,1,0)), h3(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i+vec3(0,0,1)), h3(i+vec3(1,0,1)), f.x), mix(h3(i+vec3(0,1,1)), h3(i+vec3(1,1,1)), f.x), f.y), f.z); }
float fbm(vec3 p){ float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * n3(p); p = p * 2.03 + vec3(17.1, 9.2, 3.3); a *= .5; } return s / .97; }
vec3 pal(float t){ t = fract(t) * 6.;
  vec3 c0 = vec3(.95,.45,.56), c1 = vec3(.97,.68,.42), c2 = vec3(.93,.86,.58), c3 = vec3(.50,.85,.68), c4 = vec3(.42,.70,.86), c5 = vec3(.66,.52,.84);
  if (t < 1.) return mix(c0,c1,t); if (t < 2.) return mix(c1,c2,t-1.); if (t < 3.) return mix(c2,c3,t-2.);
  if (t < 4.) return mix(c3,c4,t-3.); if (t < 5.) return mix(c4,c5,t-4.); return mix(c5,c0,t-5.); }
void main(){
  vec2 p = vec2((uv.x - .5) * asp, uv.y);
  if (mode == 0) {
    // sky. A: horizon (0-1 up), contrast, drift, vignette
    float d = uv.y - A.x, k = 1. / (abs(d) + .22);
    vec3 q = vec3(p.x * k * 1.1 + T * A.z, k * 2.2 + seed, T * .035);
    float w = fbm(q * .7), c = fbm(q * vec3(1., 1.5, 1.) + w * 1.5), e = fbm(q * vec3(2.6, 3.8, 1.) + c * 2.);
    float v = smoothstep(.28, .72, c * .7 + e * .3);
    v = mix(.5, v, A.y) + .16 * (1. - A.y);
    // a brush's hard edge where a cloud's lit side starts
    v += .10 * A.y * smoothstep(.02, .0, abs(c - .52)) * step(.5, e);
    vec3 col = mix(lo, hi, clamp(v, 0., 1.));
    float r = length((uv - .5) * vec2(1.15, 1.)); col *= 1. - A.w * smoothstep(.35, .85, r);
    gl_FragColor = vec4(col, 1.);
  } else if (mode == 1) {
    // colour smoke. A: centre x, y (0-1), reach, strength; B: hue, hue spread, softness, rise
    vec3 q = vec3(p * 1.5 - vec2(0., T * B.w), T * .09 + seed);
    vec2 w = vec2(fbm(q), fbm(q + 5.2)); vec3 q2 = vec3(p * 1.7 + (w - .5) * 2.4 - vec2(0., T * B.w), T * .07 + seed);
    float n = fbm(q2), puff = fbm(q2 * 2.6 + 3.);
    float dist = length((uv - A.xy) * vec2(asp, 1.));
    float m = A.z - dist + (n - .5) * 1.0 + (puff - .5) * .28;
    float a = smoothstep(0., B.z, m);
    vec3 col = pal(B.x + (n - .5) * B.y * 2.2 + w.x * B.y);
    // lit from above: puffs have a pale top and a deeper underside
    float up = fbm(q2 + vec3(0., .16, 0.)) - n;
    col = mix(col, vec3(1.), clamp(.18 - up * 2.4, 0., .62)); col *= 1. - clamp(up * 1.5, 0., .32);
    a *= A.w * (.55 + .45 * smoothstep(.3, .6, puff));
    gl_FragColor = vec4(col * a, a);
  } else {
    // colour running down. A: how far down (0-1), strength, speed
    vec3 acc = vec3(0.); float al = 0.;
    for (int i = 0; i < 22; i++) { float f = float(i);
      float x0 = h3(vec3(f, seed, 1.)), w = mix(.0022, .0105, pow(h3(vec3(f, seed, 2.)), 3.)), sp = .6 + .8 * h3(vec3(f, seed, 3.));
      float wob = (fbm(vec3(uv.y * 3. + T * A.z * sp, f * 7., T * .15)) - .5) * .075 + (fbm(vec3(uv.y * 14. + T * A.z * sp * 2., f * 3., 1.)) - .5) * .012;
      float x = abs(uv.x - x0 - wob), body = fbm(vec3(uv.x * 60., uv.y * 5. + T * A.z * sp * 2., f));
      float tip = smoothstep(0., .22, uv.y - (1. - A.x * sp * 1.3));
      float a = smoothstep(w * (.2 + 2.6 * body), w * .1, x) * tip * smoothstep(.36, .56, body + .08);
      a += .34 * smoothstep(w * 6. + .014, 0., x) * tip * smoothstep(.3, .7, fbm(vec3(uv.x * 9., uv.y * 2.2 + T * A.z * .7, f + 8.))); a = clamp(a, 0., 1.) * A.y;
      vec3 c = pal(h3(vec3(f, seed, 4.))); c = mix(c, c * c, .55);
      acc = mix(acc, c, a); al = max(al, a); }
    gl_FragColor = vec4(acc * al / max(al, .001) * al, al);
  }
}`;
  let one = null; // one for the page: contexts are few
  window.WarGL = function () {
    if (one && !one.gl.isContextLost()) return one;
    const cv = document.createElement("canvas"), gl = cv.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
    if (!gl) return null;
    const mk = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    const pr = gl.createProgram(); gl.attachShader(pr, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, mk(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, "p"); gl.vertexAttribPointer(gl.getAttribLocation(pr, "p"), 2, gl.FLOAT, false, 0, 0);
    const U = {}; for (const n of ["T", "asp", "seed", "mode", "A", "B", "lo", "hi"]) U[n] = gl.getUniformLocation(pr, n);
    const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255);
    const MODE = { sky: 0, smoke: 1, run: 3 };
    return one = {
      canvas: cv, gl,
      // draws a pass `w` x `h` px and returns the canvas (good until the next pass)
      pass(name, w, h, o) {
        if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
        gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1i(U.mode, MODE[name]); gl.uniform1f(U.T, o.t); gl.uniform1f(U.asp, w / h); gl.uniform1f(U.seed, o.seed || 0);
        gl.uniform4fv(U.A, o.A || [0, 0, 0, 0]); gl.uniform4fv(U.B, o.B || [0, 0, 0, 0]);
        gl.uniform3fv(U.lo, rgb(o.lo || "#000000")); gl.uniform3fv(U.hi, rgb(o.hi || "#ffffff"));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        return cv;
      },
    };
  };
})();
