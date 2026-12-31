import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createSky, buildEnvironment } from './sky.js';
import { Track, SAMPLE_COUNT } from './track.js';
import { World } from './world.js';
import { Vehicle } from './vehicle.js';
import { Controls } from './controls.js';
import { ParticlePool } from './particles.js';
import { makeSpriteTexture } from './textures.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const TOTAL_LAPS = 3;
const RACER_NAMES = ['You', 'Blaze', 'Marina', 'Dune', 'Koda', 'Sunny', 'Rip', 'Coral'];

/* ------------------------------------------------------------------ */
/*  Renderer, scene, image-based lighting and post processing.        */
/* ------------------------------------------------------------------ */
const canvas = $('game-canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xc4dce8, 0.00165);
const initialAspect = window.innerWidth / window.innerHeight;
const camera = new THREE.PerspectiveCamera(initialAspect < 0.8 ? 80 : 62, initialAspect, 0.1, 1800);
camera.position.set(90, 48, 90);

const sunDirection = new THREE.Vector3(0.42, 0.72, 0.28).normalize();
const sky = createSky({ sunDirection });
const environment = buildEnvironment(renderer, sky);
scene.environment = environment;
scene.add(sky);

const hemi = new THREE.HemisphereLight(0xc7e8ff, 0x8a6a42, 1.15);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d0, 3.1);
sun.position.copy(sunDirection).multiplyScalar(220);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -105;
sun.shadow.camera.right = 105;
sun.shadow.camera.top = 105;
sun.shadow.camera.bottom = -105;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 520;
sun.shadow.bias = -0.00035;
sun.shadow.normalBias = 0.035;
scene.add(sun);
scene.add(sun.target);
const fill = new THREE.DirectionalLight(0x8fc7ff, 0.32);
fill.position.set(-120, 80, -100);
scene.add(fill);

const track = new Track(scene);
const world = new World(scene, track, sunDirection);
const staticColliders = [...world.colliders, ...track.barrierColliders];
const sprite = makeSpriteTexture();
const smoke = new ParticlePool(scene, sprite, { max: 520, blending: THREE.NormalBlending });
const sparks = new ParticlePool(scene, sprite, { max: 340, blending: THREE.AdditiveBlending });

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.52, 0.55, 0.88);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* ------------------------------------------------------------------ */
/*  Cars and race state.                                              */
/* ------------------------------------------------------------------ */
const controls = new Controls();
const cars = [];
for (let i = 0; i < 8; i++) {
  cars.push(new Vehicle(scene, track, {
    index: i,
    isPlayer: i === 0,
    name: RACER_NAMES[i],
    skill: i === 0 ? 1 : 0.72 + (i % 4) * 0.1,
  }));
}
const player = cars[0];
const TOUCH_DEVICE = window.matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0;
document.body.classList.toggle('touch-device', TOUCH_DEVICE);
let state = 'menu'; // menu | countdown | racing | paused | finished
let quality = TOUCH_DEVICE ? 'medium' : 'high';
let raceTime = 0;
let countdown = 0;
let messageUntil = 0;
let lastFrame = performance.now();
let cameraSnap = true;

function gridReset() {
  cars.forEach((car, i) => {
    const row = Math.floor(i / 2);
    const col = i % 2;
    const start = (SAMPLE_COUNT - 8 - row * 9 + SAMPLE_COUNT) % SAMPLE_COUNT;
    car.reset(start, col === 0 ? -2.25 : 2.25);
  });
  raceTime = 0;
}

function showMessage(text, sub = '', duration = 1.5) {
  const el = $('race-msg');
  el.innerHTML = `${text}${sub ? `<span class="sub">${sub}</span>` : ''}`;
  el.classList.add('show');
  messageUntil = performance.now() + duration * 1000;
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '--:--.--';
  seconds = Math.max(0, seconds);
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hundredths = Math.floor((seconds % 1) * 100);
  return `${mins}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function ordinal(n) {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  return ({ 1: 'st', 2: 'nd', 3: 'rd' })[n % 10] || 'th';
}

function startRace() {
  gridReset();
  state = 'countdown';
  countdown = 3.0;
  cameraSnap = true;
  $('menu').classList.add('hidden');
  $('pause').classList.add('hidden');
  $('results').classList.add('hidden');
  $('hud').classList.remove('hidden');
  $('touch-controls').classList.remove('hidden');
  $('countdown').classList.remove('hidden');
  $('count-num').textContent = '3';
  document.querySelectorAll('.clight').forEach((el) => { el.className = 'clight'; });
  $('wrongway').classList.add('hidden');
  showMessage('GET READY', 'THROTTLE IS ALWAYS ON', 1.4);
  // Gyro permission is requested explicitly from the gyro button so a
  // pending browser prompt can never block the countdown or duplicate listeners.
}

function togglePause() {
  if (state === 'racing') {
    state = 'paused';
    $('pause').classList.remove('hidden');
    $('touch-controls').classList.add('hidden');
  } else if (state === 'paused') {
    state = 'racing';
    $('pause').classList.add('hidden');
    $('touch-controls').classList.remove('hidden');
    lastFrame = performance.now();
  }
}

function finishRace() {
  if (state === 'finished') return;
  state = 'finished';
  $('touch-controls').classList.add('hidden');
  const sorted = [...cars].sort(raceSort);
  const rank = sorted.indexOf(player) + 1;
  $('results-title').textContent = rank === 1 ? 'YOU WIN!' : `FINISHED ${rank}${ordinal(rank).toUpperCase()}`;
  $('results-sub').textContent = rank === 1
    ? 'Island champion! Your buggy owned the beach.'
    : `You crossed the line in ${rank}${ordinal(rank)} place. Run it back?`;
  const tbody = $('results-table').querySelector('tbody');
  tbody.innerHTML = '';
  sorted.forEach((car, i) => {
    const tr = document.createElement('tr');
    if (car === player) tr.className = 'me';
    tr.innerHTML = `<td>${i + 1}</td><td>${car.name}</td><td>${formatTime(car.bestLap)}</td><td>${car.finished ? formatTime(car.finishTime) : '—'}</td>`;
    tbody.appendChild(tr);
  });
  $('results').classList.remove('hidden');
}

function raceSort(a, b) {
  if (a.finished && b.finished) return a.finishTime - b.finishTime;
  if (a.finished) return -1;
  if (b.finished) return 1;
  return b.progress - a.progress;
}

/* ------------------------------------------------------------------ */
/*  Race simulation.                                                  */
/* ------------------------------------------------------------------ */
function handleLap(car) {
  if (car.finished) return;
  if (!car.started && car.progress >= SAMPLE_COUNT) {
    car.started = true;
    car.lap = 1;
    car.lapStart = raceTime;
    car.nextLapProgress = SAMPLE_COUNT * 2;
    if (car.isPlayer) showMessage('LAP 1', 'GO GET THEM!', 1.3);
  }
  if (car.started && car.progress >= car.nextLapProgress) {
    const lapTime = raceTime - car.lapStart;
    car.lastLap = lapTime;
    car.bestLap = Math.min(car.bestLap, lapTime);
    car.lapStart = raceTime;
    car.lap += 1;
    if (car.lap > TOTAL_LAPS) {
      car.finished = true;
      car.finishTime = raceTime;
      if (car.isPlayer) finishRace();
    } else {
      car.nextLapProgress += SAMPLE_COUNT;
      if (car.isPlayer) showMessage(`LAP ${car.lap}`, `LAST ${formatTime(lapTime)}`, 1.5);
    }
  }
}

function emitCarParticles(car, dt) {
  const forward = car.getForward();
  const right = car.getRight();
  const rear = car.position.clone().addScaledVector(forward, -1.55);
  rear.y = 0.28;
  const sliding = (car.brake || car.drift > 0.18) && car.speed > 5;
  if (sliding && Math.random() < dt * 34) {
    for (const side of [-1, 1]) {
      const p = rear.clone().addScaledVector(right, side * 0.82);
      smoke.spawn({
        position: p,
        velocity: new THREE.Vector3((Math.random() - 0.5) * 2, 0.7 + Math.random(), (Math.random() - 0.5) * 2).addScaledVector(forward, -car.speed * 0.08),
        color: car.offroad ? 0xd1b07a : 0xe4e4e4,
        size: 1.1 + Math.random() * 1.2,
        life: 0.65 + Math.random() * 0.55,
        gravity: 0.25,
        drag: 1.3,
      });
    }
  }
  if (car.offroad && car.speed > 8 && Math.random() < dt * 24) {
    const p = rear.clone().addScaledVector(right, (Math.random() - 0.5) * 1.8);
    smoke.spawn({ position: p, velocity: new THREE.Vector3((Math.random() - 0.5) * 3, 1.4, (Math.random() - 0.5) * 3), color: 0xc59b62, size: 1.6, life: 0.8, gravity: -0.4, drag: 1.1 });
  }
  if (car.boost > 0 && Math.random() < dt * 48) {
    for (const side of [-0.28, 0.28]) {
      const p = rear.clone().addScaledVector(right, side);
      p.y = 0.52;
      sparks.spawn({
        position: p,
        velocity: forward.clone().multiplyScalar(-5 - Math.random() * 5).add(new THREE.Vector3((Math.random() - 0.5) * 2, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 2)),
        color: car.isPlayer ? 0x00e5ff : 0xff9100,
        size: 0.55 + Math.random() * 0.65,
        life: 0.25 + Math.random() * 0.25,
        gravity: 0,
        drag: 2.5,
      });
    }
  }
}

function boostBurst(car) {
  const forward = car.getForward();
  const p = car.position.clone().addScaledVector(forward, -1.5);
  p.y = 0.5;
  for (let i = 0; i < 22; i++) {
    sparks.spawn({
      position: p,
      velocity: new THREE.Vector3((Math.random() - 0.5) * 9, Math.random() * 5, (Math.random() - 0.5) * 9).addScaledVector(forward, -4),
      color: car.isPlayer ? 0x00e5ff : 0xffb300,
      size: 0.7 + Math.random() * 1.1,
      life: 0.45 + Math.random() * 0.5,
      gravity: -2,
      drag: 1.2,
    });
  }
}

function resolveCollisions() {
  // Static palms, rocks, crates and props.
  for (const car of cars) {
    for (const c of staticColliders) {
      const dx = car.position.x - c.x;
      const dz = car.position.z - c.z;
      const min = 1.05 + c.r;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 0.0001) {
        const d = Math.sqrt(d2);
        const push = (min - d) + 0.02;
        car.position.x += (dx / d) * push;
        car.position.z += (dz / d) * push;
        car.speed *= 0.72;
      }
    }
  }
  // Car-to-car contact: separate and scrub speed.
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      const dx = b.position.x - a.position.x;
      const dz = b.position.z - a.position.z;
      const min = 2.15;
      const d2 = dx * dx + dz * dz;
      if (d2 < min * min && d2 > 0.0001) {
        const d = Math.sqrt(d2);
        const push = (min - d) * 0.5;
        a.position.x -= (dx / d) * push; a.position.z -= (dz / d) * push;
        b.position.x += (dx / d) * push; b.position.z += (dz / d) * push;
        a.speed *= 0.88; b.speed *= 0.88;
      }
    }
  }
}

function recoverStuckCars(dt) {
  for (const car of cars) {
    if (car.finished || car.speed > 1.2 || raceTime < 3) { car.stuckTime = 0; continue; }
    car.stuckTime += dt;
    if (car.stuckTime > 3.2) {
      const s = track.sampleAt(car.trackIndex);
      car.position.copy(s.pos);
      car.position.y = 0.02;
      car.heading = Math.atan2(s.tangent.x, s.tangent.z);
      car.speed = 4;
      car.stuckTime = 0;
      if (car.isPlayer) showMessage('BACK ON TRACK', '', 1.0);
    }
  }
}

function updateRace(dt, elapsed = dt) {
  if (state === 'countdown') {
    // Countdown follows wall time even on a slow device; physics remains
    // clamped separately to avoid unstable collision steps.
    countdown -= elapsed;
    const n = Math.max(1, Math.ceil(countdown));
    $('count-num').textContent = String(n);
    const reds = 4 - n;
    document.querySelectorAll('.clight').forEach((el, i) => { el.className = `clight${i < reds ? ' red' : ''}`; });
    if (countdown <= 0) {
      state = 'racing';
      $('countdown').classList.add('hidden');
      showMessage('GO!', 'HOLD YOUR LINE', 1.1);
    }
    return;
  }
  if (state !== 'racing') return;

  raceTime += dt;
  const playerInput = controls.update();
  for (const car of cars) {
    const input = car.isPlayer ? playerInput : car.aiInput(raceTime);
    const result = car.update(dt, input, raceTime);
    if (result.boosted) {
      boostBurst(car);
      if (car.isPlayer) showMessage('BOOST!', 'FULL THROTTLE', 0.7);
    }
    handleLap(car);
    emitCarParticles(car, dt);
  }
  resolveCollisions();
  recoverStuckCars(dt);
  if (state === 'racing') {
    // The player finishing switches state inside handleLap.
    updateHud();
  }
}

/* ------------------------------------------------------------------ */
/*  HUD and minimap.                                                  */
/* ------------------------------------------------------------------ */
function updateHud() {
  $('speed-val').innerHTML = `${player.speedKmh}<small> km/h</small>`;
  $('speed-fill').style.width = `${clamp(player.speed / (player.maxSpeed * 1.25), 0, 1) * 100}%`;
  $('boost-ind').classList.toggle('on', player.boost > 0);
  $('lap-cur').textContent = String(Math.min(player.lap, TOTAL_LAPS));
  $('lap-total').textContent = String(TOTAL_LAPS);
  $('time-cur').textContent = formatTime(raceTime);
  $('time-best').textContent = formatTime(player.bestLap);
  const sorted = [...cars].sort(raceSort);
  const rank = sorted.indexOf(player) + 1;
  $('pos-val').textContent = String(rank);
  $('pos-suffix').textContent = ordinal(rank);
  $('wrongway').classList.toggle('hidden', !player.wrongWay || state !== 'racing');
  drawMinimap(sorted);
}

const mini = $('minimap');
const miniCtx = mini.getContext('2d');
let miniBounds = null;
function getMiniBounds() {
  if (miniBounds) return miniBounds;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of track.samples) {
    minX = Math.min(minX, s.pos.x); maxX = Math.max(maxX, s.pos.x);
    minZ = Math.min(minZ, s.pos.z); maxZ = Math.max(maxZ, s.pos.z);
  }
  miniBounds = { minX, maxX, minZ, maxZ };
  return miniBounds;
}
function miniPoint(x, z) {
  const b = getMiniBounds();
  const pad = 18;
  const scale = Math.min((mini.width - pad * 2) / (b.maxX - b.minX), (mini.height - pad * 2) / (b.maxZ - b.minZ));
  const ox = (mini.width - (b.maxX - b.minX) * scale) / 2;
  const oz = (mini.height - (b.maxZ - b.minZ) * scale) / 2;
  return [ox + (x - b.minX) * scale, oz + (z - b.minZ) * scale];
}
function drawMinimap(sorted) {
  miniCtx.clearRect(0, 0, mini.width, mini.height);
  miniCtx.lineJoin = 'round';
  miniCtx.beginPath();
  track.samples.forEach((s, i) => {
    const [x, y] = miniPoint(s.pos.x, s.pos.z);
    if (i === 0) miniCtx.moveTo(x, y); else miniCtx.lineTo(x, y);
  });
  miniCtx.closePath();
  miniCtx.strokeStyle = 'rgba(0,0,0,.55)'; miniCtx.lineWidth = 10; miniCtx.stroke();
  miniCtx.strokeStyle = '#d9e6f5'; miniCtx.lineWidth = 4; miniCtx.stroke();
  for (const car of cars) {
    const [x, y] = miniPoint(car.position.x, car.position.z);
    miniCtx.beginPath();
    miniCtx.arc(x, y, car === player ? 5 : 3.5, 0, Math.PI * 2);
    miniCtx.fillStyle = `#${car.color.toString(16).padStart(6, '0')}`;
    miniCtx.fill();
    if (car === player) { miniCtx.strokeStyle = '#fff'; miniCtx.lineWidth = 2; miniCtx.stroke(); }
  }
}

/* ------------------------------------------------------------------ */
/*  Camera and frame loop.                                            */
/* ------------------------------------------------------------------ */
const camTarget = new THREE.Vector3();
function updateCamera(dt, time) {
  if (state === 'menu') {
    const a = time * 0.075;
    camera.position.set(Math.cos(a) * 112, 46 + Math.sin(time * 0.2) * 5, Math.sin(a) * 112);
    camera.lookAt(0, 0, 0);
  } else {
    const forward = player.getForward();
    const right = player.getRight();
    const speedFactor = clamp(player.speed / player.maxSpeed, 0, 1);
    const desired = player.position.clone()
      .addScaledVector(forward, -9.2 - speedFactor * 2.2 - (camera.aspect < 0.8 ? 4.0 : 0))
      .addScaledVector(right, player.steer * 1.1);
    desired.y = 4.1 + speedFactor * 0.8;
    if (cameraSnap) { camera.position.copy(desired); cameraSnap = false; }
    else camera.position.lerp(desired, 1 - Math.exp(-dt * 5.5));
    camTarget.copy(player.position).addScaledVector(forward, 5.5);
    camTarget.y = 1.25;
    camera.lookAt(camTarget);
    if (player.boost > 0) {
      camera.position.x += (Math.random() - 0.5) * 0.08;
      camera.position.y += (Math.random() - 0.5) * 0.06;
    }
  }
  // Keep the shadow frustum centred on the action.
  sun.target.position.copy(player.position);
  sun.position.copy(player.position).addScaledVector(sunDirection, 220);
  sun.target.updateMatrixWorld();
}

function frame(now) {
  requestAnimationFrame(frame);
  const elapsed = Math.max(0.001, (now - lastFrame) / 1000);
  const dt = Math.min(0.05, elapsed);
  lastFrame = now;
  const time = now / 1000;

  if (state === 'racing' || state === 'countdown') updateRace(dt, elapsed);
  if (state === 'menu' || state === 'finished') {
    // Idle visuals keep the scene alive behind menus.
    for (const car of cars) car.updateVisuals(dt);
  }
  world.update(dt, time);
  track.update(time);
  smoke.update(dt);
  sparks.update(dt);
  updateCamera(dt, time);

  if (messageUntil && now > messageUntil) {
    $('race-msg').classList.remove('show');
    messageUntil = 0;
  }
  if (state === 'racing') updateHud();
  composer.render();
}

/* ------------------------------------------------------------------ */
/*  UI events and resize.                                             */
/* ------------------------------------------------------------------ */
$('start-btn').addEventListener('click', startRace);
$('resume-btn').addEventListener('click', togglePause);
$('restart-btn').addEventListener('click', startRace);
$('again-btn').addEventListener('click', startRace);
function applyQuality() {
  const ratio = quality === 'high' ? Math.min(window.devicePixelRatio || 1, 1.25) : quality === 'medium' ? 1 : 0.7;
  renderer.setPixelRatio(ratio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = quality !== 'low';
  sun.castShadow = quality !== 'low';
  const shadowSize = quality === 'high' ? 1024 : quality === 'medium' ? 512 : 256;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  bloom.enabled = quality === 'high';
  const reflectionSize = quality === 'high' ? 512 : quality === 'medium' ? 384 : 256;
  world.ocean.getRenderTarget().setSize(reflectionSize, reflectionSize);
  world.ocean.reflectionInterval = quality === 'high' ? 2 : quality === 'medium' ? 3 : 4;
  $('quality-btn').textContent = `Quality: ${quality[0].toUpperCase()}${quality.slice(1)}`;
}
$('quality-btn').addEventListener('click', () => {
  quality = quality === 'high' ? 'medium' : quality === 'medium' ? 'low' : 'high';
  applyQuality();
});
window.addEventListener('keydown', (e) => {
  if (e.code === 'Escape' || e.code === 'KeyP') togglePause();
});
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov = camera.aspect < 0.8 ? 80 : 62;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

// Initial grid and menu backdrop.
applyQuality();
gridReset();
updateHud();
requestAnimationFrame(frame);
