/**
 * Simulateur de manette DualSense : produit des rapports USB 0x01 valides.
 * Sert au mode démo de la page de test et aux tests automatisés.
 * Aucune dépendance.
 */

import {
  REPORT_ID,
  SENSOR_TICKS_PER_SECOND,
  TOUCHPAD_HEIGHT,
  TOUCHPAD_WIDTH,
  USB_INPUT_DATA_LENGTH,
} from './constants.js';

const DPS_PER_GYRO_COUNT = 2000 / 32768; // 0,061035 °/s par count (16,384 counts par °/s)
const ACCEL_COUNTS_PER_G = 8192;

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

function setInt16(bytes, offset, value) {
  const v = clamp(Math.round(value), -32768, 32767);
  bytes[offset] = v & 0xff;
  bytes[offset + 1] = (v >> 8) & 0xff;
}

function setUint32(bytes, offset, value) {
  const v = value >>> 0;
  bytes[offset] = v & 0xff;
  bytes[offset + 1] = (v >>> 8) & 0xff;
  bytes[offset + 2] = (v >>> 16) & 0xff;
  bytes[offset + 3] = (v >>> 24) & 0xff;
}

function setTouchPoint(bytes, index, active, id, x, y) {
  const offset = 32 + index * 4;
  if (!active) {
    bytes[offset] = 0x80; // bit 7 = pas de contact
    bytes[offset + 1] = 0;
    bytes[offset + 2] = 0;
    bytes[offset + 3] = 0;
    return;
  }
  const tx = clamp(Math.round(x), 0, TOUCHPAD_WIDTH - 1);
  const ty = clamp(Math.round(y), 0, TOUCHPAD_HEIGHT - 1);
  bytes[offset] = id & 0x7f;
  bytes[offset + 1] = tx & 0xff;
  bytes[offset + 2] = ((tx >> 8) & 0x0f) | ((ty & 0x0f) << 4);
  bytes[offset + 3] = (ty >> 4) & 0xff;
}

function pulse(time, index) {
  return (time * 1.35 + index * 0.137) % 6.5 < 0.5;
}

/** Données d'entrée neutres (63 octets, sans identifiant de rapport). */
export function createNeutralInputData() {
  const data = new Uint8Array(USB_INPUT_DATA_LENGTH);
  data[0] = 128;
  data[1] = 128;
  data[2] = 128;
  data[3] = 128;
  data[7] = 0x08; // d-pad relâché
  data[32] = 0x80; // point tactile 0 inactif
  data[36] = 0x80; // point tactile 1 inactif
  data[52] = 0x08; // batterie niveau 8 (85 %), sur batterie
  return data;
}

/**
 * Construit un rapport d'entrée USB complet à l'instant `timeSeconds`.
 * Les valeurs évoluent de façon déterministe : sticks, gâchettes, boutons,
 * d-pad, deux points tactiles, gyroscope, accéléromètre, batterie et statut audio.
 *
 * @param {number} timeSeconds temps écoulé depuis le début de la démo
 * @param {number} [frameIndex=0] compteur de trame (séquence, horodatage tactile)
 * @returns {{reportId: number, data: Uint8Array}} rapport au format WebHID
 */
export function buildDemoInputReport(timeSeconds, frameIndex = 0) {
  const t = Math.max(0, Number(timeSeconds) || 0);
  const data = createNeutralInputData();

  // Sticks : trajectoires en boucle, dans la plage 0..255.
  data[0] = clamp(Math.round(128 + 120 * Math.sin(t * 0.9)), 0, 255);
  data[1] = clamp(Math.round(128 + 112 * Math.cos(t * 0.62)), 0, 255);
  data[2] = clamp(Math.round(128 + 100 * Math.sin(t * 1.3 + 1.0)), 0, 255);
  data[3] = clamp(Math.round(128 + 95 * Math.cos(t * 0.74 + 0.4)), 0, 255);

  // Gâchettes analogiques : impulsions douces qui atteignent 255.
  const leftTrigger = Math.round(255 * (0.5 + 0.5 * Math.sin(t * 1.25)) ** 4);
  const rightTrigger = Math.round(255 * (0.5 + 0.5 * Math.sin(t * 0.95 + 2.0)) ** 4);
  data[4] = leftTrigger;
  data[5] = rightTrigger;
  data[6] = frameIndex & 0xff;

  // D-pad : 8 directions puis relâché, une étape toutes les ~0,55 s.
  const dpadStep = Math.floor(t * 1.8) % 9;
  let buttons0 = dpadStep === 8 ? 0x08 : dpadStep;
  let buttons1 = 0;
  let buttons2 = 0;

  // 17 boutons impulsionnels répartis dans le temps (les gâchettes L2/R2
  // sont déduites de leur valeur analogique plus bas).
  const pulsedButtons = [
    [0, 0x10], // carré
    [0, 0x20], // croix
    [0, 0x40], // cercle
    [0, 0x80], // triangle
    [1, 0x01], // L1
    [1, 0x02], // R1
    [1, 0x10], // Créer
    [1, 0x20], // Options
    [1, 0x40], // L3
    [1, 0x80], // R3
    [2, 0x01], // PS
    [2, 0x02], // pavé tactile
    [2, 0x04], // micro
    [2, 0x10], // Fn gauche (Edge)
    [2, 0x20], // Fn droite (Edge)
    [2, 0x40], // palette gauche (Edge)
    [2, 0x80], // palette droite (Edge)
  ];

  for (let i = 0; i < pulsedButtons.length; i += 1) {
    if (!pulse(t, i)) continue;
    const [byteIndex, mask] = pulsedButtons[i];
    if (byteIndex === 0) buttons0 |= mask;
    else if (byteIndex === 1) buttons1 |= mask;
    else buttons2 |= mask;
  }

  if (leftTrigger > 127) buttons1 |= 0x04;
  if (rightTrigger > 127) buttons1 |= 0x08;

  data[7] = buttons0;
  data[8] = buttons1;
  data[9] = buttons2;

  // Gyroscope : °/s convertis en counts bruts (16,384 counts par °/s).
  const gyroDps = [
    75 * Math.sin(t * 1.7) + 18 * Math.sin(t * 0.43),
    100 * Math.sin(t * 0.8 + 0.6),
    55 * Math.sin(t * 2.2 + 1.1),
  ];
  for (let i = 0; i < 3; i += 1) {
    setInt16(data, 15 + i * 2, gyroDps[i] / DPS_PER_GYRO_COUNT);
  }

  // Accéléromètre : vecteur de gravité incliné, normalisé à 1 g.
  let ax = 0.5 * Math.sin(t * 0.6);
  let ay = 0.85 * Math.cos(t * 0.42);
  let az = -0.62 + 0.22 * Math.sin(t * 0.8);
  const length = Math.hypot(ax, ay, az) || 1;
  ax /= length;
  ay /= length;
  az /= length;
  setInt16(data, 21, ax * ACCEL_COUNTS_PER_G);
  setInt16(data, 23, ay * ACCEL_COUNTS_PER_G);
  setInt16(data, 25, az * ACCEL_COUNTS_PER_G);

  // Horloge capteur : 3 ticks par µs.
  setUint32(data, 27, Math.floor(t * SENSOR_TICKS_PER_SECOND) >>> 0);

  // Pavé tactile : deux points qui apparaissent et disparaissent.
  const touchCycle = t % 6;
  const touch0Active = touchCycle < 4.2;
  const touch1Active = touchCycle > 0.6 && touchCycle < 3.6;
  setTouchPoint(
    data,
    0,
    touch0Active,
    0,
    960 + 610 * Math.sin(t * 0.92),
    540 + 330 * Math.sin(t * 1.37 + 0.5),
  );
  setTouchPoint(
    data,
    1,
    touch1Active,
    1,
    960 + 470 * Math.cos(t * 0.71 + 0.4),
    540 + 320 * Math.cos(t * 1.13),
  );
  data[40] = frameIndex & 0xff;

  // Batterie stable à 85 % et statut audio qui alterne toutes les 4 s.
  data[52] = 0x08;
  data[53] = 0x03 | (Math.floor(t / 4) % 2 === 0 ? 0 : 0x04);

  return { reportId: REPORT_ID.USB_INPUT, data };
}
