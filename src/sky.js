import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/*  Gradient sky dome with sun disc + haze. The same dome is fed to   */
/*  a PMREM generator so the whole scene gets image-based lighting.  */
/* ------------------------------------------------------------------ */

const SKY_VERT = /* glsl */`
  varying vec3 vWorldDir;
  void main(){
    vWorldDir = normalize(position);
    vec4 mv = modelViewMatrix * vec4(position,1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const SKY_FRAG = /* glsl */`
  varying vec3 vWorldDir;
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uGround;
  uniform vec3 uSunColor;
  void main(){
    vec3 d = normalize(vWorldDir);
    float h = clamp(d.y, -1.0, 1.0);
    vec3 col = mix(uHorizon, uZenith, pow(max(h, 0.0), 0.55));
    col = mix(uGround, col, smoothstep(-0.12, 0.02, h));
    float sunAmt = max(dot(d, normalize(uSunDir)), 0.0);
    // sun disc + wide glow
    col += uSunColor * (pow(sunAmt, 900.0) * 6.0 + pow(sunAmt, 24.0) * 0.35 + pow(sunAmt, 4.0) * 0.10);
    // horizon haze band
    col = mix(col, uHorizon * 1.05, pow(1.0 - abs(h), 10.0) * 0.55);
    gl_FragColor = vec4(col, 1.0);
  }
`;

export function createSky({ sunDirection, zenith = 0x2a6fd4, horizon = 0xbfd9e8, ground = 0x8a7a5c, sunColor = 0xfff2d0 } = {}) {
  const geo = new THREE.SphereGeometry(900, 48, 32);
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uSunDir: { value: sunDirection.clone().normalize() },
      uZenith: { value: new THREE.Color(zenith) },
      uHorizon: { value: new THREE.Color(horizon) },
      uGround: { value: new THREE.Color(ground) },
      uSunColor: { value: new THREE.Color(sunColor) },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -100;
  return mesh;
}

/** Render the sky into a PMREM environment map for IBL. */
export function buildEnvironment(renderer, skyMesh) {
  const scene = new THREE.Scene();
  scene.add(skyMesh);
  // a bright ground bounce card so lower hemisphere isn't black
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromScene(scene, 0.04);
  scene.remove(skyMesh);
  pmrem.dispose();
  return envRT.texture;
}
