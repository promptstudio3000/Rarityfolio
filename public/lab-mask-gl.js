// LabMasking · 60 FPS WebGL2 Live Keying & Studio Compositor (with automatic Canvas2D fallback).
//
// Pipeline per frame (runs in <1 ms on mobile GPU):
//  1. Temporal blend between previous and current neural alpha masks (eliminates strobe/pop).
//  2. 5×5 Joint Bilateral Color-Guided Filter: weights neighboring mask taps by RGB similarity
//     to the full-res live video pixel, snapping the 320px neural mask onto crisp 1080p edges.
//  3. Subtle edge decontamination on semi-transparent fringes.
//  4. Live background synthesis: Dim, Studio White, Studio Black, Perspective 3D Grid, Studio Bokeh Blur,
//     or Transparent (checkerboard preview, true RGBA alpha on export).

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[4] = vec2[](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(1.0, 1.0));
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;

uniform sampler2D uVideo;
uniform sampler2D uMaskPrev;
uniform sampler2D uMaskCurr;
uniform float uMix;         // 0..1 temporal blend from prev -> curr
uniform int uBgMode;        // 0=dim, 1=white, 2=black, 3=3d-grid, 4=blur, 5=transparent
uniform float uStrength;    // 0..1 background replacement / dimming intensity
uniform float uEdgeGlow;    // 0 or 1 subtle contour highlight in live preview
uniform float uExport;      // 1 during photo export (true alpha in transparent mode, no rim glow)
uniform float uTime;        // seconds (for subtle 3D grid horizon shimmer)
uniform vec2 uRes;          // canvas pixels (w, h)
uniform vec2 uMaskTexel;    // 1.0 / maskSize
uniform vec2 uVideoTexel;   // 1.0 / videoSize
uniform float uHasMask;     // 0 before first neural frame arrives, 1 after
uniform vec2 uShift;        // live 60 FPS optical-flow UV shift between neural keyframes
uniform float uMotion;      // 0..1 live motion energy (drives vibration vs dead-straight lock)
uniform float uQuality;     // 0..1 combined edge-lock & mask crispness score
uniform vec2 uCenter;       // subject centroid (0..1) for smooth radial perimeter phase

float sampleBlendedMask(vec2 uv) {
  vec2 muv = clamp(uv - uShift, vec2(0.001), vec2(0.999));
  float a0 = texture(uMaskPrev, muv).r;
  float a1 = texture(uMaskCurr, muv).r;
  return mix(a0, a1, uMix);
}

// Fast 3x3 Sobel luminance gradient on the live 60 FPS video frame
float liveSobel(vec2 uv) {
  vec2 px = uVideoTexel * 1.2;
  const vec3 L = vec3(0.299, 0.587, 0.114);
  float tl = dot(texture(uVideo, uv + vec2(-px.x, -px.y)).rgb, L);
  float t  = dot(texture(uVideo, uv + vec2(  0.0, -px.y)).rgb, L);
  float tr = dot(texture(uVideo, uv + vec2( px.x, -px.y)).rgb, L);
  float l  = dot(texture(uVideo, uv + vec2(-px.x,   0.0)).rgb, L);
  float r  = dot(texture(uVideo, uv + vec2( px.x,   0.0)).rgb, L);
  float bl = dot(texture(uVideo, uv + vec2(-px.x,  px.y)).rgb, L);
  float b  = dot(texture(uVideo, uv + vec2(  0.0,  px.y)).rgb, L);
  float br = dot(texture(uVideo, uv + vec2( px.x,  px.y)).rgb, L);
  float gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
  float gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
  return length(vec2(gx, gy)) * 0.35;
}

// Semantic quality color ramp: coral (searching) -> amber -> cyan -> emerald (sharp edge lock)
vec3 qualityColor(float q) {
  vec3 cLow  = vec3(0.98, 0.32, 0.45);
  vec3 cMid  = vec3(0.98, 0.74, 0.18);
  vec3 cGood = vec3(0.22, 0.82, 0.99);
  vec3 cLock = vec3(0.16, 0.94, 0.62);
  if (q < 0.40) return mix(cLow, cMid, q / 0.40);
  if (q < 0.72) return mix(cMid, cGood, (q - 0.40) / 0.32);
  return mix(cGood, cLock, clamp((q - 0.72) / 0.24, 0.0, 1.0));
}

// 5x5 Joint Bilateral Color-Guided Mask Upsampling: snaps low-res neural mask onto sharp video edges.
float guidedMask(vec2 uv, vec3 centerRgb) {
  float sumW = 0.0;
  float sumA = 0.0;
  const float invColorSig2 = 1.0 / (2.0 * 0.11 * 0.11);
  const float invSpaceSig2 = 1.0 / (2.0 * 1.65 * 1.65);

  for (int dy = -2; dy <= 2; dy++) {
    for (int dx = -2; dx <= 2; dx++) {
      vec2 off = vec2(float(dx), float(dy)) * uMaskTexel * 1.15;
      vec2 suv = clamp(uv + off, vec2(0.001), vec2(0.999));
      vec3 sRgb = texture(uVideo, suv).rgb;
      float sA = sampleBlendedMask(suv);
      vec3 dCol = sRgb - centerRgb;
      float dist2 = float(dx * dx + dy * dy);
      float w = exp(-dot(dCol, dCol) * invColorSig2 - dist2 * invSpaceSig2);
      sumW += w;
      sumA += w * sA;
    }
  }
  float a = sumA / max(sumW, 1e-5);
  // Crisp S-curve polish while keeping ~1.5px anti-aliased edge
  return smoothstep(0.08, 0.90, a);
}

// 12-tap circular studio bokeh blur for background
vec3 blurredBg(vec2 uv) {
  vec3 acc = texture(uVideo, uv).rgb * 0.14;
  float r1 = 5.5;
  float r2 = 12.0;
  vec2 px = uVideoTexel;
  for (int i = 0; i < 6; i++) {
    float ang = float(i) * 1.04719755;
    vec2 dir = vec2(cos(ang), sin(ang));
    acc += texture(uVideo, clamp(uv + dir * px * r1, 0.002, 0.998)).rgb * 0.085;
    acc += texture(uVideo, clamp(uv + dir * px * r2, 0.002, 0.998)).rgb * 0.058;
  }
  return acc;
}

// Procedural perspective 3D studio floor & horizon grid (Spacesnaiper-inspired dark stage)
vec3 grid3dBg(vec2 uv) {
  vec2 p = uv - vec2(0.5, 0.44);
  float aspect = uRes.x / max(uRes.y, 1.0);
  p.x *= aspect;

  // Sky / studio backdrop gradient
  vec3 topCol = vec3(0.04, 0.035, 0.09);
  vec3 horCol = vec3(0.11, 0.06, 0.22);
  vec3 floorCol = vec3(0.03, 0.028, 0.07);

  float horizon = 0.02;
  if (p.y < horizon) {
    float k = clamp((horizon - p.y) / 0.55, 0.0, 1.0);
    vec3 sky = mix(horCol, topCol, pow(k, 0.7));
    // Subtle horizon glow ring
    float glow = exp(-abs(p.y - horizon) * 18.0) * exp(-p.x * p.x * 1.8);
    sky += vec3(0.48, 0.24, 0.85) * glow * 0.42;
    return sky;
  }

  // Perspective plane projection for floor (p.y > horizon)
  float z = 0.36 / max(p.y - horizon, 0.008);
  float x = p.x * z;
  // Subtle slow drift when live
  float zShift = z + (uExport > 0.5 ? 0.0 : uTime * 0.12);

  vec2 gridUv = vec2(x * 1.35, zShift * 1.35);
  vec2 fw = fwidth(gridUv);
  vec2 cell = abs(fract(gridUv - 0.5) - 0.5) / max(fw, vec2(0.001));
  float line = 1.0 - min(min(cell.x, cell.y), 1.0);

  // Major every-4th grid lines slightly brighter
  vec2 majorUv = gridUv * 0.25;
  vec2 mfw = fwidth(majorUv);
  vec2 mcell = abs(fract(majorUv - 0.5) - 0.5) / max(mfw, vec2(0.001));
  float major = 1.0 - min(min(mcell.x, mcell.y), 1.0);

  float fade = exp(-z * 0.22) * smoothstep(0.0, 0.06, p.y - horizon);
  vec3 lineCol = mix(vec3(0.26, 0.72, 0.98), vec3(0.75, 0.35, 0.98), clamp(abs(p.x) * 1.1, 0.0, 1.0));
  vec3 col = mix(horCol * 0.55, floorCol, smoothstep(0.0, 0.35, p.y - horizon));
  col += lineCol * (line * 0.32 + major * 0.38) * fade;
  // Subtle horizon bloom
  float hGlow = exp(-abs(p.y - horizon) * 20.0) * exp(-p.x * p.x * 1.6);
  col += vec3(0.55, 0.28, 0.92) * hGlow * 0.38;
  return col;
}

// Checkerboard pattern for transparent mode live preview
vec3 checkerBg(vec2 uv) {
  vec2 cell = floor(uv * uRes / 14.0);
  float c = mod(cell.x + cell.y, 2.0);
  return mix(vec3(0.13, 0.13, 0.17), vec3(0.20, 0.20, 0.25), c);
}

void main() {
  vec3 videoRgb = texture(uVideo, vUv).rgb;
  if (uHasMask < 0.5) {
    outColor = vec4(videoRgb, 1.0);
    return;
  }

  float alpha = guidedMask(vUv, videoRgb);

  // Compute replacement background color for current mode
  vec3 bgRgb = videoRgb;
  if (uBgMode == 0) {
    // Dim: deep desaturated backdrop
    float lum = dot(videoRgb, vec3(0.299, 0.587, 0.114));
    vec3 dimTarget = mix(videoRgb, vec3(lum), 0.45) * 0.18;
    bgRgb = mix(videoRgb, dimTarget, uStrength);
  } else if (uBgMode == 1) {
    // Studio White cyclorama with soft radial vignette
    vec2 d = (vUv - 0.5) * vec2(1.0, 1.15);
    float vig = 1.0 - dot(d, d) * 0.16;
    vec3 whiteStudio = vec3(0.975, 0.98, 0.992) * clamp(vig, 0.86, 1.0);
    bgRgb = mix(videoRgb, whiteStudio, uStrength);
  } else if (uBgMode == 2) {
    // Studio Black with subtle central radial spotlight
    vec2 d = (vUv - vec2(0.5, 0.48)) * vec2(1.1, 1.2);
    float spot = exp(-dot(d, d) * 3.2) * 0.095;
    vec3 blackStudio = vec3(0.025, 0.025, 0.038) + vec3(spot * 0.85, spot * 0.78, spot * 1.1);
    bgRgb = mix(videoRgb, blackStudio, uStrength);
  } else if (uBgMode == 3) {
    // Perspective 3D Grid stage
    bgRgb = mix(videoRgb, grid3dBg(vUv), uStrength);
  } else if (uBgMode == 4) {
    // Studio Bokeh Blur + slight dim
    vec3 b = blurredBg(vUv) * mix(1.0, 0.78, uStrength);
    bgRgb = mix(videoRgb, b, uStrength);
  } else if (uBgMode == 5) {
    // Transparent export / checkerboard live preview
    if (uExport > 0.5) {
      float outA = mix(1.0, alpha, uStrength);
      outColor = vec4(videoRgb, outA);
      return;
    }
    bgRgb = mix(videoRgb, checkerBg(vUv), uStrength);
  }

  // Soft edge decontamination on fringe pixels when compositing onto studio backgrounds
  vec3 fgRgb = videoRgb;
  if (alpha > 0.05 && alpha < 0.92 && (uBgMode == 1 || uBgMode == 2 || uBgMode == 3)) {
    fgRgb = mix(videoRgb, clamp(videoRgb * 1.03, 0.0, 1.0), (1.0 - alpha) * 0.35);
  }

  vec3 comp = mix(bgRgb, fgRgb, alpha);

  // Razor-thin, motion-reactive & edge-confidence colored contour (live preview only; never on export)
  if (uEdgeGlow > 0.5 && uExport < 0.5) {
    float liveEdge = liveSobel(vUv);

    // Subtle interior live-edge filaments while moving/searching so the camera feels alive on geometry
    if (alpha > 0.72 && uMotion > 0.05) {
      float innerE = smoothstep(0.16, 0.46, liveEdge) * clamp(uMotion * 1.15, 0.0, 1.0);
      vec3 scanCol = qualityColor(uQuality);
      comp = mix(comp, scanCol, innerE * 0.26);
    }

    // Perimeter radial angle around subject centroid
    vec2 rel = vUv - uCenter;
    float ang = atan(rel.y, rel.x);

    // Multi-harmonic organic vibration when moving; decays smoothly to 0 (dead-straight) when steady!
    float motionEnergy = clamp(uMotion * 1.25, 0.0, 1.0);
    float vib = (sin(ang * 20.0 + uTime * 28.0) * 0.52
               + sin(ang * 37.0 - uTime * 21.0) * 0.30
               + cos(ang * 59.0 + uTime * 34.0) * 0.18) * motionEnergy;

    // Slight normal-axis jitter only when moving (0.0 when steady -> perfectly smooth straight line)
    vec2 jitterUv = vUv + normalize(rel + vec2(1e-4)) * (vib * 0.0038);
    float alphaLine = motionEnergy > 0.02
      ? clamp(alpha + (sampleBlendedMask(jitterUv) - alpha) * 0.65 + vib * 0.14, 0.0, 1.0)
      : alpha;

    // Screen-space pixel distance to the 0.5 contour via fwidth -> true ~1.4px razor-thin line!
    float fw = max(length(vec2(dFdx(alphaLine), dFdy(alphaLine))), 0.004);
    float distPx = abs(alphaLine - 0.5) / fw;

    float coreWidth = mix(1.35, 1.85, motionEnergy);
    float core = 1.0 - smoothstep(coreWidth * 0.45, coreWidth * 1.25, distPx);
    float halo = (1.0 - smoothstep(1.0, mix(3.6, 5.8, motionEnergy), distPx)) * mix(0.24, 0.42, motionEnergy);

    // Traveling scanning spark along perimeter while moving or still refining edges
    float pulse = pow(0.5 + 0.5 * sin(ang * 2.0 - uTime * mix(2.2, 8.0, motionEnergy)), 6.0);
    float spark = pulse * mix(0.18, 0.65, max(motionEnergy, 1.0 - uQuality));

    // Local per-pixel edge confidence combined with global mask quality
    float localLock = clamp(uQuality * 0.70 + smoothstep(0.05, 0.26, liveEdge) * 0.38 - motionEnergy * 0.22, 0.0, 1.0);
    vec3 rimCol = qualityColor(localLock);
    // Keep high contrast on Studio White backdrop
    if (uBgMode == 1) rimCol *= 0.80;

    float rimAlpha = clamp(core * (0.88 + spark * 0.12) + halo * (0.65 + spark * 0.5), 0.0, 1.0);
    vec3 brightCol = mix(rimCol, vec3(1.0), core * spark * 0.55);
    comp = mix(comp, brightCol, rimAlpha);
  }

  outColor = vec4(comp, 1.0);
}`;

export const BG_MODES = { dim: 0, white: 1, black: 2, grid: 3, blur: 4, transparent: 5 };

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error('shader_compile: ' + log);
  }
  return sh;
}

function makeTex(gl, linear = true) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR : gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST);
  return tex;
}

/**
 * Creates a 60 FPS WebGL2 live compositor attached to `canvas`.
 * Falls back cleanly to Canvas2D if WebGL2 is unavailable on the device.
 */
export function createMaskCompositor(canvas) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: false,
    preserveDrawingBuffer: true,
    antialias: false,
    powerPreference: 'high-performance',
  });

  if (!gl) return createFallback2dCompositor(canvas);

  const prog = gl.createProgram();
  const vs = compile(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    throw new Error('shader_link: ' + gl.getProgramInfoLog(prog));
  }
  gl.deleteShader(vs);
  gl.deleteShader(fs);

  const vao = gl.createVertexArray();
  const u = (name) => gl.getUniformLocation(prog, name);
  const loc = {
    uVideo: u('uVideo'),
    uMaskPrev: u('uMaskPrev'),
    uMaskCurr: u('uMaskCurr'),
    uMix: u('uMix'),
    uBgMode: u('uBgMode'),
    uStrength: u('uStrength'),
    uEdgeGlow: u('uEdgeGlow'),
    uExport: u('uExport'),
    uTime: u('uTime'),
    uRes: u('uRes'),
    uMaskTexel: u('uMaskTexel'),
    uVideoTexel: u('uVideoTexel'),
    uHasMask: u('uHasMask'),
    uShift: u('uShift'),
    uMotion: u('uMotion'),
    uQuality: u('uQuality'),
    uCenter: u('uCenter'),
  };

  const texVideo = makeTex(gl, true);
  let texPrev = makeTex(gl, true);
  let texCurr = makeTex(gl, true);

  // Seed 1×1 white textures so samplers are always complete
  const onePx = new Uint8Array([255]);
  for (const t of [texPrev, texCurr]) {
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, onePx);
  }

  let maskW = 1,
    maskH = 1,
    hasMask = false,
    maskArrivedAt = 0;
  let videoW = 1,
    videoH = 1;
  const startedAt = performance.now();

  function updateMask(alphaBytes, w, h) {
    // Swap prev and curr so we smoothly interpolate from previous mask to new mask
    const tmp = texPrev;
    texPrev = texCurr;
    texCurr = tmp;
    gl.bindTexture(gl.TEXTURE_2D, texCurr);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, alphaBytes);
    if (!hasMask) {
      // First mask: populate prev too so it doesn't fade from full-white
      gl.bindTexture(gl.TEXTURE_2D, texPrev);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, alphaBytes);
      hasMask = true;
    }
    maskW = w;
    maskH = h;
    maskArrivedAt = performance.now();
  }

  function clearMask() {
    hasMask = false;
  }

  function render(source, opts = {}) {
    const sw = source.videoWidth || source.naturalWidth || source.width || 0;
    const sh = source.videoHeight || source.naturalHeight || source.height || 0;
    if (!sw || !sh) return;

    const targetW = opts.width || sw;
    const targetH = opts.height || sh;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    videoW = sw;
    videoH = sh;

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(prog);
    gl.bindVertexArray(vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texVideo);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, texPrev);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, texCurr);

    const mixT = opts.exportMode ? 1.0 : Math.min(1, (performance.now() - maskArrivedAt) / 130);
    const bgId = BG_MODES[opts.bgMode] ?? 0;

    gl.uniform1i(loc.uVideo, 0);
    gl.uniform1i(loc.uMaskPrev, 1);
    gl.uniform1i(loc.uMaskCurr, 2);
    gl.uniform1f(loc.uMix, mixT);
    gl.uniform1i(loc.uBgMode, bgId);
    gl.uniform1f(loc.uStrength, opts.strength ?? 0.85);
    gl.uniform1f(loc.uEdgeGlow, opts.edgeGlow ? 1.0 : 0.0);
    gl.uniform1f(loc.uExport, opts.exportMode ? 1.0 : 0.0);
    gl.uniform1f(loc.uTime, (performance.now() - startedAt) / 1000);
    gl.uniform2f(loc.uRes, canvas.width, canvas.height);
    gl.uniform2f(loc.uMaskTexel, 1 / Math.max(1, maskW), 1 / Math.max(1, maskH));
    gl.uniform2f(loc.uVideoTexel, 1 / Math.max(1, videoW), 1 / Math.max(1, videoH));
    gl.uniform1f(loc.uHasMask, hasMask ? 1.0 : 0.0);
    gl.uniform2f(loc.uShift, opts.shiftX || 0, opts.shiftY || 0);
    gl.uniform1f(loc.uMotion, opts.motion ?? 0);
    gl.uniform1f(loc.uQuality, opts.quality ?? 0.5);
    gl.uniform2f(loc.uCenter, opts.centerX ?? 0.5, opts.centerY ?? 0.5);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  function dispose() {
    gl.deleteTexture(texVideo);
    gl.deleteTexture(texPrev);
    gl.deleteTexture(texCurr);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(prog);
  }

  return { kind: 'webgl2', updateMask, clearMask, render, dispose };
}

/** Graceful Canvas2D fallback if WebGL2 context is unavailable. */
function createFallback2dCompositor(canvas) {
  const ctx = canvas.getContext('2d');
  const maskCanvas = document.createElement('canvas');
  const maskCtx = maskCanvas.getContext('2d');
  const fgCanvas = document.createElement('canvas');
  const fgCtx = fgCanvas.getContext('2d');
  let hasMask = false;

  function updateMask(alphaBytes, w, h) {
    maskCanvas.width = w;
    maskCanvas.height = h;
    const img = maskCtx.createImageData(w, h);
    for (let i = 0, p = 0; i < alphaBytes.length; i++, p += 4) {
      img.data[p] = 255;
      img.data[p + 1] = 255;
      img.data[p + 2] = 255;
      img.data[p + 3] = alphaBytes[i];
    }
    maskCtx.putImageData(img, 0, 0);
    hasMask = true;
  }

  function clearMask() {
    hasMask = false;
  }

  function render(source, opts = {}) {
    const sw = source.videoWidth || source.naturalWidth || source.width || 0;
    const sh = source.videoHeight || source.naturalHeight || source.height || 0;
    if (!sw || !sh) return;
    const w = opts.width || sw,
      h = opts.height || sh;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.clearRect(0, 0, w, h);
    if (!hasMask) {
      ctx.drawImage(source, 0, 0, w, h);
      return;
    }
    const mode = opts.bgMode || 'dim';
    const str = opts.strength ?? 0.85;

    if (!(mode === 'transparent' && opts.exportMode)) {
      ctx.drawImage(source, 0, 0, w, h);
      if (mode === 'white') {
        ctx.fillStyle = `rgba(248,250,252,${str})`;
        ctx.fillRect(0, 0, w, h);
      } else if (mode === 'black' || mode === 'dim') {
        ctx.fillStyle = `rgba(8,8,14,${mode === 'black' ? str : str * 0.82})`;
        ctx.fillRect(0, 0, w, h);
      } else if (mode === 'grid') {
        ctx.fillStyle = `rgba(12,10,26,${str})`;
        ctx.fillRect(0, 0, w, h);
      } else if (mode === 'transparent') {
        ctx.fillStyle = `rgba(26,26,34,${str})`;
        ctx.fillRect(0, 0, w, h);
      }
    }

    fgCanvas.width = w;
    fgCanvas.height = h;
    fgCtx.clearRect(0, 0, w, h);
    fgCtx.drawImage(source, 0, 0, w, h);
    fgCtx.globalCompositeOperation = 'destination-in';
    fgCtx.drawImage(maskCanvas, 0, 0, w, h);
    fgCtx.globalCompositeOperation = 'source-over';
    ctx.drawImage(fgCanvas, 0, 0);
  }

  return { kind: 'canvas2d', updateMask, clearMask, render, dispose: () => {} };
}
