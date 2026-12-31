import * as THREE from 'three';
import { buildBuggy, pickPaint } from './car.js';
import { SAMPLE_COUNT, ROAD_HALF_WIDTH } from './track.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrapDelta = (d) => {
  if (d > SAMPLE_COUNT / 2) return d - SAMPLE_COUNT;
  if (d < -SAMPLE_COUNT / 2) return d + SAMPLE_COUNT;
  return d;
};

export class Vehicle {
  constructor(scene, track, { index = 0, isPlayer = false, name = 'Racer', skill = 1 } = {}) {
    this.scene = scene;
    this.track = track;
    this.index = index;
    this.isPlayer = isPlayer;
    this.name = name;
    this.skill = skill;
    this.color = pickPaint(index);
    this.model = buildBuggy(this.color, { isPlayer });
    this.group = this.model.group;
    this.body = this.model.body;
    scene.add(this.group);

    this.maxSpeed = (isPlayer ? 43 : 39 + skill * 2.2) * (0.94 + Math.random() * 0.1);
    this.accel = isPlayer ? 13.5 : 11.5 + skill * 0.8;
    this.position = this.group.position;
    this.heading = 0;
    this.speed = 0;
    this.steer = 0;
    this.brake = false;
    this.boost = 0;
    this.drift = 0;
    this.wheelSpin = 0;
    this.offroad = false;
    this.wrongWay = false;
    this.padCooldown = 0;
    this.stuckTime = 0;
    this.aiPhase = Math.random() * Math.PI * 2;
    this.aiOffset = (Math.random() - 0.5) * 4;
    this.reset();
  }

  reset(startIndex = SAMPLE_COUNT - 10, lateral = 0) {
    const s = this.track.sampleAt(startIndex);
    this.position.copy(s.pos).addScaledVector(s.normal, lateral);
    this.position.y = 0.02;
    this.heading = Math.atan2(s.tangent.x, s.tangent.z);
    this.group.rotation.set(0, this.heading, 0);
    this.speed = 0;
    this.steer = 0;
    this.brake = false;
    this.boost = 0;
    this.drift = 0;
    this.wheelSpin = 0;
    this.trackIndex = startIndex;
    // Unwrapped sample coordinate. The first crossing of SAMPLE_COUNT starts
    // lap 1; every further crossing completes one lap.
    this.progress = startIndex;
    this.started = false;
    this.lap = 1;
    this.nextLapProgress = SAMPLE_COUNT * 2;
    this.lapStart = 0;
    this.bestLap = Infinity;
    this.lastLap = 0;
    this.finished = false;
    this.finishTime = 0;
    this.wrongWay = false;
    this.offroad = false;
    this.padCooldown = 0;
    this.stuckTime = 0;
    this.body.rotation.set(0, 0, 0);
    for (const wheel of this.model.wheels) wheel.rotation.x = 0;
    for (const pivot of this.model.steerPivots) pivot.rotation.y = 0;
    for (const light of this.model.taillights) light.material.emissiveIntensity = 2.0;
  }

  getForward(target = new THREE.Vector3()) {
    return target.set(Math.sin(this.heading), 0, Math.cos(this.heading));
  }

  getRight(target = new THREE.Vector3()) {
    return target.set(Math.cos(this.heading), 0, -Math.sin(this.heading));
  }

  /** AI steering + brake decision, using a look-ahead point on the spline. */
  aiInput(time) {
    const lookAhead = Math.floor(14 + this.speed * 0.55);
    const targetSample = this.track.sampleAt(this.trackIndex + lookAhead);
    const line = this.aiOffset + Math.sin(time * 0.35 + this.aiPhase) * 1.8;
    const target = new THREE.Vector3().copy(targetSample.pos).addScaledVector(targetSample.normal, line);
    const desired = Math.atan2(target.x - this.position.x, target.z - this.position.z);
    const diff = Math.atan2(Math.sin(desired - this.heading), Math.cos(desired - this.heading));
    let steer = clamp(diff * 1.65, -1, 1);

    // Slow for corners: compare tangents a little farther down the road.
    const a = this.track.sampleAt(this.trackIndex + 8).tangent;
    const b = this.track.sampleAt(this.trackIndex + 30).tangent;
    const alignment = clamp(a.dot(b), -1, 1);
    const cornerFactor = 0.58 + 0.42 * Math.max(0, alignment);
    const targetSpeed = this.maxSpeed * cornerFactor * (this.offroad ? 0.55 : 1);
    const brake = Math.abs(diff) > 0.42 || this.speed > targetSpeed + 2;
    if (this.offroad) steer = clamp(diff * 2.2 + (this.track.lateralInfo(this.position, this.trackIndex).lateral > 0 ? -0.25 : 0.25), -1, 1);
    return { steer, brake };
  }

  update(dt, input, time, { allowThrottle = true } = {}) {
    if (this.finished) {
      // Let finished cars roll to a stop without affecting the results.
      this.speed = Math.max(0, this.speed - 5 * dt);
    }
    this.padCooldown = Math.max(0, this.padCooldown - dt);
    this.boost = Math.max(0, this.boost - dt);

    const oldIndex = this.trackIndex;
    const info = this.track.lateralInfo(this.position, oldIndex);
    this.trackIndex = info.idx;
    this.offroad = Math.abs(info.lateral) > ROAD_HALF_WIDTH + 0.9;

    // Keep cars in the playable island band. This is a soft invisible edge,
    // not a hard wall, so beach driving remains possible.
    const maxLateral = ROAD_HALF_WIDTH + 18;
    if (Math.abs(info.lateral) > maxLateral) {
      const excess = Math.abs(info.lateral) - maxLateral;
      this.position.addScaledVector(info.sample.normal, -Math.sign(info.lateral) * excess);
      this.speed *= 0.88;
    }

    const targetSteer = clamp(input.steer || 0, -1, 1);
    this.steer += (targetSteer - this.steer) * Math.min(1, dt * 7.5);
    this.brake = !!input.brake;

    const speedFactor = clamp(this.speed / 12, 0, 1);
    const turnRate = (0.22 + 1.28 * speedFactor) * (this.brake ? 1.3 : 1);
    this.heading += this.steer * turnRate * dt;

    const surfaceMax = this.maxSpeed * (this.offroad ? 0.52 : 1) * (this.boost > 0 ? 1.22 : 1);
    if (this.brake) {
      this.speed = Math.max(0, this.speed - (this.offroad ? 17 : 29) * dt);
    } else if (allowThrottle && !this.finished) {
      const accel = this.accel * (this.offroad ? 0.42 : 1) * (this.boost > 0 ? 1.75 : 1);
      this.speed += accel * Math.max(0.12, 1 - this.speed / Math.max(surfaceMax, 1)) * dt;
    }
    if (this.boost > 0) this.speed += 8 * dt;
    if (this.speed > surfaceMax) this.speed = Math.max(surfaceMax, this.speed - 7 * dt);
    this.speed = clamp(this.speed, 0, this.maxSpeed * 1.3);

    // A little lateral slide when braking into a corner gives the buggy a
    // readable drift without making the arcade handling unpredictable.
    const driftTarget = this.brake && Math.abs(this.steer) > 0.22 && this.speed > 10 ? 1 : 0;
    this.drift += (driftTarget - this.drift) * Math.min(1, dt * 4);
    const forward = this.getForward();
    const right = this.getRight();
    this.position.addScaledVector(forward, this.speed * dt);
    this.position.addScaledVector(right, -this.steer * this.drift * this.speed * 0.10 * dt);
    this.position.y = 0.02;

    // Update unwrapped race progress from the nearest spline sample.
    const newInfo = this.track.lateralInfo(this.position, this.trackIndex);
    const delta = wrapDelta(newInfo.idx - this.trackIndex);
    this.progress += delta;
    this.trackIndex = newInfo.idx;
    this.wrongWay = this.getForward().dot(newInfo.sample.tangent) < -0.35 && this.speed > 3;

    // Boost pads are physical pickups with a short per-car cooldown.
    let boosted = false;
    if (this.padCooldown <= 0) {
      for (const pad of this.track.boostPads) {
        if (this.position.distanceTo(pad.mesh.position) < 3.4) {
          this.boost = 1.65;
          this.speed = Math.min(this.maxSpeed * 1.3, this.speed + 7);
          this.padCooldown = 2.2;
          boosted = true;
          break;
        }
      }
    }

    this.updateVisuals(dt);
    return { boosted, info: newInfo };
  }

  updateVisuals(dt) {
    this.group.rotation.y = this.heading;
    const speedFactor = clamp(this.speed / this.maxSpeed, 0, 1);
    const roll = -this.steer * speedFactor * 0.10 - this.drift * this.steer * 0.05;
    const pitch = this.brake ? 0.045 : -0.018 * speedFactor;
    this.body.rotation.z += (roll - this.body.rotation.z) * Math.min(1, dt * 8);
    this.body.rotation.x += (pitch - this.body.rotation.x) * Math.min(1, dt * 6);
    this.wheelSpin -= (this.speed / 0.42) * dt;
    for (const wheel of this.model.wheels) wheel.rotation.x = this.wheelSpin;
    for (const pivot of this.model.steerPivots) pivot.rotation.y = this.steer * 0.45;
    const tail = this.model.taillights[0]?.material;
    if (tail) tail.emissiveIntensity = this.brake ? 5.5 : 2.0;
    // Headlights and the light bar remain emissive; boost makes the underglow pulse.
    this.model.body.traverse((child) => {
      if (child.material?.emissive && child.material.emissive.getHex() === (this.isPlayer ? 0x00e5ff : 0xff9100)) {
        child.material.emissiveIntensity = 2.2 + (this.boost > 0 ? 2.5 : Math.sin(this.wheelSpin * 0.2) * 0.25);
      }
    });
  }

  get speedKmh() { return Math.round(this.speed * 3.6); }
}
