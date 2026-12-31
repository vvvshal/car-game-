import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeRoadMaterial, makeCheckerTexture, makeSurfaceMaterial } from './textures.js';

export const ROAD_HALF_WIDTH = 7.5;
export const SAMPLE_COUNT = 720;

const CONTROL_POINTS = [
  [0, -150], [70, -138], [128, -104], [158, -40], [138, 34], [86, 52],
  [104, 116], [40, 152], [-38, 140], [-104, 118], [-146, 58], [-150, -22],
  [-116, -92], [-64, -128],
];

export class Track {
  constructor(scene) {
    this.curve = new THREE.CatmullRomCurve3(
      CONTROL_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z)),
      true, 'catmullrom', 0.6
    );
    this.length = this.curve.getLength();
    this.samples = []; // { pos, tangent, normal }
    for (let i = 0; i < SAMPLE_COUNT; i++) {
      const t = i / SAMPLE_COUNT;
      const pos = this.curve.getPointAt(t);
      const tangent = this.curve.getTangentAt(t).setY(0).normalize();
      const normal = new THREE.Vector3(-tangent.z, 0, tangent.x);
      this.samples.push({ pos, tangent, normal, t });
    }
    this.boostPads = []; // { t, lateral, mesh }
    this.barrierColliders = []; // tire-stack positions shared with vehicle collisions
    this.buildRoad(scene);
    this.buildKerbs(scene);
    this.buildBarriers(scene);
    this.buildStartLine(scene);
    this.buildBoostPads(scene);
    this.buildGantry(scene);
  }

  sampleAt(i) { return this.samples[((i % SAMPLE_COUNT) + SAMPLE_COUNT) % SAMPLE_COUNT]; }

  /** Nearest sample index to a world position, searching a window around hint. */
  nearestIndex(pos, hint = 0, window = 60) {
    let best = hint, bestD = Infinity;
    for (let k = -window; k <= window; k++) {
      const s = this.sampleAt(hint + k);
      const d = s.pos.distanceToSquared(pos);
      if (d < bestD) { bestD = d; best = ((hint + k) % SAMPLE_COUNT + SAMPLE_COUNT) % SAMPLE_COUNT; }
    }
    return best;
  }

  /** Lateral signed distance from centreline + nearest sample index. */
  lateralInfo(pos, hint = 0) {
    const idx = this.nearestIndex(pos, hint);
    const s = this.samples[idx];
    const to = new THREE.Vector3().subVectors(pos, s.pos);
    const lateral = to.dot(s.normal);
    const along = to.dot(s.tangent);
    return { idx, lateral, along, sample: s, dist: Math.abs(lateral) };
  }

  buildRoad(scene) {
    const positions = [], normals = [], uvs = [], indices = [];
    const vRepeat = this.length / 14; // one texture tile every 14 m
    for (let i = 0; i <= SAMPLE_COUNT; i++) {
      const s = this.sampleAt(i);
      const l = new THREE.Vector3().copy(s.pos).addScaledVector(s.normal, -ROAD_HALF_WIDTH);
      const r = new THREE.Vector3().copy(s.pos).addScaledVector(s.normal, ROAD_HALF_WIDTH);
      positions.push(l.x, 0.02, l.z, r.x, 0.02, r.z);
      normals.push(0, 1, 0, 0, 1, 0);
      const v = (i / SAMPLE_COUNT) * vRepeat;
      uvs.push(0, v, 1, v);
      if (i < SAMPLE_COUNT) {
        const a = i * 2, b = i * 2 + 1, c = i * 2 + 2, d = i * 2 + 3;
        indices.push(a, b, c, b, d, c);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    const road = new THREE.Mesh(geo, makeRoadMaterial());
    road.receiveShadow = true;
    scene.add(road);
  }

  buildKerbs(scene) {
    // Red/white striped ribbons just outside each edge.
    const c = document.createElement('canvas'); c.width = 64; c.height = 16;
    const ctx = c.getContext('2d');
    for (let i = 0; i < 4; i++) { ctx.fillStyle = i % 2 ? '#d32f2f' : '#f5f5f5'; ctx.fillRect(i * 16, 0, 16, 16); }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, envMapIntensity: 0.3, side: THREE.DoubleSide });
    for (const side of [-1, 1]) {
      const positions = [], uvs = [], indices = [];
      const inner = ROAD_HALF_WIDTH + 0.05, outer = ROAD_HALF_WIDTH + 1.1;
      for (let i = 0; i <= SAMPLE_COUNT; i++) {
        const s = this.sampleAt(i);
        const a = new THREE.Vector3().copy(s.pos).addScaledVector(s.normal, side * inner);
        const b = new THREE.Vector3().copy(s.pos).addScaledVector(s.normal, side * outer);
        positions.push(a.x, 0.03, a.z, b.x, 0.03, b.z);
        const v = (i / SAMPLE_COUNT) * (this.length / 4);
        uvs.push(0, v, 1, v);
        if (i < SAMPLE_COUNT) {
          const p = i * 2, q = i * 2 + 1, r = i * 2 + 2, t = i * 2 + 3;
          indices.push(p, q, r, q, t, r);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(indices);
      geo.computeVertexNormals();
      const kerb = new THREE.Mesh(geo, mat);
      kerb.receiveShadow = true;
      scene.add(kerb);
    }
  }

  buildBarriers(scene) {
    // Tire stacks (3 merged cylinders) instanced along both edges.
    const tire = new THREE.TorusGeometry(0.42, 0.16, 8, 16);
    tire.rotateX(Math.PI / 2);
    const t1 = tire.clone(); t1.translate(0, 0.17, 0);
    const t2 = tire.clone(); t2.translate(0.03, 0.51, 0.02);
    const t3 = tire.clone(); t3.translate(-0.02, 0.85, -0.02);
    const stackGeo = mergeGeometries([t1, t2, t3]);
    const stackMat = makeSurfaceMaterial({ base: [38, 38, 42], amp: 14, cells: 8, roughBase: 235, roughAmp: 15, seed: 7, normalStrength: 1.2 });
    const step = 6; // every 6th sample
    const perSide = Math.floor(SAMPLE_COUNT / step);
    const count = perSide * 2;
    const inst = new THREE.InstancedMesh(stackGeo, stackMat, count);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    let n = 0;
    for (let i = 0; i < SAMPLE_COUNT; i += step) {
      const s = this.samples[i];
      for (const side of [-1, 1]) {
        const p = new THREE.Vector3().copy(s.pos).addScaledVector(s.normal, side * (ROAD_HALF_WIDTH + 2.0));
        this.barrierColliders.push({ x: p.x, z: p.z, r: 0.72 });
        dummy.position.copy(p);
        dummy.rotation.set(0, Math.random() * Math.PI, 0);
        dummy.scale.setScalar(0.9 + Math.random() * 0.25);
        dummy.updateMatrix();
        inst.setMatrixAt(n, dummy.matrix);
        // occasional red/white painted stack
        if (Math.random() < 0.18) color.setHex(Math.random() < 0.5 ? 0xc62828 : 0xe8e8e8);
        else color.setHex(0x2b2b30);
        inst.setColorAt(n, color);
        n++;
      }
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.castShadow = true; inst.receiveShadow = true;
    scene.add(inst);
  }

  buildStartLine(scene) {
    const s = this.sampleAt(0);
    const geo = new THREE.PlaneGeometry(ROAD_HALF_WIDTH * 2, 3.2);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ map: makeCheckerTexture(), roughness: 0.6, envMapIntensity: 0.3 });
    const line = new THREE.Mesh(geo, mat);
    line.position.copy(s.pos).setY(0.045);
    line.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
    line.receiveShadow = true;
    scene.add(line);
  }

  buildBoostPads(scene) {
    const padGeo = new THREE.PlaneGeometry(3.4, 5);
    padGeo.rotateX(-Math.PI / 2);
    const defs = [
      { t: 0.16, lateral: -3.2 }, { t: 0.33, lateral: 3.0 }, { t: 0.52, lateral: -2.6 },
      { t: 0.68, lateral: 2.8 }, { t: 0.85, lateral: 0.0 },
    ];
    for (const def of defs) {
      const idx = Math.floor(def.t * SAMPLE_COUNT);
      const s = this.sampleAt(idx);
      const mat = new THREE.MeshStandardMaterial({
        color: 0x00333a, emissive: 0x00e5ff, emissiveIntensity: 1.6,
        roughness: 0.3, metalness: 0.2, transparent: true, opacity: 0.9,
      });
      const pad = new THREE.Mesh(padGeo, mat);
      pad.position.copy(s.pos).addScaledVector(s.normal, def.lateral).setY(0.05);
      pad.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
      scene.add(pad);
      this.boostPads.push({ t: def.t, lateral: def.lateral, mesh: pad, idx });
    }
  }

  buildGantry(scene) {
    const s = this.sampleAt(0);
    const group = new THREE.Group();
    const poleMat = makeSurfaceMaterial({ base: [210, 215, 220], amp: 12, cells: 6, roughBase: 90, roughAmp: 30, metalness: 0.85, seed: 11 });
    const poleGeo = new THREE.CylinderGeometry(0.28, 0.28, 7.5, 10);
    for (const side of [-1, 1]) {
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(side * (ROAD_HALF_WIDTH + 1.4), 3.75, 0);
      pole.castShadow = true;
      group.add(pole);
    }
    // banner with canvas text
    const c = document.createElement('canvas'); c.width = 1024; c.height = 128;
    const ctx = c.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 1024, 0);
    grad.addColorStop(0, '#ff9800'); grad.addColorStop(0.5, '#ffd54f'); grad.addColorStop(1, '#ff5722');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, 1024, 128);
    ctx.fillStyle = '#1a0e00'; ctx.font = '900 italic 72px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('BEACH BUGGY TURBO', 512, 68);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const banner = new THREE.Mesh(
      new THREE.BoxGeometry(ROAD_HALF_WIDTH * 2 + 3.4, 1.7, 0.35),
      new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.55, roughness: 0.5 })
    );
    banner.position.y = 6.4;
    banner.castShadow = true;
    group.add(banner);
    group.position.copy(s.pos);
    group.rotation.y = Math.atan2(s.tangent.x, s.tangent.z);
    scene.add(group);
  }

  /** Animate boost pad glow pulse. */
  update(time) {
    for (const pad of this.boostPads) {
      pad.mesh.material.emissiveIntensity = 1.3 + Math.sin(time * 5 + pad.idx) * 0.7;
    }
  }
}
