import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DualSenseProcessor,
  REPORT_ID,
  buildDemoInputReport,
  createNeutralInputData,
  parseInputReport,
} from '../src/index.js';

const BUTTON_NAMES = [
  'up',
  'right',
  'down',
  'left',
  'square',
  'cross',
  'circle',
  'triangle',
  'l1',
  'r1',
  'l2',
  'r2',
  'create',
  'options',
  'l3',
  'r3',
  'ps',
  'touchpad',
  'mute',
  'fnLeft',
  'fnRight',
  'paddleLeft',
  'paddleRight',
];

test('createNeutralInputData produit un état neutre valide', () => {
  const state = parseInputReport(REPORT_ID.USB_INPUT, createNeutralInputData());

  assert.equal(state.transport, 'usb');
  assert.equal(state.sticks.left.x, 0);
  assert.equal(state.sticks.left.y, 0);
  assert.equal(state.sticks.right.x, 0);
  assert.equal(state.sticks.right.y, 0);
  assert.equal(state.triggers.left.raw, 0);
  assert.equal(state.triggers.right.raw, 0);
  assert.ok(Object.values(state.buttons).every((pressed) => pressed === false));
  assert.equal(state.touchpad.points[0].active, false);
  assert.equal(state.touchpad.points[1].active, false);
  assert.equal(state.battery.capacity, 85);
});

test('le simulateur couvre toutes les entrées et reste physiquement cohérent', () => {
  const processor = new DualSenseProcessor();
  const seenButtons = new Set();
  const touched = [false, false];
  const mutedValues = new Set();
  let leftTriggerMin = 255;
  let leftTriggerMax = 0;
  let rightTriggerMin = 255;
  let rightTriggerMax = 0;
  let maxLeftStickX = 0;
  let maxRightStickY = 0;
  let maxGyroMagnitude = 0;
  let orientationChanged = false;

  for (let frame = 0; frame <= 420; frame += 1) {
    const t = frame * 0.02; // 0 à 8,4 s
    const report = buildDemoInputReport(t, frame);
    assert.equal(report.reportId, REPORT_ID.USB_INPUT);
    assert.equal(report.data.length, 63);

    const state = processor.process(report.reportId, report.data, t * 1000);
    assert.ok(state, `trame ${frame}`);
    assert.equal(state.transport, 'usb');
    assert.equal(state.sequence, frame & 0xff);
    assert.equal(state.battery.capacity, 85);
    assert.equal(state.audio.headphones, true);
    assert.equal(state.audio.microphone, true);
    mutedValues.add(state.audio.muted);

    for (const name of BUTTON_NAMES) {
      if (state.buttons[name]) seenButtons.add(name);
    }

    // Sticks normalisés et dans les bornes.
    for (const stick of [state.sticks.left, state.sticks.right]) {
      assert.ok(stick.x >= -1 && stick.x <= 1);
      assert.ok(stick.y >= -1 && stick.y <= 1);
      assert.ok(stick.rawX >= 0 && stick.rawX <= 255);
      assert.ok(stick.rawY >= 0 && stick.rawY <= 255);
    }
    maxLeftStickX = Math.max(maxLeftStickX, state.sticks.left.x);
    maxRightStickY = Math.max(maxRightStickY, state.sticks.right.y);

    // Gâchettes : cohérence valeur normalisée / brut / bouton numérique.
    for (const [trigger, rawKey] of [
      [state.triggers.left, 'l2'],
      [state.triggers.right, 'r2'],
    ]) {
      assert.ok(trigger.raw >= 0 && trigger.raw <= 255);
      assert.ok(Math.abs(trigger.value - trigger.raw / 255) < 1e-12);
      assert.equal(trigger.pressed, state.buttons[rawKey]);
    }
    leftTriggerMin = Math.min(leftTriggerMin, state.triggers.left.raw);
    leftTriggerMax = Math.max(leftTriggerMax, state.triggers.left.raw);
    rightTriggerMin = Math.min(rightTriggerMin, state.triggers.right.raw);
    rightTriggerMax = Math.max(rightTriggerMax, state.triggers.right.raw);

    // Accéléromètre : norme proche de 1 g.
    const accelNorm = Math.hypot(
      state.motion.accel.x,
      state.motion.accel.y,
      state.motion.accel.z,
    );
    assert.ok(Math.abs(accelNorm - 1) < 0.01, `norme accel ${accelNorm} à t=${t}`);

    // Gyroscope : non nul, non saturé.
    assert.deepEqual(
      Object.keys(state.motion.gyro),
      ['x', 'y', 'z'],
    );
    for (const value of Object.values(state.motion.gyro)) {
      assert.ok(Number.isFinite(value));
      assert.ok(Math.abs(value) < 250);
    }
    const gyroMagnitude = Math.hypot(
      state.motion.gyro.x,
      state.motion.gyro.y,
      state.motion.gyro.z,
    );
    maxGyroMagnitude = Math.max(maxGyroMagnitude, gyroMagnitude);

    // Pavé tactile : positions décodées identiques à celles générées.
    state.touchpad.points.forEach((point, index) => {
      if (!point.active) return;
      touched[index] = true;
      assert.ok(Number.isInteger(point.x) && point.x >= 0 && point.x < 1920);
      assert.ok(Number.isInteger(point.y) && point.y >= 0 && point.y < 1080);
      assert.ok(Math.abs(point.u - point.x / 1920) < 1e-12);
      assert.ok(Math.abs(point.v - point.y / 1080) < 1e-12);
    });

    // Orientation : quaternion unitaire, et elle s'écarte nettement de l'identité.
    const q = state.orientation;
    assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z, q.w) - 1) < 1e-9);
    if (Math.hypot(q.x, q.y, q.z) > 0.2) orientationChanged = true;
  }

  // Tous les boutons (y compris Edge) sont passés à l'état actif au moins une fois.
  assert.deepEqual([...seenButtons].sort(), [...BUTTON_NAMES].sort());

  // Les deux points tactiles deviennent actifs.
  assert.deepEqual(touched, [true, true]);

  // Les gâchettes balaient toute la plage utile.
  assert.ok(leftTriggerMin <= 20, `L2 min ${leftTriggerMin}`);
  assert.ok(leftTriggerMax >= 250, `L2 max ${leftTriggerMax}`);
  assert.ok(rightTriggerMin <= 20, `R2 min ${rightTriggerMin}`);
  assert.ok(rightTriggerMax >= 250, `R2 max ${rightTriggerMax}`);

  // Les sticks atteignent une valeur franche et le micro alterne.
  assert.ok(maxLeftStickX > 0.9, `stick gauche X max ${maxLeftStickX}`);
  assert.ok(maxRightStickY > 0.7, `stick droit Y max ${maxRightStickY}`);
  assert.deepEqual([...mutedValues].sort(), [false, true]);

  // Le gyroscope bouge assez pour l'aperçu WebGL.
  assert.ok(maxGyroMagnitude > 80, `gyro max ${maxGyroMagnitude}`);
  assert.equal(orientationChanged, true);
});
