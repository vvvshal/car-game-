import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/*  Procedural PBR texture factory.                                   */
/*  Every material in the game gets a matching albedo / normal /      */
/*  roughness set generated on canvases — no external assets needed.  */
/* ------------------------------------------------------------------ */

// Deterministic PRNG so the world looks the same every load.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

// Fractal value-noise layer painted onto a canvas context.
function paintNoise(ctx, size, rand, base, amp, cells, alpha = 1) {
  const grid = [];
  for (let y = 0; y <= cells; y++) {
    grid.push([]);
    for (let x = 0; x <= cells; x++) grid[y].push(rand());
  }
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const smooth = (t) => t * t * (3 - 2 * t);
  for (let y = 0; y < size; y++) {
    const gy = (y / size) * cells;
    const y0 = Math.floor(gy), fy = smooth(gy - y0);
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * cells;
      const x0 = Math.floor(gx), fx = smooth(gx - x0);
      const g = (xx, yy) => grid[((yy % cells) + cells) % cells][((xx % cells) + cells) % cells];
      const n = g(x0, y0) * (1 - fx) * (1 - fy) + g(x0 + 1, y0) * fx * (1 - fy) +
                g(x0, y0 + 1) * (1 - fx) * fy + g(x0 + 1, y0 + 1) * fx * fy;
      const i = (y * size + x) * 4;
      const v = base + (n - 0.5) * 2 * amp;
      d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255 * alpha;
    }
  }
  ctx.putImageData(img, 0, 0);
}

// Convert a height canvas into a tangent-space normal map (Sobel).
function heightToNormal(heightCanvas, strength = 2.0) {
  const size = heightCanvas.width;
  const src = heightCanvas.getContext('2d').getImageData(0, 0, size, size).data;
  const out = makeCanvas(size);
  const ctx = out.getContext('2d');
  const img = ctx.createImageData(size, size);
  const h = (x, y) => src[((((y % size) + size) % size) * size + (((x % size) + size) % size)) * 4] / 255;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h(x - 1, y - 1) + 2 * h(x - 1, y) + h(x - 1, y + 1) -
                  h(x + 1, y - 1) - 2 * h(x + 1, y) - h(x + 1, y + 1)) * strength;
      const dy = (h(x - 1, y - 1) + 2 * h(x, y - 1) + h(x + 1, y - 1) -
                  h(x - 1, y + 1) - 2 * h(x, y + 1) - h(x + 1, y + 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = (-dx * inv * 0.5 + 0.5) * 255;
      img.data[i + 1] = (dy * inv * 0.5 + 0.5) * 255;
      img.data[i + 2] = (inv * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

function toTexture(canvas, { srgb = false, repeat = true } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Build a full PBR material set for a surface.
 * opts: { size, base:[r,g,b], amp, cells, speckles, speckleColor, roughBase, roughAmp, normalStrength, tint }
 */
export function makeSurfaceMaterial(opts = {}) {
  const {
    size = 256, base = [200, 200, 200], amp = 30, cells = 24,
    speckles = 0, speckleColor = [120, 120, 120], speckleSize = 2,
    roughBase = 200, roughAmp = 40, normalStrength = 2.0, seed = 1,
    metalness = 0, envMapIntensity = 0.6,
  } = opts;
  const rand = mulberry32(seed * 7919 + 13);

  // --- albedo ---
  const albedoC = makeCanvas(size);
  const actx = albedoC.getContext('2d');
  paintNoise(actx, size, rand, 128, 90, cells);
  const aimg = actx.getImageData(0, 0, size, size);
  for (let i = 0; i < aimg.data.length; i += 4) {
    const n = aimg.data[i] / 255; // 0..1
    aimg.data[i] = base[0] * (0.72 + n * 0.55);
    aimg.data[i + 1] = base[1] * (0.72 + n * 0.55);
    aimg.data[i + 2] = base[2] * (0.72 + n * 0.55);
  }
  actx.putImageData(aimg, 0, 0);
  if (speckles > 0) {
    actx.fillStyle = `rgb(${speckleColor[0]},${speckleColor[1]},${speckleColor[2]})`;
    for (let i = 0; i < speckles; i++) {
      actx.globalAlpha = 0.25 + rand() * 0.5;
      actx.fillRect(rand() * size, rand() * size, speckleSize * (0.5 + rand()), speckleSize * (0.5 + rand()));
    }
    actx.globalAlpha = 1;
  }

  // --- height (for normal map) ---
  const heightC = makeCanvas(size);
  const hctx = heightC.getContext('2d');
  paintNoise(hctx, size, rand, 128, 110, cells);
  // add fine grain
  const himg = hctx.getImageData(0, 0, size, size);
  for (let i = 0; i < himg.data.length; i += 4) {
    const g = (rand() - 0.5) * 36;
    himg.data[i] += g; himg.data[i + 1] += g; himg.data[i + 2] += g;
  }
  hctx.putImageData(himg, 0, 0);

  // --- roughness ---
  const roughC = makeCanvas(size);
  const rctx = roughC.getContext('2d');
  paintNoise(rctx, size, rand, roughBase, roughAmp, Math.max(4, cells >> 1));

  const material = new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, { srgb: true }),
    normalMap: toTexture(heightToNormal(heightC, normalStrength)),
    roughnessMap: toTexture(roughC),
    roughness: 1.0,
    metalness,
    envMapIntensity,
  });
  return material;
}

/* Road texture: spans the full road width (U) and repeats along length (V).
   White edge lines + dashed centre line are baked in. */
export function makeRoadMaterial() {
  const W = 256, H = 256;
  const rand = mulberry32(4242);
  const albedoC = document.createElement('canvas'); albedoC.width = W; albedoC.height = H;
  const ctx = albedoC.getContext('2d');
  ctx.fillStyle = '#3a3d42'; ctx.fillRect(0, 0, W, H);
  // asphalt grain
  for (let i = 0; i < 9000; i++) {
    const g = 40 + rand() * 60;
    ctx.fillStyle = `rgb(${g},${g},${g + 6})`;
    ctx.fillRect(rand() * W, rand() * H, 1.6, 1.6);
  }
  // subtle patch stains
  for (let i = 0; i < 14; i++) {
    const g = ctx.createRadialGradient(rand() * W, rand() * H, 2, rand() * W, rand() * H, 30 + rand() * 40);
    g.addColorStop(0, 'rgba(20,20,24,0.25)'); g.addColorStop(1, 'rgba(20,20,24,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  // edge lines (solid)
  ctx.fillStyle = '#e8e8e8';
  ctx.fillRect(6, 0, 7, H); ctx.fillRect(W - 13, 0, 7, H);
  // centre dashed line
  ctx.fillStyle = '#ffd54f';
  ctx.fillRect(W / 2 - 4, 0, 8, H * 0.45);

  const heightC = document.createElement('canvas'); heightC.width = W; heightC.height = H;
  const hctx = heightC.getContext('2d');
  paintNoise(hctx, H, rand, 128, 70, 32);
  const himg = hctx.getImageData(0, 0, W, H);
  for (let i = 0; i < himg.data.length; i += 4) {
    const g = (rand() - 0.5) * 18;
    himg.data[i] += g; himg.data[i + 1] += g; himg.data[i + 2] += g;
  }
  hctx.putImageData(himg, 0, 0);

  const roughC = document.createElement('canvas'); roughC.width = W; roughC.height = H;
  paintNoise(roughC.getContext('2d'), H, rand, 215, 30, 16);

  const mat = new THREE.MeshStandardMaterial({
    map: toTexture(albedoC, { srgb: true }),
    normalMap: toTexture(heightToNormal(heightC, 0.65)),
    roughnessMap: toTexture(roughC),
    roughness: 1.0,
    metalness: 0.0,
    envMapIntensity: 0.35,
  });
  return mat;
}

/* Start/finish checker strip texture. */
export function makeCheckerTexture() {
  const S = 128;
  const c = document.createElement('canvas'); c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  const n = 8, cell = S / n;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    ctx.fillStyle = (x + y) % 2 ? '#111' : '#f5f5f5';
    ctx.fillRect(x * cell, y * cell, cell, cell);
  }
  const tex = toTexture(c, { srgb: true, repeat: false });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/* Soft radial sprite used by all particle systems. */
export function makeSpriteTexture() {
  const S = 64;
  const c = document.createElement('canvas'); c.width = S; c.height = S;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.6)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, S, S);
  return toTexture(c, { repeat: false });
}
