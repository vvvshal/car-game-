import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeSurfaceMaterial, makeSpriteTexture } from './textures.js';
import { ROAD_HALF_WIDTH } from './track.js';

export const ISLAND_RADIUS = 235;

const OCEAN_SHADER = {
  uniforms: {
    color: { value: null },
    tDiffuse: { value: null },
    textureMatrix: { value: new THREE.Matrix4() },
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uDeep: { value: new THREE.Color(0x0a4d8f) },
    uShallow: { value: new THREE.Color(0x35b6d9) },
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec3 vWorldPos;
    void main(){
      vUv = textureMatrix * vec4(position, 1.0);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec3 color;
    uniform float uTime;
    uniform vec3 uSunDir;
    uniform vec3 uDeep;
    uniform vec3 uShallow;
    varying vec4 vUv;
    varying vec3 vWorldPos;
    void main(){
      // gentle animated ripple distortion of the reflection
      vec2 ripple = vec2(
        sin(vWorldPos.x * 0.35 + uTime * 1.2) * 0.006 + sin(vWorldPos.z * 0.22 - uTime * 0.9) * 0.005,
        cos(vWorldPos.z * 0.31 + uTime * 1.1) * 0.006 + cos(vWorldPos.x * 0.18 - uTime * 0.7) * 0.005
      );
      vec3 refl = texture2DProj(tDiffuse, vUv + vec4(ripple, 0.0, 0.0)).rgb;
      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      float fresnel = pow(1.0 - max(viewDir.y, 0.0), 2.2);
      vec3 waterCol = mix(uDeep, uShallow, fresnel * 0.6 + 0.12);
      vec3 col = mix(waterCol, refl, 0.35 + fresnel * 0.55);
      // sun glitter path
      vec3 hv = normalize(viewDir + normalize(uSunDir));
      float spec = pow(max(dot(normalize(vec3(0.0,1.0,0.0)), hv), 0.0), 240.0);
      col += vec3(1.0, 0.95, 0.8) * spec * 2.4;
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class World {
  constructor(scene, track, sunDirection) {
    this.scene = scene;
    this.sunDirection = sunDirection;
    this.colliders = []; // { x, z, r } static obstacles
    this.buildIsland(scene, track);
    this.buildOcean(scene, sunDirection);
    this.buildVegetation(scene, track);
    this.buildProps(scene, track);
    this.buildClouds(scene);
    this.buildFogPlanes(scene);
    this.buildLightShafts(scene, sunDirection);
  }

  buildIsland(scene, track) {
    // Large sand disc with a soft raised rim; vertex noise for dunes.
    // Radial subdivisions are essential: a plain CircleGeometry only has a
    // centre and an outer ring, which would turn the beach into a deep cone.
    const geo = new THREE.RingGeometry(0, ISLAND_RADIUS + 60, 96, 32);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    const rand = (i) => { const x = Math.sin(i * 127.1) * 43758.5453; return x - Math.floor(x); };
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const d = Math.hypot(x, z);
      let y = 0;
      if (d > ISLAND_RADIUS - 30) {
        // beach slope down into the sea
        const k = (d - (ISLAND_RADIUS - 30)) / 90;
        y = -Math.pow(Math.max(k, 0), 1.6) * 6;
      } else {
        // gentle dunes away from the track
        const near = this.minTrackDist(x, z, track);
        const dune = Math.max(0, Math.min(1, (near - 26) / 60));
        y = (Math.sin(x * 0.05) * Math.cos(z * 0.045) * 1.6 + rand(i) * 1.2) * dune;
        // flatten under the road
        if (near < 14) y *= near / 14;
      }
      pos.setY(i, y);
    }
    geo.computeVertexNormals();
    const sand = makeSurfaceMaterial({ base: [232, 205, 150], amp: 26, cells: 40, speckles: 2600, speckleColor: [190, 160, 105], speckleSize: 1.6, roughBase: 225, roughAmp: 25, seed: 3, normalStrength: 1.1, envMapIntensity: 0.25 });
    sand.map.repeat.set(48, 48);
    sand.normalMap.repeat.set(48, 48);
    sand.roughnessMap.repeat.set(48, 48);
    const island = new THREE.Mesh(geo, sand);
    island.receiveShadow = true;
    scene.add(island);
  }

  minTrackDist(x, z, track) {
    let best = Infinity;
    const p = new THREE.Vector3(x, 0, z);
    for (let i = 0; i < track.samples.length; i += 6) {
      const d = track.samples[i].pos.distanceTo(p);
      if (d < best) best = d;
    }
    return best;
  }

  buildOcean(scene, sunDirection) {
    // Keep the geometry in XY and rotate the *mesh*: Reflector derives its
    // clipping plane from the mesh transform, not from baked vertex rotations.
    const geo = new THREE.CircleGeometry(1400, 64);
    const shader = { ...OCEAN_SHADER, uniforms: THREE.UniformsUtils.clone(OCEAN_SHADER.uniforms) };
    shader.uniforms.uSunDir.value = sunDirection.clone().normalize();
    const ocean = new Reflector(geo, {
      clipBias: 0.003,
      textureWidth: 512,
      textureHeight: 512,
      color: 0x889999,
      multisample: 0,
      shader,
    });
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.y = -0.35;
    // Planar reflection is deliberately refreshed at a lower rate than the
    // main view. The previous texture remains valid between updates.
    ocean.reflectionInterval = 2;
    const renderReflection = ocean.onBeforeRender;
    let reflectionFrame = 0;
    ocean.onBeforeRender = function (...args) {
      if (reflectionFrame++ % this.reflectionInterval !== 0) return;
      renderReflection.apply(this, args);
    };
    scene.add(ocean);
    this.ocean = ocean;
    // Reflector clones the supplied uniforms into its ShaderMaterial.
    this.oceanUniforms = ocean.material.uniforms;
  }

  buildVegetation(scene, track) {
    const rand = (seed) => { const x = Math.sin(seed * 999.7) * 24634.63; return x - Math.floor(x); };
    const spots = [];
    let guard = 0;
    while (spots.length < 240 && guard++ < 6000) {
      const a = rand(guard) * Math.PI * 2;
      const r = 20 + rand(guard + 5000) * (ISLAND_RADIUS - 40);
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this.minTrackDist(x, z, track) < ROAD_HALF_WIDTH + 9) continue;
      spots.push({ x, z, s: 0.75 + rand(guard + 9000) * 0.7, rot: rand(guard + 13000) * Math.PI * 2 });
    }

    /* --- palm trees: merged trunk + fronds, instanced --- */
    const trunkPts = [];
    for (let i = 0; i <= 6; i++) trunkPts.push(new THREE.Vector3(Math.sin(i * 0.35) * 0.35, i * 1.05, 0));
    const trunkGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(trunkPts), 8, 0.22, 7, false);
    const frondGeos = [];
    for (let i = 0; i < 9; i++) {
      const frond = new THREE.PlaneGeometry(0.55, 3.4, 1, 6);
      const fp = frond.attributes.position;
      for (let j = 0; j < fp.count; j++) {
        const y = fp.getY(j);
        const bend = Math.pow((y + 1.7) / 3.4, 2) * 1.5;
        fp.setZ(j, fp.getZ(j) - bend);
      }
      frond.computeVertexNormals();
      frond.translate(0, 1.7, 0);
      frond.rotateX(-0.9);
      frond.rotateY((i / 9) * Math.PI * 2);
      frond.translate(0, 6.3, 0);
      frondGeos.push(frond);
    }
    // One merged palm with two material groups: trunk = 0, all fronds = 1.
    // mergeGeometries otherwise numbers every source geometry as its own group.
    const palmGeo = mergeGeometries([trunkGeo, ...frondGeos], true);
    palmGeo.groups.forEach((group, i) => { group.materialIndex = i === 0 ? 0 : 1; });
    const trunkMat = makeSurfaceMaterial({ base: [150, 118, 82], amp: 22, cells: 10, roughBase: 220, roughAmp: 30, seed: 5, normalStrength: 1.4 });
    const leafMat = makeSurfaceMaterial({ base: [52, 140, 62], amp: 30, cells: 12, roughBase: 200, roughAmp: 30, seed: 6, normalStrength: 0.8, envMapIntensity: 0.4 });
    const palm = new THREE.InstancedMesh(palmGeo, [trunkMat, leafMat], spots.length);

    /* --- rocks --- */
    const rockGeo = new THREE.IcosahedronGeometry(1, 1);
    const rp = rockGeo.attributes.position;
    for (let i = 0; i < rp.count; i++) {
      const v = new THREE.Vector3(rp.getX(i), rp.getY(i), rp.getZ(i));
      const n = 1 + (rand(i * 3.1) - 0.5) * 0.55;
      v.multiplyScalar(n); v.y *= 0.7;
      rp.setXYZ(i, v.x, v.y, v.z);
    }
    rockGeo.computeVertexNormals();
    const rockMat = makeSurfaceMaterial({ base: [128, 124, 118], amp: 34, cells: 16, roughBase: 215, roughAmp: 35, seed: 9, normalStrength: 2.2 });
    const rocks = new THREE.InstancedMesh(rockGeo, rockMat, Math.ceil(spots.length / 3));

    /* --- grass tufts --- */
    const blade = new THREE.ConeGeometry(0.09, 1.1, 4);
    blade.translate(0, 0.55, 0);
    const bladeGeos = [];
    for (let i = 0; i < 5; i++) {
      const b = blade.clone();
      b.rotateX((rand(i * 7.7) - 0.5) * 0.5); b.rotateZ((rand(i * 5.3) - 0.5) * 0.5);
      b.translate((rand(i * 3.9) - 0.5) * 0.5, 0, (rand(i * 2.7) - 0.5) * 0.5);
      bladeGeos.push(b);
    }
    const grassGeo = mergeGeometries(bladeGeos);
    const grassMat = makeSurfaceMaterial({ base: [86, 160, 70], amp: 30, cells: 8, roughBase: 210, seed: 12, envMapIntensity: 0.35 });
    const grass = new THREE.InstancedMesh(grassGeo, grassMat, spots.length * 3);

    const dummy = new THREE.Object3D();
    let ri = 0, gi = 0;
    spots.forEach((sp, i) => {
      dummy.position.set(sp.x, 0, sp.z);
      dummy.rotation.set(0, sp.rot, 0);
      dummy.scale.setScalar(sp.s);
      dummy.updateMatrix();
      palm.setMatrixAt(i, dummy.matrix);
      if (i % 3 === 0 && ri < rocks.count) {
        dummy.scale.setScalar(sp.s * (0.6 + rand(i) * 0.9));
        dummy.rotation.set(rand(i * 2) * 0.4, sp.rot, rand(i * 4) * 0.4);
        dummy.position.y = 0.1;
        dummy.updateMatrix();
        rocks.setMatrixAt(ri++, dummy.matrix);
        this.colliders.push({ x: sp.x, z: sp.z, r: 1.1 * sp.s });
      }
      for (let k = 0; k < 3 && gi < grass.count; k++) {
        dummy.position.set(sp.x + (rand(i * 10 + k) - 0.5) * 3, 0, sp.z + (rand(i * 20 + k) - 0.5) * 3);
        dummy.rotation.set(0, rand(i * 30 + k) * Math.PI, 0);
        dummy.scale.setScalar(0.8 + rand(i * 40 + k) * 0.9);
        dummy.updateMatrix();
        grass.setMatrixAt(gi++, dummy.matrix);
      }
    });
    for (const m of [palm, rocks, grass]) {
      m.instanceMatrix.needsUpdate = true;
      m.castShadow = true; m.receiveShadow = true;
      scene.add(m);
    }
    this.colliders.push(...spots.filter((_, i) => i % 3 !== 0).map((sp) => ({ x: sp.x, z: sp.z, r: 0.55 * sp.s })));
  }

  buildProps(scene, track) {
    /* Beach umbrellas + huts + crates scattered near the shore. */
    const umbrellaSpots = [];
    const rand = (s) => { const x = Math.sin(s * 555.5) * 13579.24; return x - Math.floor(x); };
    for (let i = 0; i < 26; i++) {
      const a = rand(i * 1.3) * Math.PI * 2;
      const r = ISLAND_RADIUS - 18 - rand(i * 2.1) * 26;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (this.minTrackDist(x, z, track) < ROAD_HALF_WIDTH + 12) continue;
      umbrellaSpots.push({ x, z, c: [0xff5252, 0xffd740, 0x40c4ff, 0x69f0ae][i % 4] });
    }
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 2.6, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.5 });
    const coneGeo = new THREE.ConeGeometry(1.7, 0.9, 10);
    const umbrellas = new THREE.InstancedMesh(coneGeo, new THREE.MeshStandardMaterial({ roughness: 0.55, envMapIntensity: 0.4 }), umbrellaSpots.length);
    const poles = new THREE.InstancedMesh(poleGeo, poleMat, umbrellaSpots.length);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    umbrellaSpots.forEach((sp, i) => {
      dummy.position.set(sp.x, 1.3, sp.z); dummy.rotation.set(0.12, rand(i) * 3, 0.08); dummy.scale.setScalar(1);
      dummy.updateMatrix(); poles.setMatrixAt(i, dummy.matrix);
      dummy.position.y = 2.6; dummy.updateMatrix(); umbrellas.setMatrixAt(i, dummy.matrix);
      umbrellas.setColorAt(i, col.setHex(sp.c));
    });
    for (const m of [umbrellas, poles]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; m.castShadow = true; scene.add(m); }

    /* Wooden crates near the track */
    const crateMat = makeSurfaceMaterial({ base: [168, 128, 78], amp: 24, cells: 8, roughBase: 215, seed: 21, normalStrength: 1.6 });
    const crateGeo = new THREE.BoxGeometry(1.1, 1.1, 1.1);
    const crates = new THREE.InstancedMesh(crateGeo, crateMat, 40);
    let ci = 0, guard = 0;
    while (ci < 40 && guard++ < 2000) {
      const idx = Math.floor(rand(guard * 3.3) * track.samples.length);
      const s = track.samples[idx];
      const side = rand(guard * 7.1) < 0.5 ? -1 : 1;
      const p = new THREE.Vector3().copy(s.pos).addScaledVector(s.normal, side * (ROAD_HALF_WIDTH + 4 + rand(guard) * 8));
      if (this.minTrackDist(p.x, p.z, track) < ROAD_HALF_WIDTH + 3) continue;
      dummy.position.copy(p); dummy.position.y = 0.55;
      dummy.rotation.set(0, rand(guard * 9.9) * Math.PI, 0);
      dummy.scale.setScalar(0.8 + rand(guard * 4.4) * 0.7);
      dummy.updateMatrix();
      crates.setMatrixAt(ci++, dummy.matrix);
      this.colliders.push({ x: p.x, z: p.z, r: 0.9 });
    }
    crates.instanceMatrix.needsUpdate = true;
    crates.castShadow = true; crates.receiveShadow = true;
    scene.add(crates);

    /* Traffic cones on the road edges (instanced) */
    const coneGeo2 = new THREE.ConeGeometry(0.32, 0.85, 10);
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xff5722, roughness: 0.5, envMapIntensity: 0.4 });
    const cones = new THREE.InstancedMesh(coneGeo2, coneMat, 120);
    let ni = 0;
    for (let i = 0; i < track.samples.length && ni < 120; i += 6) {
      const s = track.samples[i];
      const side = (i / 6) % 2 === 0 ? -1 : 1;
      const p = new THREE.Vector3().copy(s.pos).addScaledVector(s.normal, side * (ROAD_HALF_WIDTH - 0.7));
      dummy.position.copy(p); dummy.position.y = 0.42;
      dummy.rotation.set(0, 0, 0); dummy.scale.setScalar(1);
      dummy.updateMatrix();
      cones.setMatrixAt(ni++, dummy.matrix);
    }
    cones.instanceMatrix.needsUpdate = true;
    cones.castShadow = true;
    scene.add(cones);
  }

  buildClouds(scene) {
    const sprite = makeSpriteTexture();
    const mat = new THREE.SpriteMaterial({ map: sprite, color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, fog: false });
    this.clouds = [];
    for (let i = 0; i < 26; i++) {
      const group = new THREE.Group();
      const puffs = 3 + Math.floor(Math.random() * 4);
      for (let j = 0; j < puffs; j++) {
        const s = new THREE.Sprite(mat);
        const sc = 40 + Math.random() * 70;
        s.scale.set(sc, sc * 0.45, 1);
        s.position.set((Math.random() - 0.5) * 90, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 30);
        group.add(s);
      }
      const a = Math.random() * Math.PI * 2, r = 120 + Math.random() * 500;
      group.position.set(Math.cos(a) * r, 90 + Math.random() * 70, Math.sin(a) * r);
      group.userData.speed = 1.2 + Math.random() * 2.2;
      scene.add(group);
      this.clouds.push(group);
    }
  }

  buildFogPlanes(scene) {
    /* Large soft billboards of mist hovering over the water — volumetric feel. */
    const sprite = makeSpriteTexture();
    this.fogPlanes = [];
    for (let i = 0; i < 18; i++) {
      const mat = new THREE.SpriteMaterial({ map: sprite, color: 0xdff2f5, transparent: true, opacity: 0.16, depthWrite: false });
      const s = new THREE.Sprite(mat);
      const a = (i / 18) * Math.PI * 2 + Math.random() * 0.3;
      const r = ISLAND_RADIUS + 30 + Math.random() * 160;
      s.position.set(Math.cos(a) * r, 4 + Math.random() * 8, Math.sin(a) * r);
      const sc = 90 + Math.random() * 120;
      s.scale.set(sc, sc * 0.28, 1);
      scene.add(s);
      this.fogPlanes.push(s);
    }
  }

  buildLightShafts(scene, sunDirection) {
    /* Additive god-ray cones from the sun direction through the palms. */
    const sprite = makeSpriteTexture();
    this.shafts = [];
    const mat = new THREE.SpriteMaterial({
      map: sprite, color: 0xffe9b0, transparent: true, opacity: 0.10,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (let i = 0; i < 10; i++) {
      const s = new THREE.Sprite(mat);
      const a = Math.random() * Math.PI * 2, r = 40 + Math.random() * 160;
      s.position.set(Math.cos(a) * r, 14, Math.sin(a) * r);
      s.scale.set(26, 60, 1);
      s.material = mat.clone();
      s.material.opacity = 0.05 + Math.random() * 0.08;
      scene.add(s);
      this.shafts.push(s);
    }
    this.shaftDir = sunDirection.clone().normalize();
  }

  update(dt, time) {
    if (this.oceanUniforms) this.oceanUniforms.uTime.value = time;
    for (const c of this.clouds) {
      c.position.x += c.userData.speed * dt;
      if (c.position.x > 700) c.position.x = -700;
    }
    for (const s of this.shafts) {
      s.material.opacity = 0.05 + 0.04 * (0.5 + 0.5 * Math.sin(time * 0.4 + s.position.x * 0.1));
    }
  }
}
