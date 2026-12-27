/**
 * Frame-locked 60/120fps Real-time GPS Engine & Route/Loop Simulator.
 * Uses requestAnimationFrame + O(log N) indexed path sampling + shortest-arc
 * heading interpolation for zero-stutter navigation and real GPS glide.
 */

import {
  computeBearing,
  haversineDistance,
  lerpAngle,
  buildIndexedPath,
  sampleIndexedPath,
} from './geo.js';

const DEFAULT_SIM_LOOP = [
  { lat: 14.5563, lng: 121.0218 }, // Ayala & Paseo
  { lat: 14.5542, lng: 121.0245 }, // Ayala & Makati Ave
  { lat: 14.5521, lng: 121.0264 }, // Ayala & Glorietta
  { lat: 14.5504, lng: 121.0241 }, // Arnaiz & Makati Ave
  { lat: 14.5515, lng: 121.0216 }, // Greenbelt South
  { lat: 14.5535, lng: 121.0203 }, // Greenbelt NW
  { lat: 14.5554, lng: 121.0191 }, // Dela Rosa & Legaspi
  { lat: 14.5563, lng: 121.0218 }, // Back to Ayala & Paseo
];

export class GPSEngine {
  constructor({ onPosition, onStatus }) {
    this._onPosition = onPosition;
    this._onStatus = onStatus;

    this._watchId = null;
    this._rafId = null;
    this._glideRafId = null;

    this._simActive = false;
    this._simIndexed = null;
    this._simLoop = true;
    this._simDistance = 0;
    this._simSpeedKmh = 36;
    this._smoothHeading = 0;

    // Reusable fix object to minimize per-frame GC allocation
    this._frameFix = {
      lat: 0,
      lng: 0,
      accuracy: 8,
      altitude: 24,
      heading: 0,
      speedMps: 0,
      speedKmh: 0,
      timestamp: 0,
      simulated: true,
      isFrameUpdate: true,
    };

    this.lastFix = null;
    this.status = 'idle';
  }

  isSimulating() {
    return this._simActive;
  }

  getSpeedKmh() {
    return this._simSpeedKmh;
  }

  setSimSpeedKmh(kmh) {
    this._simSpeedKmh = Math.max(4, Math.min(120, kmh));
  }

  /**
   * Start real hardware GPS tracking with smooth 60fps glide interpolation between 1Hz fixes.
   */
  startRealGPS() {
    this.stopSimulation();

    if (!('geolocation' in navigator)) {
      this._emitStatus('unavailable', 'Geolocation not supported in this browser');
      return;
    }

    if (this._watchId !== null) return;
    this._emitStatus('searching', 'Acquiring GPS satellites...');

    this._watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy, altitude, heading, speed } = pos.coords;
        let computedHeading = Number.isFinite(heading) ? heading : null;
        let computedSpeed = Number.isFinite(speed) && speed >= 0 ? speed : 0;

        if (this.lastFix && !this.lastFix.simulated) {
          const dt = (pos.timestamp - this.lastFix.timestamp) / 1000;
          const dist = haversineDistance(this.lastFix, { lat: latitude, lng: longitude });
          if (computedHeading === null && dist > 3) {
            computedHeading = computeBearing(this.lastFix, { lat: latitude, lng: longitude });
          }
          if (computedSpeed === 0 && dt > 0.5 && dist > 2 && dist < 200) {
            computedSpeed = dist / dt;
          }
        }

        const targetFix = {
          lat: latitude,
          lng: longitude,
          accuracy: accuracy || 15,
          altitude: Number.isFinite(altitude) ? altitude : null,
          heading: computedHeading ?? this.lastFix?.heading ?? 0,
          speedMps: computedSpeed,
          speedKmh: computedSpeed * 3.6,
          timestamp: pos.timestamp || Date.now(),
          simulated: false,
          isFrameUpdate: false,
        };

        this._emitStatus('locked', `GPS locked (±${Math.round(targetFix.accuracy)} m)`);

        // Smoothly glide from previous real fix if within 150m
        if (this.lastFix && !this.lastFix.simulated && haversineDistance(this.lastFix, targetFix) < 150) {
          this._startRealFixGlide(this.lastFix, targetFix);
        } else {
          this.lastFix = targetFix;
          this._smoothHeading = targetFix.heading;
          this._onPosition?.(targetFix);
        }
      },
      (err) => {
        if (err.code === 1) {
          this._emitStatus('denied', 'Location permission denied — use GPS Simulator to test');
        } else {
          this._emitStatus('unavailable', 'GPS signal unavailable — tap Simulate GPS to test');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1500,
        timeout: 12000,
      }
    );
  }

  _startRealFixGlide(fromFix, toFix) {
    this._cancelGlide();
    const startTime = performance.now();
    const DURATION_MS = 650;

    const step = (now) => {
      const rawT = Math.min(1, (now - startTime) / DURATION_MS);
      // Smooth ease-out quad
      const t = 1 - (1 - rawT) * (1 - rawT);
      const fix = {
        ...toFix,
        lat: fromFix.lat + (toFix.lat - fromFix.lat) * t,
        lng: fromFix.lng + (toFix.lng - fromFix.lng) * t,
        heading: lerpAngle(fromFix.heading, toFix.heading, t),
        isFrameUpdate: rawT < 1,
      };
      this.lastFix = fix;
      this._onPosition?.(fix);

      if (rawT < 1) {
        this._glideRafId = requestAnimationFrame(step);
      } else {
        this._glideRafId = null;
      }
    };

    this._glideRafId = requestAnimationFrame(step);
  }

  _cancelGlide() {
    if (this._glideRafId !== null) {
      cancelAnimationFrame(this._glideRafId);
      this._glideRafId = null;
    }
  }

  stopRealGPS() {
    this._cancelGlide();
    if (this._watchId !== null) {
      navigator.geolocation.clearWatch(this._watchId);
      this._watchId = null;
    }
  }

  /**
   * Frame-locked requestAnimationFrame GPS simulator with smooth heading & O(log N) path lookup.
   */
  startSimulation({ path = null, speedKmh = 36, loop = true, onFinish = null } = {}) {
    this.stopRealGPS();
    this.stopSimulation();

    const coords = path && path.length >= 2 ? path : DEFAULT_SIM_LOOP;
    this._simIndexed = buildIndexedPath(coords);
    this._simActive = true;
    this._simLoop = loop;
    this._simSpeedKmh = speedKmh;
    this._simDistance = 0;

    const first = sampleIndexedPath(this._simIndexed, 0);
    this._smoothHeading = first ? first.bearing : 0;

    this._emitStatus('simulated', `GPS Simulator · ${Math.round(this._simSpeedKmh)} km/h`);

    let lastNow = performance.now();

    const frame = (now) => {
      if (!this._simActive) return;

      // Cap dt at 100ms so switching browser tabs never causes a giant teleport jump
      const dtSec = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;

      const speedMps = this._simSpeedKmh / 3.6;
      this._simDistance += speedMps * dtSec;

      const totalLen = this._simIndexed.totalLength;
      if (this._simDistance >= totalLen && this._simLoop && totalLen > 0) {
        this._simDistance %= totalLen;
      }

      const pt = sampleIndexedPath(this._simIndexed, this._simDistance);
      if (!pt) return;

      // Frame-rate-independent exponential smoothing for silky heading rotation around corners
      const turnBlend = 1 - Math.exp(-11 * Math.max(0.016, dtSec));
      this._smoothHeading = lerpAngle(this._smoothHeading, pt.bearing, turnBlend);

      const fix = this._frameFix;
      fix.lat = pt.lat;
      fix.lng = pt.lng;
      fix.accuracy = 7;
      fix.altitude = 24;
      fix.heading = this._smoothHeading;
      fix.speedMps = speedMps;
      fix.speedKmh = this._simSpeedKmh;
      fix.timestamp = Date.now();
      fix.simulated = true;
      fix.isFrameUpdate = true;

      this.lastFix = fix;
      this._onPosition?.(fix);

      if (pt.finished && !this._simLoop) {
        this.stopSimulation();
        onFinish?.();
        return;
      }

      this._rafId = requestAnimationFrame(frame);
    };

    this._rafId = requestAnimationFrame(frame);
  }

  stopSimulation() {
    const wasSimulating = this._simActive;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    this._simActive = false;
    if (wasSimulating && this.lastFix) {
      const stoppedFix = {
        ...this.lastFix,
        speedMps: 0,
        speedKmh: 0,
        timestamp: Date.now(),
        isFrameUpdate: false,
      };
      this.lastFix = stoppedFix;
      this._emitStatus('idle', 'GPS standby');
      this._onPosition?.(stoppedFix);
    }
  }

  setManualFix(lat, lng) {
    const fix = {
      lat,
      lng,
      accuracy: 12,
      altitude: 22,
      heading: this.lastFix?.heading ?? 0,
      speedMps: 0,
      speedKmh: 0,
      timestamp: Date.now(),
      simulated: true,
      isFrameUpdate: false,
    };
    this.lastFix = fix;
    this._smoothHeading = fix.heading;
    this._onPosition?.(fix);
    return fix;
  }

  _emitStatus(status, message) {
    this.status = status;
    this._onStatus?.(status, message);
  }
}
