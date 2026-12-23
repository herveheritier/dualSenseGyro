import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACCEL_NOMINAL_G_PER_COUNT,
  BLUETOOTH_INPUT_CRC_SEED,
  DualSenseReportError,
  GYRO_NOMINAL_DPS_PER_COUNT,
  REPORT_ID,
  createNominalCalibration,
  crc32,
  parseCalibrationReport,
  parseFullInputReport,
  parseInputReport,
} from '../src/index.js';
import {
  buildBluetoothData,
  buildCalibrationReport,
  createNeutralInputData,
  writeInt16,
  writeTouchPoint,
  writeUint32,
} from './helpers.mjs';

function assertClose(actual, expected, tolerance = 1e-9, message = '') {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message} attendu ${expected}, reçu ${actual} (tolérance ${tolerance})`,
  );
}

function assertReportError(fn, code) {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof DualSenseReportError);
    assert.equal(error.code, code);
    return true;
  });
}

// Échantillon USB neutre documenté par nondebug/dualsense (64 octets, ID compris).
const NEUTRAL_CAPTURE = new Uint8Array([
  0x01, 0x7e, 0x81, 0x84, 0x84, 0x00, 0x00, 0x4b, 0x08, 0x00, 0x00, 0x00, 0xac, 0x0a, 0xaf, 0x14,
  0xf2, 0xff, 0x0a, 0x00, 0xf2, 0xff, 0xb8, 0xff, 0xff, 0x1d, 0x9e, 0x08, 0xda, 0x8f, 0xe8, 0xae,
  0x1b, 0xfc, 0x3e, 0x00, 0x26, 0xf9, 0x7f, 0x87, 0x0b, 0xbd, 0x09, 0x09, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x92, 0xa0, 0xe8, 0xae, 0x29, 0x08, 0x00, 0xb0, 0x7e, 0xc8, 0x76, 0xf8, 0xcc, 0xa2, 0x2b,
]);

test('crc32 correspond au vecteur de contrôle standard', () => {
  const bytes = new TextEncoder().encode('123456789');
  assert.equal(crc32(bytes), 0xcbf43926);
});

test('analyse une capture USB neutre réelle', () => {
  const state = parseFullInputReport(NEUTRAL_CAPTURE);

  assert.equal(state.transport, 'usb');
  assert.equal(state.reportId, REPORT_ID.USB_INPUT);
  assert.equal(state.sequence, 0x4b);
  assert.deepEqual(state.motion.gyroRaw, { x: -14, y: 10, z: -14 });
  assert.deepEqual(state.motion.accelRaw, { x: -72, y: 7679, z: 2206 });
  assert.equal(state.motion.timestampTicks, 0xaee88fda);

  assertClose(state.motion.gyro.x, -14 * GYRO_NOMINAL_DPS_PER_COUNT);
  assertClose(state.motion.accel.y, 7679 * ACCEL_NOMINAL_G_PER_COUNT, 1e-12);
  // Accéléromètre proche de 1 g au repos.
  assert.ok(Math.hypot(state.motion.accel.x, state.motion.accel.y, state.motion.accel.z) > 0.95);

  assert.equal(state.battery.status, 'full');
  assert.equal(state.battery.capacity, 100);
  assert.equal(state.battery.charging, false);
  assert.equal(state.battery.full, true);
  assert.deepEqual(state.audio, { headphones: false, microphone: false, muted: false });
  assert.equal(state.touchpad.points[0].active, false);
  assert.equal(state.touchpad.points[1].active, false);
  assert.equal(state.buttons.cross, false);
  assert.equal(state.triggers.left.raw, 0);
});

test('analyse un rapport USB complet avec toutes les entrées actives', () => {
  const data = createNeutralInputData();

  data[0] = 255;
  data[1] = 0;
  data[2] = 0;
  data[3] = 255;
  data[4] = 100; // L2 analogique
  data[5] = 200; // R2 analogique
  data[6] = 42; // séquence
  data[7] = 0xf3; // d-pad bas-droite (3) + carré, croix, cercle, triangle
  data[8] = 0xff; // L1, R1, L2, R2, Créer, Options, L3, R3
  data[9] = 0xf7; // PS, tactile, micro, Fn G/D, palettes G/D

  writeInt16(data, 15, 100);
  writeInt16(data, 17, -200);
  writeInt16(data, 19, 300);
  writeInt16(data, 21, 8192);
  writeInt16(data, 23, -8192);
  writeInt16(data, 25, 0);
  writeUint32(data, 27, 0x01020304);

  writeTouchPoint(data, 32, { active: true, id: 5, x: 1234, y: 567 });
  writeTouchPoint(data, 36, { active: false });
  data[40] = 77; // horodatage tactile

  data[52] = 0x17; // niveau 7, en charge
  data[53] = 0x07; // casque + micro casque + micro coupé

  const state = parseInputReport(REPORT_ID.USB_INPUT, data);

  // Sticks : X à droite, Y vers le haut.
  assert.equal(state.sticks.left.x, 1);
  assert.equal(state.sticks.left.y, 1);
  assert.equal(state.sticks.right.x, -1);
  assert.equal(state.sticks.right.y, -1);
  assert.equal(state.sticks.left.rawX, 255);
  assert.equal(state.sticks.left.rawY, 0);
  assert.equal(state.sticks.right.rawX, 0);
  assert.equal(state.sticks.right.rawY, 255);

  // Gâchettes : valeur analogique et bit numérique associé.
  assert.deepEqual(state.triggers.left, { raw: 100, value: 100 / 255, pressed: true });
  assert.deepEqual(state.triggers.right, { raw: 200, value: 200 / 255, pressed: true });

  // Boutons.
  assert.equal(state.sequence, 42);
  const expectedButtons = {
    up: false,
    right: true,
    down: true,
    left: false,
    square: true,
    cross: true,
    circle: true,
    triangle: true,
    l1: true,
    r1: true,
    l2: true,
    r2: true,
    create: true,
    options: true,
    l3: true,
    r3: true,
    ps: true,
    touchpad: true,
    mute: true,
    fnLeft: true,
    fnRight: true,
    paddleLeft: true,
    paddleRight: true,
  };
  assert.deepEqual(state.buttons, expectedButtons);

  // Capteurs avec l'échelle nominale.
  assert.deepEqual(state.motion.gyroRaw, { x: 100, y: -200, z: 300 });
  assertClose(state.motion.gyro.x, 100 * GYRO_NOMINAL_DPS_PER_COUNT);
  assertClose(state.motion.gyro.y, -200 * GYRO_NOMINAL_DPS_PER_COUNT);
  assertClose(state.motion.gyro.z, 300 * GYRO_NOMINAL_DPS_PER_COUNT);
  assert.deepEqual(state.motion.accelRaw, { x: 8192, y: -8192, z: 0 });
  assertClose(state.motion.accel.x, 8192 * ACCEL_NOMINAL_G_PER_COUNT);
  assertClose(state.motion.accel.y, -8192 * ACCEL_NOMINAL_G_PER_COUNT);
  assert.equal(state.motion.accel.z, 0);
  assert.equal(state.motion.timestampTicks, 0x01020304);
  assertClose(state.motion.timestampUs, 0x01020304 / 3);

  // Pavé tactile : 12 bits par axe, coordonnées normalisées.
  assert.deepEqual(state.touchpad.points[0], {
    active: true,
    id: 5,
    x: 1234,
    y: 567,
    u: 1234 / 1920,
    v: 567 / 1080,
  });
  assert.deepEqual(state.touchpad.points[1], {
    active: false,
    id: 0,
    x: null,
    y: null,
    u: null,
    v: null,
  });
  assert.equal(state.touchpad.timestamp, 77);

  // Batterie et statut audio.
  assert.equal(state.battery.status, 'charging');
  assert.equal(state.battery.capacity, 75);
  assert.equal(state.battery.charging, true);
  assert.equal(state.battery.full, false);
  assert.deepEqual(state.audio, { headphones: true, microphone: true, muted: true });
});

test('décode les huit directions du d-pad et les valeurs relâchées ou invalides', () => {
  const expected = [
    { up: true, right: false, down: false, left: false },
    { up: true, right: true, down: false, left: false },
    { up: false, right: true, down: false, left: false },
    { up: false, right: true, down: true, left: false },
    { up: false, right: false, down: true, left: false },
    { up: false, right: false, down: true, left: true },
    { up: false, right: false, down: false, left: true },
    { up: true, right: false, down: false, left: true },
    { up: false, right: false, down: false, left: false },
    { up: false, right: false, down: false, left: false },
    { up: false, right: false, down: false, left: false },
  ];

  expected.forEach((directions, hat) => {
    const data = createNeutralInputData();
    data[7] = hat;
    const { buttons } = parseInputReport(REPORT_ID.USB_INPUT, data);
    assert.deepEqual(
      { up: buttons.up, right: buttons.right, down: buttons.down, left: buttons.left },
      directions,
      `chapeau ${hat}`,
    );
  });
});

test('décode les états de batterie et les erreurs de charge', () => {
  // [octet brut, statut, capacité, en charge, pleine]
  const cases = [
    [0x00, 'discharging', 5, false, false],
    [0x0a, 'discharging', 100, false, false],
    [0x13, 'charging', 35, true, false],
    [0x2f, 'full', 100, false, true],
    [0xa7, 'error', 0, false, false],
    [0xb7, 'error', 0, false, false],
    [0xf7, 'error', 0, false, false],
    [0x57, 'unknown', null, false, false],
  ];

  for (const [raw, status, capacity, charging, full] of cases) {
    const data = createNeutralInputData();
    data[52] = raw;
    const { battery } = parseInputReport(REPORT_ID.USB_INPUT, data);
    assert.equal(battery.status, status, `octet 0x${raw.toString(16)}`);
    assert.equal(battery.capacity, capacity, `octet 0x${raw.toString(16)}`);
    assert.equal(battery.charging, charging, `octet 0x${raw.toString(16)}`);
    assert.equal(battery.full, full, `octet 0x${raw.toString(16)}`);
  }
});

test('analyse le rapport Bluetooth complet 0x31 et vérifie son CRC', () => {
  const usbData = createNeutralInputData();
  usbData[0] = 200;
  usbData[3] = 30;
  usbData[4] = 12;
  usbData[5] = 240;
  usbData[6] = 9;
  usbData[7] = 0x31; // d-pad haut-droite + carré + croix
  usbData[8] = 0x22; // R1 + Options
  usbData[9] = 0x02; // clic du pavé tactile
  writeInt16(usbData, 15, 543);
  writeInt16(usbData, 17, -1234);
  writeInt16(usbData, 19, 2500);
  writeInt16(usbData, 21, 4000);
  writeInt16(usbData, 23, -3000);
  writeInt16(usbData, 25, 8000);
  writeUint32(usbData, 27, 123456789);
  writeTouchPoint(usbData, 32, { active: true, id: 3, x: 1900, y: 1000 });
  writeTouchPoint(usbData, 36, { active: true, id: 4, x: 10, y: 20 });
  usbData[40] = 55;
  usbData[52] = 0x25;
  usbData[53] = 0x05;

  const usbState = parseInputReport(REPORT_ID.USB_INPUT, usbData);
  const btData = buildBluetoothData(usbData);
  const btState = parseInputReport(REPORT_ID.BLUETOOTH_INPUT, btData);

  assert.equal(btState.transport, 'bluetooth');
  assert.equal(btState.reportId, REPORT_ID.BLUETOOTH_INPUT);

  for (const key of [
    'sequence',
    'buttons',
    'sticks',
    'triggers',
    'touchpad',
    'motion',
    'battery',
    'audio',
  ]) {
    assert.deepEqual(btState[key], usbState[key], `champ ${key}`);
  }

  // Un CRC erroné doit être rejeté.
  const corrupted = buildBluetoothData(usbData, { corruptCrc: true });
  assertReportError(
    () => parseInputReport(REPORT_ID.BLUETOOTH_INPUT, corrupted),
    'CRC_MISMATCH',
  );

  // Le bit audio (bit 1 de l'octet de tête) signale une trame micro à ignorer.
  const audioFrame = buildBluetoothData(usbData, { header: 0x02 });
  assert.equal(parseInputReport(REPORT_ID.BLUETOOTH_INPUT, audioFrame), null);

  // Un CRC valide mais une taille incorrecte reste refusé.
  assertReportError(
    () => parseInputReport(REPORT_ID.BLUETOOTH_INPUT, btData.subarray(1)),
    'UNSUPPORTED_LENGTH',
  );
});

test('le CRC Bluetooth dépend de la graine 0xA1 et des octets de tête', () => {
  const usbData = createNeutralInputData();
  const data = buildBluetoothData(usbData);

  const crcInput = new Uint8Array(74);
  crcInput[0] = 0x31;
  crcInput.set(data.subarray(0, 73), 1);
  const expected = crc32(crcInput, BLUETOOTH_INPUT_CRC_SEED);
  const stored = new DataView(data.buffer).getUint32(73, true);
  assert.equal(stored, expected);

  // Modifier un octet du payload sans refaire le CRC invalide la trame.
  data[10] ^= 0x01;
  assertReportError(() => parseInputReport(REPORT_ID.BLUETOOTH_INPUT, data), 'CRC_MISMATCH');
});

test('analyse le rapport Bluetooth réduit 0x01 (9 octets, sans capteurs)', () => {
  const lite = new Uint8Array(9);
  lite[0] = 255;
  lite[1] = 0;
  lite[2] = 0;
  lite[3] = 255;
  lite[4] = 0x35; // d-pad bas-gauche (5) + carré + croix
  lite[5] = 0x05; // L1 + L2 numérique
  lite[6] = 0x03; // PS + clic tactile ; le bit 2 est réservé ici
  lite[7] = 77;
  lite[8] = 200;

  const state = parseInputReport(REPORT_ID.USB_INPUT, lite);

  assert.equal(state.transport, 'bluetooth-lite');
  assert.equal(state.sequence, null);
  assert.equal(state.motion, null);
  assert.equal(state.touchpad, null);
  assert.equal(state.battery, null);
  assert.equal(state.audio, null);
  assert.equal(state.mute, undefined);

  assert.equal(state.sticks.left.x, 1);
  assert.equal(state.sticks.left.y, 1);
  assert.equal(state.sticks.right.x, -1);
  assert.equal(state.sticks.right.y, -1);
  assert.equal(state.triggers.left.raw, 77);
  assert.equal(state.triggers.left.pressed, true);
  assert.equal(state.triggers.right.raw, 200);
  assert.equal(state.triggers.right.pressed, false);

  assert.equal(state.buttons.down, true);
  assert.equal(state.buttons.left, true);
  assert.equal(state.buttons.up, false);
  assert.equal(state.buttons.right, false);
  assert.equal(state.buttons.square, true);
  assert.equal(state.buttons.cross, true);
  assert.equal(state.buttons.circle, false);
  assert.equal(state.buttons.triangle, false);
  assert.equal(state.buttons.l1, true);
  assert.equal(state.buttons.l2, true);
  assert.equal(state.buttons.ps, true);
  assert.equal(state.buttons.touchpad, true);
  assert.equal(state.buttons.mute, false);
  assert.equal(state.buttons.fnLeft, false);
  assert.equal(state.buttons.paddleRight, false);
});

test('parseCalibrationReport applique les formules de hid-playstation', () => {
  const full = buildCalibrationReport({
    gyroBias: [0, 0, 0],
    gyroPlus: [100, 200, 300],
    gyroMinus: [-100, -200, -300],
    speedPlus: 1000,
    speedMinus: 1000,
    accelPlus: [9000, 16384, 4096],
    accelMinus: [-7000, -16384, -4096],
  });
  const calibration = parseCalibrationReport(full[0], full.subarray(1));

  assert.equal(calibration.source, 'device');
  assert.equal(calibration.gyro.speed2x, 2000);
  assert.deepEqual(
    calibration.gyro.axes.map((axis) => axis.scaleDps),
    [10, 5, 2000 / 600],
  );
  assert.deepEqual(
    calibration.gyro.axes.map((axis) => axis.plus),
    [100, 200, 300],
  );
  assert.deepEqual(
    calibration.gyro.axes.map((axis) => axis.rawBias),
    [0, 0, 0],
  );

  assert.deepEqual(
    calibration.accel.axes.map((axis) => axis.bias),
    [1000, 0, 0],
  );
  assert.deepEqual(
    calibration.accel.axes.map((axis) => axis.scaleG),
    [1 / 8000, 1 / 16384, 1 / 4096],
  );

  // Application aux valeurs brutes d'un rapport.
  const data = createNeutralInputData();
  writeInt16(data, 15, 10);
  writeInt16(data, 17, -20);
  writeInt16(data, 19, 30);
  writeInt16(data, 21, 9000);
  writeInt16(data, 23, 8192);
  writeInt16(data, 25, 4096);
  const state = parseInputReport(REPORT_ID.USB_INPUT, data, { calibration });

  assertClose(state.motion.gyro.x, 100);
  assertClose(state.motion.gyro.y, -100);
  assertClose(state.motion.gyro.z, 100);
  assertClose(state.motion.accel.x, 1);
  assertClose(state.motion.accel.y, 0.5);
  assertClose(state.motion.accel.z, 1);
});

test('une calibration incohérente retombe sur les échelles nominales', () => {
  const full = buildCalibrationReport({
    gyroPlus: [0, 0, 0],
    gyroMinus: [0, 0, 0],
    speedPlus: 0,
    speedMinus: 0,
    accelPlus: [0, 0, 0],
    accelMinus: [0, 0, 0],
  });
  const calibration = parseCalibrationReport(full[0], full.subarray(1));

  assert.equal(calibration.source, 'device');
  for (const axis of calibration.gyro.axes) {
    assert.equal(axis.scaleDps, GYRO_NOMINAL_DPS_PER_COUNT);
  }
  for (const axis of calibration.accel.axes) {
    assert.equal(axis.bias, 0);
    assert.equal(axis.scaleG, ACCEL_NOMINAL_G_PER_COUNT);
  }

  // Un rapport avec calibration absente utilise aussi le nominal.
  const nominal = createNominalCalibration();
  assert.equal(nominal.source, 'nominal');
  assert.equal(nominal.gyro.axes.length, 3);
  const data = createNeutralInputData();
  writeInt16(data, 15, 1024);
  const state = parseInputReport(REPORT_ID.USB_INPUT, data, { calibration: {} });
  assertClose(state.motion.gyro.x, 1024 * GYRO_NOMINAL_DPS_PER_COUNT);
});

test('refuse les rapports non pris en charge avec un code explicite', () => {
  const data = createNeutralInputData();

  assertReportError(() => parseInputReport(0x02, data), 'UNSUPPORTED_REPORT');
  assertReportError(() => parseInputReport(0x01, data.subarray(0, 10)), 'UNSUPPORTED_LENGTH');
  assertReportError(() => parseInputReport(0x01, new Uint8Array(64)), 'UNSUPPORTED_LENGTH');
  assertReportError(() => parseInputReport(0x31, new Uint8Array(76)), 'UNSUPPORTED_LENGTH');
  assertReportError(() => parseInputReport(0x05, data.subarray(0, 30)), 'UNSUPPORTED_REPORT');
  assert.throws(() => parseCalibrationReport(0x05, new Uint8Array(10)), DualSenseReportError);
  assert.throws(() => parseFullInputReport(new Uint8Array(0)), DualSenseReportError);
});

test('parseInputReport accepte DataView, ArrayBuffer et tableaux simples', () => {
  const data = createNeutralInputData();
  writeInt16(data, 15, 512);

  const fromView = parseInputReport(REPORT_ID.USB_INPUT, new DataView(data.buffer));
  const padded = new Uint8Array(data.length + 8);
  padded.set(data, 4);
  const fromSlicedView = parseInputReport(
    REPORT_ID.USB_INPUT,
    new DataView(padded.buffer, 4, data.length),
  );
  const fromArray = parseInputReport(REPORT_ID.USB_INPUT, Array.from(data));

  assert.equal(fromView.motion.gyroRaw.x, 512);
  assert.equal(fromSlicedView.motion.gyroRaw.x, 512);
  assert.equal(fromArray.motion.gyroRaw.x, 512);
});
