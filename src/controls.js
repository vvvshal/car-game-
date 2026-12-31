/* ------------------------------------------------------------------ */
/*  Input: gyroscope steering (primary), touch buttons, keyboard.    */
/*  The car always accelerates — the only pedal is BRAKE.            */
/* ------------------------------------------------------------------ */

export class Controls {
  constructor() {
    this.steer = 0;          // -1 (left) .. +1 (right)
    this.brake = false;
    this.gyroActive = false;
    this.gyroPending = false;
    this.gyroSteer = 0;
    this.zeroGamma = null;   // calibrated "straight ahead" tilt
    this.keys = {};
    this.touchLeft = false;
    this.touchRight = false;
    this.touchBrake = false;
    this._onOrientation = (e) => this.handleOrientation(e);
    this._bindDom();
  }

  _bindDom() {
    const left = document.getElementById('steer-left');
    const right = document.getElementById('steer-right');
    const brake = document.getElementById('brake-btn');
    const gyroBtn = document.getElementById('gyro-btn');
    const bindHold = (el, set) => {
      const on = (e) => { e.preventDefault(); set(true); };
      const off = (e) => { e.preventDefault(); set(false); };
      el.addEventListener('pointerdown', on);
      el.addEventListener('pointerup', off);
      el.addEventListener('pointerleave', off);
      el.addEventListener('pointercancel', off);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };
    bindHold(left, (v) => (this.touchLeft = v));
    bindHold(right, (v) => (this.touchRight = v));
    bindHold(brake, (v) => (this.touchBrake = v));

    gyroBtn.addEventListener('click', async () => {
      if (this.gyroActive) { this.calibrate(); return; }
      await this.enableGyro();
    });

    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
    window.addEventListener('blur', () => { this.keys = {}; this.touchBrake = false; });
  }

  async enableGyro() {
    if (this.gyroActive) return true;
    if (this.gyroPending) return false;
    this.gyroPending = true;
    const btn = document.getElementById('gyro-btn');
    const disable = () => {
      window.removeEventListener('deviceorientation', this._onOrientation, true);
      this.gyroActive = false;
      btn.classList.remove('on');
      btn.textContent = 'GYRO UNAVAILABLE — USE TOUCH CONTROLS';
    };
    // Attach immediately so orientation events are never lost while iOS shows
    // its permission sheet. The request still happens inside the user gesture.
    window.addEventListener('deviceorientation', this._onOrientation, true);
    this.gyroActive = true;
    btn.classList.add('on');
    btn.textContent = 'GYRO ON — TAP TO RE-CALIBRATE';
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' &&
          typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') {
          disable();
          return false;
        }
      }
      return true;
    } catch (err) {
      console.warn('Gyro unavailable:', err);
      disable();
      return false;
    } finally {
      this.gyroPending = false;
    }
  }

  calibrate() {
    this.zeroGamma = this._lastGamma ?? 0;
  }

  handleOrientation(e) {
    if (e.gamma === null || e.gamma === undefined) return;
    this._lastGamma = e.gamma;
    if (this.zeroGamma === null) this.zeroGamma = e.gamma;
    // Steering = tilt relative to calibrated zero, deadzone + clamp.
    let rel = e.gamma - this.zeroGamma;
    const DEAD = 3.5, RANGE = 22;
    if (Math.abs(rel) < DEAD) rel = 0;
    else rel = Math.sign(rel) * (Math.abs(rel) - DEAD);
    this.gyroSteer = THREE_Math.clamp(rel / RANGE, -1, 1);
    // smooth
    this.gyroSteer = this._smoothGyro(this.gyroSteer);
    // update HUD indicator
    const dot = document.getElementById('gyro-dot');
    if (dot) dot.style.left = `${50 + this.gyroSteer * 42}%`;
  }

  _smoothGyro(v) {
    this._g = (this._g ?? 0) * 0.65 + v * 0.35;
    return this._g;
  }

  /** Merge all sources into final steer/brake for this frame. */
  update() {
    let steer = 0;
    if (this.gyroActive) steer += this.gyroSteer;
    if (this.touchLeft) steer -= 1;
    if (this.touchRight) steer += 1;
    if (this.keys.ArrowLeft || this.keys.KeyA) steer -= 1;
    if (this.keys.ArrowRight || this.keys.KeyD) steer += 1;
    this.steer = THREE_Math.clamp(steer, -1, 1);
    this.brake = !!(this.touchBrake || this.keys.ArrowDown || this.keys.KeyS || this.keys.Space);
    return { steer: this.steer, brake: this.brake };
  }
}

const THREE_Math = { clamp: (v, a, b) => Math.max(a, Math.min(b, v)) };
