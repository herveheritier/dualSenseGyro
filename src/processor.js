/**
 * Traitement d'un flux de rapports DualSense sans transport imposé.
 *
 * Cette brique transforme les trames brutes en état enrichi :
 * - valeurs gyroscope / accéléromètre calibrées ;
 * - correction du biais gyro par recentrage (moyenne sur N échantillons) ;
 * - pas de temps calculé depuis l'horloge du capteur (ticks de 1/3 µs) ;
 * - orientation intégrée (quaternion) prête pour WebGL.
 *
 * Elle est utilisable avec WebHID (via DualSenseController), un flux simulé,
 * un Web Worker ou tout autre transport.
 */

import { SENSOR_TICKS_PER_SECOND } from './constants.js';
import { MotionTracker } from './motion.js';
import { createNominalCalibration, parseInputReport } from './report.js';

const DEG_TO_RAD = Math.PI / 180;

function nowMilliseconds() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export class DualSenseProcessor {
  /**
   * @param {object} [options]
   * @param {ReturnType<typeof createNominalCalibration>} [options.calibration]
   * @param {number} [options.maxStepSeconds=0.1] pas de temps maximal (anti-saut)
   */
  constructor(options = {}) {
    this._calibration = options.calibration ?? createNominalCalibration();
    this._maxStepSeconds = isFiniteNumber(options.maxStepSeconds)
      ? Math.max(0.001, options.maxStepSeconds)
      : 0.1;
    this._motion = new MotionTracker();
    this._gyroBias = { x: 0, y: 0, z: 0 };
    this._gyroCalibration = null;
    this._prevTicks = null;
    this._prevNow = null;
  }

  get calibration() {
    return this._calibration;
  }

  get motion() {
    return this._motion;
  }

  /** Progression du recentrage entre 0 et 1, ou null si aucun recentrage. */
  get calibrationProgress() {
    if (!this._gyroCalibration) return null;
    return Math.min(1, this._gyroCalibration.count / this._gyroCalibration.target);
  }

  get isCalibrating() {
    return this._gyroCalibration !== null;
  }

  /** Remplace la calibration usine (sans réinitialiser l'orientation). */
  setCalibration(calibration) {
    this._calibration = calibration ?? createNominalCalibration();
    return this;
  }

  /**
   * Réinitialise l'orientation, le biais gyro, le recentrage et la base de temps.
   * À appeler à chaque nouvelle connexion ou après une coupure.
   */
  resetMotion() {
    this._motion.reset();
    this._gyroBias = { x: 0, y: 0, z: 0 };
    this._gyroCalibration = null;
    this._prevTicks = null;
    this._prevNow = null;
    return this;
  }

  /**
   * Recentre la manette : remet l'orientation à l'identité et mesure le biais
   * gyro sur les `samples` prochains rapports. Maintenir la manette immobile
   * pendant cette mesure. Avec `samples = 0`, le biais est simplement remis à zéro.
   *
   * @param {number} [samples=60]
   */
  recenter(samples = 60) {
    this.resetMotion();
    if (isFiniteNumber(samples) && samples > 0) {
      this._gyroCalibration = {
        target: Math.max(1, Math.floor(samples)),
        count: 0,
        sumX: 0,
        sumY: 0,
        sumZ: 0,
      };
    }
    return this;
  }

  /**
   * Traite un rapport d'entrée.
   *
   * @param {number} reportId
   * @param {ArrayLike<number>} data données SANS l'octet de report ID
   * @param {number} [nowMs] horaire d'arrivée en ms (repli si l'horloge capteur saute)
   * @returns {object|null} état enrichi (`orientation`, `motion.dt`), ou null si trame ignorée
   */
  process(reportId, data, nowMs) {
    const state = parseInputReport(reportId, data, { calibration: this._calibration });
    if (state === null) return null;
    if (!state.motion) return state;

    const rawGyro = state.motion.gyro;
    const session = this._gyroCalibration;

    if (session) {
      session.sumX += rawGyro.x;
      session.sumY += rawGyro.y;
      session.sumZ += rawGyro.z;
      session.count += 1;
      this._gyroBias = {
        x: session.sumX / session.count,
        y: session.sumY / session.count,
        z: session.sumZ / session.count,
      };
      if (session.count >= session.target) {
        this._gyroCalibration = null;
      }
    }

    const correctedGyro = {
      x: rawGyro.x - this._gyroBias.x,
      y: rawGyro.y - this._gyroBias.y,
      z: rawGyro.z - this._gyroBias.z,
    };
    state.motion.gyro = correctedGyro;

    // Pas de temps : horloge capteur d'abord, horaire d'arrivée en repli.
    const arrival = isFiniteNumber(nowMs) ? nowMs : nowMilliseconds();
    let dt = 0;
    let usedSensorClock = false;
    const ticks = state.motion.timestampTicks;

    if (this._prevTicks !== null) {
      const deltaTicks = (ticks - this._prevTicks) >>> 0;
      if (deltaTicks > 0 && deltaTicks <= SENSOR_TICKS_PER_SECOND * this._maxStepSeconds) {
        dt = deltaTicks / SENSOR_TICKS_PER_SECOND;
        usedSensorClock = true;
      }
    }
    this._prevTicks = ticks;

    if (!usedSensorClock && this._prevNow !== null) {
      const elapsed = (arrival - this._prevNow) / 1000;
      if (elapsed > 0) dt = Math.min(elapsed, this._maxStepSeconds);
    }
    // Toujours mémorisé : si l'horloge capteur saute, le repli horaire repart
    // du dernier rapport reçu, même si les rapports précédents étaient cadencés.
    this._prevNow = arrival;

    // Pendant la mesure du biais, on n'intègre pas : l'orientation reste stable.
    if (!this._gyroCalibration && dt > 0) {
      this._motion.update(
        {
          x: correctedGyro.x * DEG_TO_RAD,
          y: correctedGyro.y * DEG_TO_RAD,
          z: correctedGyro.z * DEG_TO_RAD,
        },
        dt,
      );
    }

    state.motion.dt = dt;
    state.orientation = this._motion.quaternion;
    return state;
  }
}
