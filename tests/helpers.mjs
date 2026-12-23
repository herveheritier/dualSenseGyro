/**
 * Utilitaires partagés par les tests : écriture de champs et construction de
 * trames Bluetooth / calibration valides. Aucune dépendance.
 */

import {
  BLUETOOTH_INPUT_CRC_SEED,
  REPORT_ID,
  crc32,
  createNeutralInputData,
} from '../src/index.js';

export { createNeutralInputData };

export function writeInt16(bytes, offset, value) {
  const v = value & 0xffff;
  bytes[offset] = v & 0xff;
  bytes[offset + 1] = (v >>> 8) & 0xff;
}

export function writeUint32(bytes, offset, value) {
  const v = value >>> 0;
  bytes[offset] = v & 0xff;
  bytes[offset + 1] = (v >>> 8) & 0xff;
  bytes[offset + 2] = (v >>> 16) & 0xff;
  bytes[offset + 3] = (v >>> 24) & 0xff;
}

export function writeTouchPoint(bytes, offset, { active = true, id = 0, x = 0, y = 0 } = {}) {
  if (!active) {
    bytes[offset] = 0x80;
    bytes.fill(0, offset + 1, offset + 4);
    return;
  }
  bytes[offset] = id & 0x7f;
  bytes[offset + 1] = x & 0xff;
  bytes[offset + 2] = ((x >> 8) & 0x0f) | ((y & 0x0f) << 4);
  bytes[offset + 3] = (y >> 4) & 0xff;
}

/**
 * Construit les données d'un rapport Bluetooth complet 0x31 (77 octets, sans
 * l'identifiant) à partir des 63 octets de payload USB.
 */
export function buildBluetoothData(usbData, { header = 0, corruptCrc = false } = {}) {
  const data = new Uint8Array(77);
  data[0] = header;
  data.set(usbData, 1);
  const crcInput = new Uint8Array(74);
  crcInput[0] = REPORT_ID.BLUETOOTH_INPUT;
  crcInput.set(data.subarray(0, 73), 1);
  const crc = crc32(crcInput, BLUETOOTH_INPUT_CRC_SEED);
  writeUint32(data, 73, corruptCrc ? crc ^ 0xffffffff : crc);
  return data;
}

/** Construit un feature report de calibration complet (41 octets, ID 0x05 compris). */
export function buildCalibrationReport(overrides = {}) {
  const {
    gyroBias = [0, 0, 0],
    gyroPlus = [100, 200, 300],
    gyroMinus = [-100, -200, -300],
    speedPlus = 1000,
    speedMinus = 1000,
    accelPlus = [8192, 8192, 8192],
    accelMinus = [-8192, -8192, -8192],
  } = overrides;

  const report = new Uint8Array(41);
  report[0] = REPORT_ID.CALIBRATION_FEATURE;
  for (let axis = 0; axis < 3; axis += 1) {
    writeInt16(report, 1 + axis * 2, gyroBias[axis]);
    writeInt16(report, 7 + axis * 4, gyroPlus[axis]);
    writeInt16(report, 9 + axis * 4, gyroMinus[axis]);
    writeInt16(report, 23 + axis * 4, accelPlus[axis]);
    writeInt16(report, 25 + axis * 4, accelMinus[axis]);
  }
  writeInt16(report, 19, speedPlus);
  writeInt16(report, 21, speedMinus);
  return report;
}
