/**
 * Connexion WebHID à une manette DualSense / DualSense Edge.
 * Aucune bibliothèque externe : uniquement l'API navigateur navigator.hid.
 */

import {
  CALIBRATION_FEATURE_DATA_LENGTH,
  DUALSHENSE_HID_FILTERS,
  DUALSENSE_EDGE_PRODUCT_ID,
  DUALSENSE_PRODUCT_ID,
  REPORT_ID,
  SONY_VENDOR_ID,
} from './constants.js';
import { DualSenseProcessor } from './processor.js';
import { createNominalCalibration, parseCalibrationReport } from './report.js';

/** Vrai si le navigateur expose WebHID. */
export function isWebHidSupported() {
  return typeof navigator !== 'undefined' && Boolean(navigator.hid);
}

/** Vrai si l'objet ressemble à une DualSense ou DualSense Edge. */
export function isDualSenseDevice(device) {
  if (!device) return false;
  const isSony = device.vendorId === SONY_VENDOR_ID;
  const isModel =
    device.productId === DUALSENSE_PRODUCT_ID || device.productId === DUALSENSE_EDGE_PRODUCT_ID;
  return isSony && isModel;
}

/**
 * Ouvre le sélecteur WebHID. À appeler depuis un clic (geste utilisateur).
 * @returns {Promise<HIDDevice|null>} null si l'utilisateur annule
 */
export async function requestDualSenseDevice() {
  if (!isWebHidSupported()) {
    const error = new Error(
      "WebHID n'est pas disponible. Utilisez Chrome, Edge ou Opera sur ordinateur, en HTTPS ou sur localhost.",
    );
    error.name = 'NotSupportedError';
    throw error;
  }
  const selected = await navigator.hid.requestDevice({ filters: DUALSHENSE_HID_FILTERS });
  return selected.find(isDualSenseDevice) ?? selected[0] ?? null;
}

/** Liste les manettes déjà autorisées pour cette origine. */
export async function getGrantedDualSenseDevices() {
  if (!isWebHidSupported()) return [];
  const devices = await navigator.hid.getDevices();
  return devices.filter(isDualSenseDevice);
}

function extractFeatureData(view) {
  // WebHID renvoie normalement 41 octets, ID 0x05 compris. On tolère aussi
  // un DataView sans l'octet d'identifiant (40 octets).
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  if (bytes.length > CALIBRATION_FEATURE_DATA_LENGTH && bytes[0] === REPORT_ID.CALIBRATION_FEATURE) {
    return bytes.subarray(1);
  }
  return bytes;
}

/**
 * Manette DualSense connectée par WebHID.
 *
 * Événements émis (CustomEvent) :
 * - `state`      : detail = état complet analysé (voir parseInputReport)
 * - `connect`    : detail = { device, calibration }
 * - `disconnect` : detail = { device }
 * - `inputerror` : detail = { error, reportId } pour une trame refusée
 *
 * @example
 * const controller = new DualSenseController();
 * controller.addEventListener('state', (event) => {
 *   const { motion, orientation } = event.detail;
 *   // motion.gyro en °/s, motion.accel en g, orientation = quaternion
 * });
 * await controller.open(await requestDualSenseDevice());
 */
export class DualSenseController extends EventTarget {
  constructor(options = {}) {
    super();
    this._processor = new DualSenseProcessor(options);
    this._device = null;
    this._state = null;
    this._calibrationError = null;

    this._onInputReport = (event) => this._handleInputReport(event);
    this._onHidDisconnect = (event) => this._handleHidDisconnect(event);
  }

  get connected() {
    return this._device !== null;
  }

  get device() {
    return this._device;
  }

  get state() {
    return this._state;
  }

  /** Brique de traitement : calibration, orientation, recentrage. */
  get processor() {
    return this._processor;
  }

  get calibration() {
    return this._processor.calibration;
  }

  /** 'device' si le feature report 0x05 a été lu, sinon 'nominal'. */
  get calibrationSource() {
    return this._processor.calibration.source;
  }

  /** Erreur éventuelle lors de la lecture de la calibration (sinon null). */
  get calibrationError() {
    return this._calibrationError;
  }

  get name() {
    return this._device?.productName ?? null;
  }

  /** 'usb', 'bluetooth' ou 'bluetooth-lite' d'après le dernier rapport. */
  get transport() {
    return this._state?.transport ?? null;
  }

  /**
   * Ouvre une manette et commence la lecture.
   * La calibration usine (0x05) est lue si possible ; sinon l'échelle nominale
   * est utilisée et `calibrationError` contient la cause.
   *
   * @param {HIDDevice} device
   * @returns {Promise<DualSenseController>}
   */
  async open(device) {
    if (!isDualSenseDevice(device)) {
      throw new TypeError(
        'Périphérique refusé : DualSense (054c:0ce6) ou DualSense Edge (054c:0df2) attendue.',
      );
    }
    if (this._device) await this.close();

    if (!device.opened) await device.open();

    let calibration = createNominalCalibration();
    this._calibrationError = null;
    try {
      const view = await device.getFeatureReport(
        REPORT_ID.CALIBRATION_FEATURE,
        CALIBRATION_FEATURE_DATA_LENGTH + 1,
      );
      calibration = parseCalibrationReport(
        REPORT_ID.CALIBRATION_FEATURE,
        extractFeatureData(view),
      );
    } catch (error) {
      this._calibrationError = error;
    }

    this._processor.setCalibration(calibration);
    this._processor.resetMotion();
    this._state = null;
    this._device = device;

    device.addEventListener('inputreport', this._onInputReport);
    if (typeof navigator !== 'undefined' && navigator.hid) {
      navigator.hid.addEventListener('disconnect', this._onHidDisconnect);
    }

    this._emit('connect', { device, calibration });
    return this;
  }

  /** Ferme la manette et retire les écouteurs. */
  async close() {
    const device = this._device;
    if (!device) return;
    this._detach(device);
    if (device.opened) {
      try {
        await device.close();
      } catch {
        // La manette a déjà été retirée : rien de plus à faire.
      }
    }
  }

  /** Recentre l'orientation et mesure le biais gyro sur `samples` rapports. */
  recenter(samples = 60) {
    this._processor.recenter(samples);
  }

  /** Remet l'orientation et le biais gyro à zéro. */
  resetMotion() {
    this._processor.resetMotion();
  }

  _handleInputReport(event) {
    if (!this._device || event.device !== this._device) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let state;
    try {
      state = this._processor.process(event.reportId, event.data, now);
    } catch (error) {
      this._emit('inputerror', { error, reportId: event.reportId });
      return;
    }
    if (state === null) return;
    this._state = state;
    this._emit('state', state);
  }

  _handleHidDisconnect(event) {
    if (!this._device || event.device !== this._device) return;
    this._detach(event.device);
  }

  _detach(device) {
    device.removeEventListener('inputreport', this._onInputReport);
    if (typeof navigator !== 'undefined' && navigator.hid) {
      navigator.hid.removeEventListener('disconnect', this._onHidDisconnect);
    }
    this._device = null;
    this._state = null;
    this._emit('disconnect', { device });
  }

  _emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}
