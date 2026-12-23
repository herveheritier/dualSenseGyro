import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DualSenseProcessor,
  MotionTracker,
  REPORT_ID,
  quaternionToMat4,
} from '../src/index.js';
import { createNeutralInputData, writeInt16, writeUint32 } from './helpers.mjs';

function assertClose(actual, expected, tolerance = 1e-9, message = '') {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${message} attendu ${expected}, reçu ${actual} (tolérance ${tolerance})`,
  );
}

function assertQuaternionClose(actual, expected, tolerance = 1e-9) {
  for (const key of ['x', 'y', 'z', 'w']) {
    assertClose(actual[key], expected[key], tolerance, `quaternion.${key}`);
  }
}

function assertMatrixClose(actual, expected, tolerance = 1e-6) {
  for (let i = 0; i < 16; i += 1) {
    assertClose(actual[i], expected[i], tolerance, `matrice[${i}]`);
  }
}

test('MotionTracker : identité, rotation de 90° autour de Z et matrice colonne-major', () => {
  const tracker = new MotionTracker();
  assert.deepEqual(tracker.quaternion, { x: 0, y: 0, z: 0, w: 1 });

  const identityMatrix = quaternionToMat4(tracker.quaternion);
  assertMatrixClose(identityMatrix, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

  const q = tracker.update({ x: 0, y: 0, z: Math.PI / 2 }, 1);
  assertQuaternionClose(q, { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 });

  const matrix = tracker.matrix;
  assertMatrixClose(matrix, [
    0, 1, 0, 0,
    -1, 0, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ]);

  // La matrice est mise en cache tant que l'orientation ne change pas.
  assert.equal(tracker.matrix, matrix);

  // Deux rotations de 45° autour de Z valent une rotation de 90°.
  const split = new MotionTracker();
  split.update({ x: 0, y: 0, z: Math.PI / 2 }, 0.5);
  split.update({ x: 0, y: 0, z: Math.PI / 2 }, 0.5);
  assertQuaternionClose(split.quaternion, q, 1e-12);
});

test('MotionTracker : rotation de 90° autour de X et autour de Y', () => {
  const aroundX = new MotionTracker();
  aroundX.update({ x: Math.PI / 2, y: 0, z: 0 }, 1);
  assertQuaternionClose(aroundX.quaternion, {
    x: Math.SQRT1_2,
    y: 0,
    z: 0,
    w: Math.SQRT1_2,
  });
  // Y devient Z, Z devient -Y.
  assertMatrixClose(aroundX.matrix, [
    1, 0, 0, 0,
    0, 0, 1, 0,
    0, -1, 0, 0,
    0, 0, 0, 1,
  ]);

  const aroundY = new MotionTracker();
  aroundY.update({ x: 0, y: Math.PI / 2, z: 0 }, 1);
  assertQuaternionClose(aroundY.quaternion, {
    x: 0,
    y: Math.SQRT1_2,
    z: 0,
    w: Math.SQRT1_2,
  });
  // Z devient X, X devient -Z.
  assertMatrixClose(aroundY.matrix, [
    0, 0, -1, 0,
    0, 1, 0, 0,
    1, 0, 0, 0,
    0, 0, 0, 1,
  ]);
});

test('MotionTracker : normalisation, pas nul et vitesse nulle', () => {
  const tracker = new MotionTracker();
  for (let i = 0; i < 5000; i += 1) {
    tracker.update({ x: 0.7, y: -1.3, z: 2.1 }, 0.004);
  }
  const q = tracker.quaternion;
  assertClose(Math.hypot(q.x, q.y, q.z, q.w), 1, 1e-12);

  const before = tracker.quaternion;
  tracker.update({ x: 10, y: 20, z: 30 }, 0);
  tracker.update({ x: 10, y: 20, z: 30 }, -0.1);
  tracker.update({ x: 0, y: 0, z: 0 }, 0.1);
  tracker.update(null, 0.1);
  assert.deepEqual(tracker.quaternion, before);
});

/** Rapport USB dont le gyroscope et l'horodatage sont contrôlés. */
function makeGyroReport(rawGyroX, rawGyroY, rawGyroZ, ticks) {
  const data = createNeutralInputData();
  writeInt16(data, 15, rawGyroX);
  writeInt16(data, 17, rawGyroY);
  writeInt16(data, 19, rawGyroZ);
  if (ticks !== undefined) writeUint32(data, 27, ticks);
  return data;
}

// Inverse de l'échelle gyro nominale : convertit des °/s en counts bruts.
const RAW_PER_DPS = 32767 / 2048;
const rawForDps = (dps) => Math.round(dps * RAW_PER_DPS);

test('DualSenseProcessor : intégration avec horloge capteur (90° autour de Z)', () => {
  const processor = new DualSenseProcessor();
  const rawZ = rawForDps(90);
  const rawDps = rawZ / RAW_PER_DPS;
  const ticksPerStep = 300_000; // 0,1 s à 3 ticks/µs

  let state = processor.process(REPORT_ID.USB_INPUT, makeGyroReport(0, 0, rawZ, 0), 0);
  assert.equal(state.motion.dt, 0);
  assertQuaternionClose(state.orientation, { x: 0, y: 0, z: 0, w: 1 });

  for (let step = 1; step <= 10; step += 1) {
    state = processor.process(
      REPORT_ID.USB_INPUT,
      makeGyroReport(0, 0, rawZ, step * ticksPerStep),
      step * 100,
    );
    assertClose(state.motion.dt, 0.1, 1e-12);
    assertClose(state.motion.gyro.z, rawDps, 1e-9);
  }

  // 10 × 0,1 s × 90 °/s = 90°, soit z = w = sin(45°).
  assertQuaternionClose(state.orientation, {
    x: 0,
    y: 0,
    z: Math.SQRT1_2,
    w: Math.SQRT1_2,
  }, 5e-3);
  assertClose(processor.motion.matrix[0], state.orientation.w ** 2 - state.orientation.z ** 2, 1e-6);
});

test('DualSenseProcessor : recentrage du gyroscope sur N échantillons', () => {
  const processor = new DualSenseProcessor();
  const biasRaw = rawForDps(10); // biais constant de 10 °/s
  const ticksPerStep = 300_000;

  processor.recenter(4);
  assert.equal(processor.isCalibrating, true);
  assert.equal(processor.calibrationProgress, 0);

  let state;
  for (let step = 1; step <= 4; step += 1) {
    state = processor.process(
      REPORT_ID.USB_INPUT,
      makeGyroReport(biasRaw, 0, 0, step * ticksPerStep),
      step * 100,
    );
    if (step < 4) {
      assertClose(processor.calibrationProgress, step / 4, 1e-12);
      assert.equal(processor.isCalibrating, true);
    }
  }

  // La mesure est terminée : le biais est le gyro brut moyen, l'orientation n'a pas bougé.
  assert.equal(processor.isCalibrating, false);
  assert.equal(processor.calibrationProgress, null);
  assertClose(processor._gyroBias.x, biasRaw / RAW_PER_DPS, 1e-9);
  assertQuaternionClose(state.orientation, { x: 0, y: 0, z: 0, w: 1 }, 1e-12);

  // Même gyro brut avec la manette immobile : la vitesse corrigée est nulle.
  for (let step = 5; step <= 8; step += 1) {
    state = processor.process(
      REPORT_ID.USB_INPUT,
      makeGyroReport(biasRaw, 0, 0, step * ticksPerStep),
      step * 100,
    );
    assertClose(state.motion.gyro.x, 0, 1e-9);
    assertQuaternionClose(state.orientation, { x: 0, y: 0, z: 0, w: 1 }, 1e-12);
  }

  // Un mouvement réel de 60 °/s au-dessus du biais donne 50 °/s corrigés,
  // soit 5° en 0,1 s : le quart de tour partiel vaut sin(2,5°) ≈ 0,0436.
  state = processor.process(
    REPORT_ID.USB_INPUT,
    makeGyroReport(rawForDps(60), 0, 0, 9 * ticksPerStep),
    900,
  );
  assertClose(state.motion.gyro.x, 60 - biasRaw / RAW_PER_DPS, 0.02);
  assert.ok(state.orientation.x > 0.04, 'le mouvement résiduel doit faire tourner le cube');

  // recenter(0) remet le biais et l'orientation à zéro sans phase de mesure.
  processor.recenter(0);
  assert.equal(processor.isCalibrating, false);
  state = processor.process(
    REPORT_ID.USB_INPUT,
    makeGyroReport(biasRaw, 0, 0, 10 * ticksPerStep),
    1000,
  );
  assert.equal(state.motion.dt, 0);
  assertClose(state.motion.gyro.x, biasRaw / RAW_PER_DPS, 1e-9);
});

test('DualSenseProcessor : passage du compteur d’horloge à zéro sans saut', () => {
  const processor = new DualSenseProcessor();
  const rawZ = rawForDps(90);
  const firstTicks = 0xffffffff - 100_000;

  processor.process(REPORT_ID.USB_INPUT, makeGyroReport(0, 0, rawZ, firstTicks), 0);

  // 300 000 ticks plus tard, l'horloge 32 bits repasse par zéro.
  const wrappedTicks = (firstTicks + 300_000) >>> 0;
  assert.ok(wrappedTicks < firstTicks);
  // Horaire d'arrivée identique : si le repli horaire était utilisé, dt serait nul.
  const state = processor.process(
    REPORT_ID.USB_INPUT,
    makeGyroReport(0, 0, rawZ, wrappedTicks),
    0,
  );

  assertClose(state.motion.dt, 0.1, 1e-12);
  const expectedZ = Math.sin((state.motion.gyro.z * Math.PI / 180) * 0.05);
  assertClose(state.orientation.z, expectedZ, 1e-9);
  assert.ok(state.orientation.z > 0.07);
});

test('DualSenseProcessor : repli sur l’horaire d’arrivée si l’horloge saute', () => {
  const processor = new DualSenseProcessor({ maxStepSeconds: 0.2 });
  const rawZ = rawForDps(90);

  processor.process(REPORT_ID.USB_INPUT, makeGyroReport(0, 0, rawZ, 1000), 1000);
  // L'horloge capteur saute de plusieurs secondes : le delta est rejeté.
  const state = processor.process(
    REPORT_ID.USB_INPUT,
    makeGyroReport(0, 0, rawZ, 1000 + 30_000_000),
    1080,
  );

  assertClose(state.motion.dt, 0.08, 1e-12);
  assert.ok(state.orientation.z > 0.05);

  // Un écart d'arrivée énorme est plafonné par maxStepSeconds.
  const capped = processor.process(
    REPORT_ID.USB_INPUT,
    makeGyroReport(0, 0, rawZ, 1000 + 60_000_000),
    5000,
  );
  assertClose(capped.motion.dt, 0.2, 1e-12);
});

test('DualSenseProcessor : rapport Bluetooth réduit sans mouvement', () => {
  const processor = new DualSenseProcessor();
  const lite = new Uint8Array(9);
  lite[0] = 128;
  lite[1] = 128;
  lite[2] = 128;
  lite[3] = 128;
  lite[4] = 0x08;

  const state = processor.process(REPORT_ID.USB_INPUT, lite, 0);
  assert.equal(state.transport, 'bluetooth-lite');
  assert.equal(state.motion, null);
  assert.equal(state.orientation, undefined);
  assert.equal(processor.isCalibrating, false);
});

