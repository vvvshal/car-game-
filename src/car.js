import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeSurfaceMaterial } from './textures.js';

const PAINT_COLORS = [0xff5722, 0x2196f3, 0xffeb3b, 0x9c27b0, 0x00e676, 0xff4081, 0x00bcd4, 0xf5f5f5];
const roundedBox = (w, h, d, radius = 0.06) => new RoundedBoxGeometry(w, h, d, 2, radius);

/**
 * Merge direct mesh children by material. This preserves the articulated
 * groups (body and wheel spin groups) while reducing hundreds of draw calls
 * to a handful. If a geometry set cannot be merged, the originals stay put.
 */
function mergeMeshesByMaterial(parent) {
  const groups = new Map();
  for (const child of [...parent.children]) {
    if (!child.isMesh || Array.isArray(child.material)) continue;
    child.updateMatrix();
    // Normalize indexing so RoundedBoxGeometry (non-indexed) and primitive
    // geometries (indexed) can be merged into the same material batch.
    const geometry = child.geometry.index ? child.geometry.toNonIndexed() : child.geometry.clone();
    geometry.applyMatrix4(child.matrix);
    if (!groups.has(child.material)) groups.set(child.material, { children: [], geometries: [] });
    groups.get(child.material).children.push(child);
    groups.get(child.material).geometries.push(geometry);
  }
  const mergedByMaterial = new Map();
  for (const [material, entry] of groups) {
    const merged = mergeGeometries(entry.geometries, false);
    if (!merged) continue;
    for (const child of entry.children) parent.remove(child);
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = true;
    parent.add(mesh);
    mergedByMaterial.set(material, mesh);
  }
  return mergedByMaterial;
}

/** Build a detailed beach buggy. Returns { group, wheels, steerPivots, headlights, taillights, spoiler, exhausts } */
export function buildBuggy(paintColor, { isPlayer = false } = {}) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  /* ---------- materials ---------- */
  const paint = new THREE.MeshPhysicalMaterial({
    color: paintColor, metalness: 0.25, roughness: 0.28, clearcoat: 1.0, clearcoatRoughness: 0.12,
    envMapIntensity: 1.1,
  });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x2a2d33, metalness: 0.85, roughness: 0.35, envMapIntensity: 0.9 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xf2f4f6, metalness: 1.0, roughness: 0.12, envMapIntensity: 1.4 });
  const blackPlastic = new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.1, roughness: 0.75, envMapIntensity: 0.4 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x8e2424, roughness: 0.85, envMapIntensity: 0.3 });
  const helmetMat = new THREE.MeshPhysicalMaterial({ color: 0xf5f5f5, roughness: 0.25, clearcoat: 1 });
  const tireMat = makeSurfaceMaterial({ base: [26, 26, 30], amp: 10, cells: 6, roughBase: 240, roughAmp: 12, seed: 31, normalStrength: 0.6, envMapIntensity: 0.2 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd8dde2, metalness: 0.95, roughness: 0.22, envMapIntensity: 1.2 });
  const headlightMat = new THREE.MeshStandardMaterial({ color: 0xfff8e1, emissive: 0xfff3c4, emissiveIntensity: 3.2, roughness: 0.15, metalness: 0.4 });
  const taillightMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1744, emissiveIntensity: 2.4, roughness: 0.3 });
  const neonMat = new THREE.MeshStandardMaterial({ color: 0x001318, emissive: isPlayer ? 0x00e5ff : 0xff9100, emissiveIntensity: 2.6, roughness: 0.4 });

  const add = (geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent = body) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  /* ---------- chassis / body shell (high-poly, beveled boxes) ---------- */
  const floor = add(roundedBox(1.7, 0.18, 3.4, 0.04), darkMetal, 0, 0.42, 0);
  // main tub
  const tub = add(roundedBox(1.62, 0.42, 2.6, 0.1), paint, 0, 0.72, -0.15);
  // nose cone (tapered)
  const noseGeo = new THREE.BoxGeometry(1.5, 0.34, 0.9, 4, 2, 4);
  { const p = noseGeo.attributes.position;
    for (let i = 0; i < p.count; i++) { const z = p.getZ(i); if (z > 0.2) { p.setX(i, p.getX(i) * 0.72); p.setY(i, p.getY(i) * 0.7); } }
    noseGeo.computeVertexNormals(); }
  add(noseGeo, paint, 0, 0.66, 1.35);
  // rear deck
  add(roundedBox(1.58, 0.3, 0.7, 0.08), paint, 0, 0.78, -1.35);
  // side pods
  add(roundedBox(0.34, 0.3, 1.5, 0.08), paint, -0.92, 0.62, -0.2);
  add(roundedBox(0.34, 0.3, 1.5, 0.08), paint, 0.92, 0.62, -0.2);
  // front splitter + rear diffuser
  add(new THREE.BoxGeometry(1.7, 0.07, 0.5), blackPlastic, 0, 0.3, 1.72);
  add(new THREE.BoxGeometry(1.66, 0.07, 0.45), blackPlastic, 0, 0.32, -1.72);
  // hood scoop
  add(roundedBox(0.5, 0.16, 0.7, 0.05), darkMetal, 0, 0.98, 0.75);
  // engine block behind seats
  add(roundedBox(0.9, 0.34, 0.5, 0.06), darkMetal, 0, 0.95, -1.15);

  /* ---------- roll cage (tubes) ---------- */
  const cagePts = [
    [[-0.62, 0.9, 0.55], [-0.62, 1.62, 0.35]], [[0.62, 0.9, 0.55], [0.62, 1.62, 0.35]],
    [[-0.62, 0.9, -0.75], [-0.62, 1.62, -0.55]], [[0.62, 0.9, -0.75], [0.62, 1.62, -0.55]],
    [[-0.62, 1.62, 0.35], [-0.62, 1.62, -0.55]], [[0.62, 1.62, 0.35], [0.62, 1.62, -0.55]],
    [[-0.62, 1.62, 0.35], [0.62, 1.62, 0.35]], [[-0.62, 1.62, -0.55], [0.62, 1.62, -0.55]],
    [[-0.62, 1.62, 0.35], [-0.62, 1.62, -0.55]], [[0.62, 1.62, 0.35], [0.62, 1.62, -0.55]],
  ];
  const cageGeos = cagePts.map(([a, b]) => {
    const curve = new THREE.LineCurve3(new THREE.Vector3(...a), new THREE.Vector3(...b));
    return new THREE.TubeGeometry(curve, 4, 0.045, 8, false);
  });
  add(mergeGeometries(cageGeos), chrome);

  /* ---------- seats + driver + steering wheel ---------- */
  for (const sx of [-0.36, 0.36]) {
    add(roundedBox(0.5, 0.12, 0.5, 0.05), seatMat, sx, 0.82, -0.35);
    add(roundedBox(0.5, 0.55, 0.12, 0.05), seatMat, sx, 1.05, -0.62);
    // driver helmet
    const helmet = add(new THREE.SphereGeometry(0.16, 16, 12), helmetMat, sx, 1.32, -0.45);
    add(new THREE.BoxGeometry(0.24, 0.07, 0.1), blackPlastic, sx, 1.32, -0.31);
  }
  const wheel = add(new THREE.TorusGeometry(0.17, 0.035, 8, 20), blackPlastic, -0.36, 1.05, 0.28, 0.5, 0, 0);
  wheel.name = 'steeringWheel';

  /* ---------- spoiler ---------- */
  add(new THREE.BoxGeometry(0.08, 0.5, 0.08), darkMetal, -0.55, 1.15, -1.55);
  add(new THREE.BoxGeometry(0.08, 0.5, 0.08), darkMetal, 0.55, 1.15, -1.55);
  const wing = add(roundedBox(1.7, 0.07, 0.42, 0.025), paint, 0, 1.42, -1.55, -0.18, 0, 0);
  add(new THREE.BoxGeometry(1.7, 0.12, 0.04), blackPlastic, 0, 1.38, -1.75, -0.18, 0, 0);

  /* ---------- lights (emissive) ---------- */
  const headlights = [];
  for (const sx of [-0.55, 0.55]) {
    const hl = add(new THREE.CylinderGeometry(0.13, 0.13, 0.08, 14), headlightMat, sx, 0.74, 1.78, Math.PI / 2, 0, 0);
    headlights.push(hl);
    add(new THREE.TorusGeometry(0.13, 0.025, 8, 16), chrome, sx, 0.74, 1.81, 0, 0, 0);
  }
  const taillights = [];
  for (const sx of [-0.5, 0.5]) {
    taillights.push(add(new THREE.BoxGeometry(0.34, 0.1, 0.06), taillightMat, sx, 0.86, -1.72));
  }
  // light bar on roll cage
  add(new THREE.BoxGeometry(0.9, 0.09, 0.09), headlightMat, 0, 1.66, 0.35);

  /* ---------- neon underglow ---------- */
  const glow = add(new THREE.BoxGeometry(1.5, 0.05, 2.9), neonMat, 0, 0.24, 0);
  glow.castShadow = false;

  /* ---------- exhausts ---------- */
  const exhausts = [];
  for (const sx of [-0.28, 0.28]) {
    exhausts.push(add(new THREE.CylinderGeometry(0.07, 0.08, 0.4, 10), chrome, sx, 0.55, -1.6, Math.PI / 2, 0, 0));
  }

  /* ---------- wheels: tire + rim + spokes, with tread blocks ---------- */
  const wheels = [], steerPivots = [];
  const tireGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 24);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.24, 0.24, 0.36, 12);
  rimGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.38, 0.07, 0.05);
  const treadGeo = new THREE.BoxGeometry(0.36, 0.06, 0.14);
  const wheelDefs = [
    { x: -0.88, z: 1.25, front: true }, { x: 0.88, z: 1.25, front: true },
    { x: -0.92, z: -1.25, front: false }, { x: 0.92, z: -1.25, front: false },
  ];
  for (const def of wheelDefs) {
    const pivot = new THREE.Group();
    pivot.position.set(def.x, 0.42, def.z);
    const spin = new THREE.Group();
    pivot.add(spin);
    const tire = new THREE.Mesh(tireGeo, tireMat); tire.castShadow = true; spin.add(tire);
    const rim = new THREE.Mesh(rimGeo, rimMat); rim.castShadow = true; spin.add(rim);
    for (let i = 0; i < 5; i++) {
      const spoke = new THREE.Mesh(spokeGeo, rimMat);
      spoke.rotation.x = (i / 5) * Math.PI * 2;
      spin.add(spoke);
    }
    for (let i = 0; i < 12; i++) {
      const tread = new THREE.Mesh(treadGeo, tireMat);
      const a = (i / 12) * Math.PI * 2;
      tread.position.set(0, Math.cos(a) * 0.43, Math.sin(a) * 0.43);
      tread.rotation.x = -a;
      spin.add(tread);
    }
    // suspension arm
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.07, 0.1), darkMetal);
    arm.position.set(-def.x * 0.35, 0.12, 0);
    arm.castShadow = true;
    pivot.add(arm);
    group.add(pivot);
    wheels.push(spin);
    if (def.front) steerPivots.push(pivot);
  }

  // Collapse static body parts and each wheel's tread/spoke assembly. The
  // returned groups remain articulated, so physics and visuals still work.
  const mergedBody = mergeMeshesByMaterial(body);
  if (mergedBody.has(headlightMat)) {
    headlights.length = 0;
    headlights.push(mergedBody.get(headlightMat));
  }
  if (mergedBody.has(taillightMat)) {
    taillights.length = 0;
    taillights.push(mergedBody.get(taillightMat));
  }
  for (const spin of wheels) mergeMeshesByMaterial(spin);

  return {
    group, body, wheels, steerPivots, headlights, taillights, exhausts,
    steeringWheel: mergedBody.get(blackPlastic) || wheel,
    paintColor,
  };
}

export function pickPaint(i) { return PAINT_COLORS[i % PAINT_COLORS.length]; }
