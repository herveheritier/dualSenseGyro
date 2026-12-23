/**
 * Analyse pure des rapports HID DualSense.
 *
 * Convention :
 *
 * - `parseInputReport(reportId, data)` reçoit exactement ce que WebHID fournit
 *   dans InputReportEvent : l'identifiant du rapport séparément, et ses données
 *   SANS l'octet d'identifiant.
 * - `parseCalibrationReport(reportId, data)` suit la même convention.
 * - `parseFullInputReport(bytes)` accepte une trame complète, identifiant compris.
 *
 * Aucune dépendance, aucune allocation superflue : la fonction est utilisable à
 * 250 Hz ou plus dans une boucle WebGL.
 */

import {
  ACCEL_NOMINAL_G_PER_COUNT,
  BLUETOOTH_INPUT_CRC_SEED,
  BLUETOOTH_INPUT_DATA_LENGTH,
  BLUETOOTH_LITE_INPUT_DATA_LENGTH,
  GYRO_NOMINAL_DPS_PER_COUNT,
  REPORT_ID,
  TOUCHPAD_HEIGHT,
  TOUCHPAD_WIDTH,
  USB_INPUT_DATA_LENGTH,
} from './constants.js';

export class DualSenseReportError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DualSenseReportError';
    this.code = code;
  }
}

/* -------------------------------------------------------------------------- */
/* CRC32                                                                      */
/* -------------------------------------------------------------------------- */

function crc32Update(crc, byte) {
  crc ^= byte;
  for (let i = 0; i < 8; i += 1) {
    crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return crc >>> 0;
}

/**
 * CRC32 réfléchi (polynôme 0xEDB88320, init et XOR final 0xFFFFFFFF), identique
 * à zlib. `seed` est un octet optionnel placé avant les données.
 *
 * @param {ArrayLike<number>} bytes
 * @param {number|null} [seed]
 * @returns {number} CRC non signé 32 bits
 */
export function crc32(bytes, seed = null) {
  let crc = 0xffffffff;
  if (seed !== null) crc = crc32Update(crc, seed & 0xff);
  for (let i = 0; i < bytes.length; i += 1) {
    crc = crc32Update(crc, bytes[i]);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/* -------------------------------------------------------------------------- */
/* Utilitaires de lecture                                                     */
/* -------------------------------------------------------------------------- */

function asBytes(data, name = 'data') {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (Array.isArray(data)) return Uint8Array.from(data);
  throw new TypeError(`${name} doit être un tableau d'octets (Uint8Array, DataView, ArrayBuffer ou Array).`);
}

function readInt16(bytes, offset) {
  const value = bytes[offset] | (bytes[offset + 1] << 8);
  return value & 0x8000 ? value - 0x10000 : value;
}

function readUint32(bytes, offset) {
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/* -------------------------------------------------------------------------- */
/* Calibration                                                                */
/* -------------------------------------------------------------------------- */

/** Calibration de repli : mêmes valeurs que le pilote Linux si 0x05 est illisible. */
export function createNominalCalibration() {
  return {
    source: 'nominal',
    gyro: {
      speed2x: null,
      // Les échelles sont en °/s par count brut.
      axes: [0, 1, 2].map(() => ({ rawBias: 0, scaleDps: GYRO_NOMINAL_DPS_PER_COUNT })),
    },
    accel: {
      // Les échelles sont en g par count brut.
      axes: [0, 1, 2].map(() => ({ bias: 0, scaleG: ACCEL_NOMINAL_G_PER_COUNT })),
    },
  };
}

/**
 * Analyse le feature report 0x05 (calibration usine).
 * Les formules reprennent hid-playstation.c (Linux) :
 * - gyro : °/s = raw × (speed_plus + speed_minus) / (|plus − bias| + |minus − bias|)
 * - accel : g = (raw − (plus − range/2)) × 2 / range, avec range = plus − minus
 * Un axe incohérent (dénominateur nul) retombe sur l'échelle nominale.
 *
 * @param {number} reportId doit valoir 0x05
 * @param {ArrayLike<number>} data données SANS l'octet de report ID (40 octets)
 * @returns {ReturnType<typeof createNominalCalibration>}
 */
export function parseCalibrationReport(reportId, data) {
  if (reportId !== REPORT_ID.CALIBRATION_FEATURE) {
    throw new DualSenseReportError(
      'UNSUPPORTED_REPORT',
      `Rapport de calibration attendu 0x05, reçu 0x${Number(reportId).toString(16)}.`,
    );
  }
  const bytes = asBytes(data);
  // Les champs utiles occupent les octets 0..33 ; les suivants sont réservés
  // (et contiennent le CRC en Bluetooth).
  const minimumLength = 34;
  if (bytes.length < minimumLength) {
    throw new DualSenseReportError(
      'TOO_SHORT',
      `Rapport de calibration trop court : ${bytes.length} octets (${minimumLength} minimum).`,
    );
  }

  const gyroBias = [readInt16(bytes, 0), readInt16(bytes, 2), readInt16(bytes, 4)];
  const gyroPlus = [readInt16(bytes, 6), readInt16(bytes, 10), readInt16(bytes, 14)];
  const gyroMinus = [readInt16(bytes, 8), readInt16(bytes, 12), readInt16(bytes, 16)];
  const gyroSpeedPlus = readInt16(bytes, 18);
  const gyroSpeedMinus = readInt16(bytes, 20);
  const speed2x = gyroSpeedPlus + gyroSpeedMinus;

  const gyroAxes = [0, 1, 2].map((axis) => {
    const bias = gyroBias[axis];
    const plus = gyroPlus[axis];
    const minus = gyroMinus[axis];
    const denominator = Math.abs(plus - bias) + Math.abs(minus - bias);
    const valid = denominator > 0 && speed2x > 0;
    return {
      rawBias: bias,
      plus,
      minus,
      // Comme dans le pilote Linux, le biais gyro n'est pas retranché ici :
      // la largeur |plus − bias| + |minus − bias| compense déjà ce décalage.
      scaleDps: valid ? speed2x / denominator : GYRO_NOMINAL_DPS_PER_COUNT,
    };
  });

  const accelPlus = [readInt16(bytes, 22), readInt16(bytes, 26), readInt16(bytes, 30)];
  const accelMinus = [readInt16(bytes, 24), readInt16(bytes, 28), readInt16(bytes, 32)];
  const accelAxes = [0, 1, 2].map((axis) => {
    const plus = accelPlus[axis];
    const minus = accelMinus[axis];
    const range = plus - minus;
    if (range > 0) {
      return { bias: plus - range / 2, plus, minus, scaleG: 2 / range };
    }
    return { bias: 0, plus, minus, scaleG: ACCEL_NOMINAL_G_PER_COUNT };
  });

  return {
    source: 'device',
    gyro: { speed2x, axes: gyroAxes },
    accel: { axes: accelAxes },
  };
}

/* -------------------------------------------------------------------------- */
/* Décodage des entrées                                                       */
/* -------------------------------------------------------------------------- */

// Sens du chapeau (d-pad) : 0 = haut, puis sens horaire, 8 = relâché.
const HAT_DIRECTIONS = [
  { up: true, right: false, down: false, left: false },
  { up: true, right: true, down: false, left: false },
  { up: false, right: true, down: false, left: false },
  { up: false, right: true, down: true, left: false },
  { up: false, right: false, down: true, left: false },
  { up: false, right: false, down: true, left: true },
  { up: false, right: false, down: false, left: true },
  { up: true, right: false, down: false, left: true },
];
const HAT_NEUTRAL = { up: false, right: false, down: false, left: false };

function decodeButtons(buttons0, buttons1, buttons2) {
  const hat = HAT_DIRECTIONS[buttons0 & 0x0f] ?? HAT_NEUTRAL;
  return {
    // Croix directionnelle
    up: hat.up,
    right: hat.right,
    down: hat.down,
    left: hat.left,
    // Boutons de visage
    square: (buttons0 & 0x10) !== 0,
    cross: (buttons0 & 0x20) !== 0,
    circle: (buttons0 & 0x40) !== 0,
    triangle: (buttons0 & 0x80) !== 0,
    // Épaules, gâchettes numériques, partage et sticks
    l1: (buttons1 & 0x01) !== 0,
    r1: (buttons1 & 0x02) !== 0,
    l2: (buttons1 & 0x04) !== 0,
    r2: (buttons1 & 0x08) !== 0,
    create: (buttons1 & 0x10) !== 0,
    options: (buttons1 & 0x20) !== 0,
    l3: (buttons1 & 0x40) !== 0,
    r3: (buttons1 & 0x80) !== 0,
    // Système
    ps: (buttons2 & 0x01) !== 0,
    touchpad: (buttons2 & 0x02) !== 0,
    mute: (buttons2 & 0x04) !== 0,
    // Boutons supplémentaires DualSense Edge
    fnLeft: (buttons2 & 0x10) !== 0,
    fnRight: (buttons2 & 0x20) !== 0,
    paddleLeft: (buttons2 & 0x40) !== 0,
    paddleRight: (buttons2 & 0x80) !== 0,
  };
}

function decodeSticks(leftX, leftY, rightX, rightY) {
  // 128 = repos. X vers la droite, Y vers le haut (inversé par rapport au rapport).
  return {
    left: {
      x: clamp((leftX - 128) / 127, -1, 1),
      y: clamp((128 - leftY) / 127, -1, 1),
      rawX: leftX,
      rawY: leftY,
    },
    right: {
      x: clamp((rightX - 128) / 127, -1, 1),
      y: clamp((128 - rightY) / 127, -1, 1),
      rawX: rightX,
      rawY: rightY,
    },
  };
}

function decodeTriggers(leftRaw, rightRaw, buttons) {
  return {
    left: { raw: leftRaw, value: leftRaw / 255, pressed: buttons.l2 },
    right: { raw: rightRaw, value: rightRaw / 255, pressed: buttons.r2 },
  };
}

function decodeTouchPoint(bytes, offset) {
  const contact = bytes[offset];
  const active = (contact & 0x80) === 0;
  const id = contact & 0x7f;
  if (!active) {
    return { active: false, id, x: null, y: null, u: null, v: null };
  }
  const x = bytes[offset + 1] | ((bytes[offset + 2] & 0x0f) << 8);
  const y = (bytes[offset + 2] >> 4) | (bytes[offset + 3] << 4);
  return {
    active: true,
    id,
    x,
    y,
    u: x / TOUCHPAD_WIDTH,
    v: y / TOUCHPAD_HEIGHT,
  };
}

function decodeBattery(statusByte) {
  const level = statusByte & 0x0f;
  const state = statusByte >> 4;
  let status = 'unknown';
  let capacity = null;

  if (state === 0) {
    status = 'discharging';
    capacity = Math.min(level * 10 + 5, 100);
  } else if (state === 1) {
    status = 'charging';
    capacity = Math.min(level * 10 + 5, 100);
  } else if (state === 2) {
    status = 'full';
    capacity = 100;
  } else if (state === 0xa || state === 0xb || state === 0xf) {
    status = 'error';
    capacity = 0;
  }

  return {
    raw: statusByte,
    level,
    state,
    status,
    capacity,
    charging: state === 1,
    full: state === 2,
  };
}

function decodeAudioStatus(statusByte) {
  return {
    headphones: (statusByte & 0x01) !== 0,
    microphone: (statusByte & 0x02) !== 0,
    muted: (statusByte & 0x04) !== 0,
  };
}

function resolveCalibration(calibration) {
  const valid =
    calibration &&
    Array.isArray(calibration.gyro?.axes) &&
    calibration.gyro.axes.length === 3 &&
    Array.isArray(calibration.accel?.axes) &&
    calibration.accel.axes.length === 3;
  return valid ? calibration : createNominalCalibration();
}

function decodeFullInputReport(bytes, base, transport, reportId, calibration) {
  const b0 = bytes[base + 7];
  const b1 = bytes[base + 8];
  const b2 = bytes[base + 9];
  const buttons = decodeButtons(b0, b1, b2);
  const leftRaw = bytes[base + 4];
  const rightRaw = bytes[base + 5];

  const gyroRaw = {
    x: readInt16(bytes, base + 15),
    y: readInt16(bytes, base + 17),
    z: readInt16(bytes, base + 19),
  };
  const accelRaw = {
    x: readInt16(bytes, base + 21),
    y: readInt16(bytes, base + 23),
    z: readInt16(bytes, base + 25),
  };

  const gyroAxis = calibration.gyro.axes;
  const accelAxis = calibration.accel.axes;
  const timestampTicks = readUint32(bytes, base + 27);

  const gyro = {
    x: gyroRaw.x * gyroAxis[0].scaleDps,
    y: gyroRaw.y * gyroAxis[1].scaleDps,
    z: gyroRaw.z * gyroAxis[2].scaleDps,
  };
  const accel = {
    x: (accelRaw.x - accelAxis[0].bias) * accelAxis[0].scaleG,
    y: (accelRaw.y - accelAxis[1].bias) * accelAxis[1].scaleG,
    z: (accelRaw.z - accelAxis[2].bias) * accelAxis[2].scaleG,
  };

  return {
    transport,
    reportId,
    sequence: bytes[base + 6],
    buttons,
    sticks: decodeSticks(
      bytes[base + 0],
      bytes[base + 1],
      bytes[base + 2],
      bytes[base + 3],
    ),
    triggers: decodeTriggers(leftRaw, rightRaw, buttons),
    touchpad: {
      points: [decodeTouchPoint(bytes, base + 32), decodeTouchPoint(bytes, base + 36)],
      timestamp: bytes[base + 40],
    },
    motion: {
      gyroRaw,
      accelRaw,
      /** Vitesses angulaires en °/s (axes : x = tangage, y = lacet, z = roulis). */
      gyro,
      /** Accélération en g. */
      accel,
      /** Horloge capteur brute, en ticks de 1/3 µs. */
      timestampTicks,
      timestampUs: timestampTicks / 3,
    },
    battery: decodeBattery(bytes[base + 52]),
    audio: decodeAudioStatus(bytes[base + 53]),
  };
}

function decodeLiteInputReport(bytes, reportId) {
  // Rapport Bluetooth réduit (ID 0x01, 9 octets) : pas de capteurs ni de batterie.
  const buttons = decodeButtons(bytes[4], bytes[5], bytes[6] & 0x03);
  const leftRaw = bytes[7];
  const rightRaw = bytes[8];
  return {
    transport: 'bluetooth-lite',
    reportId,
    sequence: null,
    buttons,
    sticks: decodeSticks(bytes[0], bytes[1], bytes[2], bytes[3]),
    triggers: decodeTriggers(leftRaw, rightRaw, buttons),
    touchpad: null,
    motion: null,
    battery: null,
    audio: null,
  };
}

/**
 * Analyse un rapport d'entrée DualSense.
 *
 * @param {number} reportId 0x01 (USB ou Bluetooth réduit) ou 0x31 (Bluetooth complet)
 * @param {ArrayLike<number>} data données SANS l'octet de report ID (format WebHID)
 * @param {{calibration?: ReturnType<typeof createNominalCalibration>}} [options]
 * @returns {object|null} état normalisé, ou null pour une trame audio Bluetooth
 */
export function parseInputReport(reportId, data, options = {}) {
  const bytes = asBytes(data);
  const calibration = resolveCalibration(options.calibration);

  if (reportId === REPORT_ID.USB_INPUT) {
    if (bytes.length === BLUETOOTH_LITE_INPUT_DATA_LENGTH) {
      return decodeLiteInputReport(bytes, reportId);
    }
    if (bytes.length !== USB_INPUT_DATA_LENGTH) {
      throw new DualSenseReportError(
        'UNSUPPORTED_LENGTH',
        `Rapport 0x01 de ${bytes.length} octets : 63 (USB) ou 9 (Bluetooth réduit) attendus.`,
      );
    }
    return decodeFullInputReport(bytes, 0, 'usb', reportId, calibration);
  }

  if (reportId === REPORT_ID.BLUETOOTH_INPUT) {
    if (bytes.length !== BLUETOOTH_INPUT_DATA_LENGTH) {
      throw new DualSenseReportError(
        'UNSUPPORTED_LENGTH',
        `Rapport 0x31 de ${bytes.length} octets : 77 attendus (78 avec l'identifiant).`,
      );
    }

    // CRC32 sur [graine 0xA1, ID 0x31, octets 1..73 de la trame], stocké en 74..77.
    // Ici bytes[0..72] correspond aux octets 1..73, et bytes[73..76] au CRC.
    let crc = 0xffffffff;
    crc = crc32Update(crc, BLUETOOTH_INPUT_CRC_SEED);
    crc = crc32Update(crc, REPORT_ID.BLUETOOTH_INPUT);
    for (let i = 0; i < 73; i += 1) crc = crc32Update(crc, bytes[i]);
    const computed = (crc ^ 0xffffffff) >>> 0;
    const expected = readUint32(bytes, 73);
    if (computed !== expected) {
      throw new DualSenseReportError(
        'CRC_MISMATCH',
        `CRC Bluetooth invalide (attendu 0x${expected.toString(16)}, calculé 0x${computed.toString(16)}).`,
      );
    }

    // Le bit 1 de l'octet 1 (bytes[0]) signale une trame audio micro : pas un état.
    if ((bytes[0] & 0x02) !== 0) return null;

    // En Bluetooth, le payload commun commence à l'octet 2 de la trame, soit bytes[1].
    return decodeFullInputReport(bytes, 1, 'bluetooth', reportId, calibration);
  }

  throw new DualSenseReportError(
    'UNSUPPORTED_REPORT',
    `Rapport d'entrée DualSense non pris en charge : 0x${Number(reportId).toString(16)}.`,
  );
}

/**
 * Analyse une trame complète, octet de report ID compris.
 * Pratique pour les tests, un fichier de capture ou un transport maison.
 *
 * @param {ArrayLike<number>} reportBytes
 * @param {{calibration?: ReturnType<typeof createNominalCalibration>}} [options]
 * @returns {object|null}
 */
export function parseFullInputReport(reportBytes, options = {}) {
  const bytes = asBytes(reportBytes, 'reportBytes');
  if (bytes.length < 1) {
    throw new DualSenseReportError('TOO_SHORT', 'Trame vide.');
  }
  return parseInputReport(bytes[0], bytes.subarray(1), options);
}
