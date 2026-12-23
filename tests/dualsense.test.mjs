import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DualSenseController,
  REPORT_ID,
  buildDemoInputReport,
  getGrantedDualSenseDevices,
  isDualSenseDevice,
  isWebHidSupported,
  requestDualSenseDevice,
} from '../src/index.js';
import {
  buildCalibrationReport,
  createNeutralInputData,
  writeInt16,
  writeUint32,
} from './helpers.mjs';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

class FakeHIDDevice extends EventTarget {
  constructor({ calibration = buildCalibrationReport(), productId = 0x0ce6, dataOnly = false } = {}) {
    super();
    this.vendorId = 0x054c;
    this.productId = productId;
    this.productName = 'Wireless Controller';
    this.opened = false;
    this.featureCalls = [];
    this._calibration = calibration;
    this._dataOnly = dataOnly;
    this.failFeature = false;
  }

  async open() {
    this.opened = true;
  }

  async close() {
    this.opened = false;
  }

  async getFeatureReport(reportId, reportLength) {
    this.featureCalls.push([reportId, reportLength]);
    if (this.failFeature) throw new Error('lecture 0x05 impossible');
    if (this._dataOnly) {
      return new DataView(
        this._calibration.buffer,
        this._calibration.byteOffset + 1,
        this._calibration.byteLength - 1,
      );
    }
    return new DataView(
      this._calibration.buffer,
      this._calibration.byteOffset,
      this._calibration.byteLength,
    );
  }

  emitInput(reportId, data) {
    const event = new Event('inputreport');
    event.reportId = reportId;
    event.data = new DataView(data.buffer, data.byteOffset, data.byteLength);
    event.device = this;
    this.dispatchEvent(event);
  }
}

function installFakeHid() {
  const hid = new EventTarget();
  hid.devices = [];
  hid.requested = null;
  hid.requestDevice = async (options) => {
    hid.requested = options;
    return hid.devices;
  };
  hid.getDevices = async () => hid.devices;
  // Le navigateur expose navigator.hid ; on reproduit la même forme.
  Object.defineProperty(globalThis, 'navigator', { value: { hid }, configurable: true });
  return hid;
}

function makeGyroUsbData(rawX, rawY, rawZ, ticks) {
  const data = createNeutralInputData();
  writeInt16(data, 15, rawX);
  writeInt16(data, 17, rawY);
  writeInt16(data, 19, rawZ);
  writeUint32(data, 27, ticks);
  return data;
}

test('détection WebHID et sélection du périphérique', async () => {
  const hid = installFakeHid();
  const dualsense = new FakeHIDDevice();
  const edge = new FakeHIDDevice({ productId: 0x0df2 });
  const other = new FakeHIDDevice({ productId: 0x1234 });
  hid.devices = [other, edge, dualsense];

  assert.equal(isWebHidSupported(), true);
  assert.equal(isDualSenseDevice(dualsense), true);
  assert.equal(isDualSenseDevice(edge), true);
  assert.equal(isDualSenseDevice(other), false);
  assert.equal(isDualSenseDevice(null), false);

  const granted = await getGrantedDualSenseDevices();
  assert.deepEqual(granted, [edge, dualsense]);

  hid.devices = [dualsense];
  const selected = await requestDualSenseDevice();
  assert.equal(selected, dualsense);
  assert.equal(hid.requested.filters.length, 2);
  assert.deepEqual(hid.requested.filters[0], { vendorId: 0x054c, productId: 0x0ce6 });
  assert.deepEqual(hid.requested.filters[1], { vendorId: 0x054c, productId: 0x0df2 });

  // Sélecteur fermé sans choix.
  hid.devices = [];
  assert.equal(await requestDualSenseDevice(), null);
});

test('DualSenseController : ouverture, calibration usine, flux et déconnexion', async () => {
  const hid = installFakeHid();
  const calibration = buildCalibrationReport({
    gyroPlus: [100, 200, 300],
    gyroMinus: [-100, -200, -300],
    speedPlus: 1000,
    speedMinus: 1000,
    accelPlus: [16384, 16384, 16384],
    accelMinus: [-16384, -16384, -16384],
  });
  const device = new FakeHIDDevice({ calibration });
  const pad = new DualSenseController();
  const states = [];
  const errors = [];
  const connections = [];
  const disconnections = [];
  pad.addEventListener('state', (event) => states.push(event.detail));
  pad.addEventListener('inputerror', (event) => errors.push(event.detail));
  pad.addEventListener('connect', (event) => connections.push(event.detail));
  pad.addEventListener('disconnect', (event) => disconnections.push(event.detail));

  assert.equal(pad.connected, false);
  assert.equal(pad.state, null);

  const returned = await pad.open(device);
  assert.equal(returned, pad);
  assert.equal(pad.connected, true);
  assert.equal(pad.device, device);
  assert.equal(pad.name, 'Wireless Controller');
  assert.equal(device.opened, true);
  assert.deepEqual(device.featureCalls, [[REPORT_ID.CALIBRATION_FEATURE, 41]]);
  assert.equal(pad.calibrationSource, 'device');
  assert.equal(pad.calibrationError, null);
  assert.equal(pad.calibration.gyro.axes[0].scaleDps, 10);
  assert.equal(pad.calibration.gyro.axes[1].scaleDps, 5);
  assert.equal(pad.calibration.accel.axes[0].scaleG, 1 / 16384);
  assert.equal(connections.length, 1);
  assert.equal(connections[0].calibration.source, 'device');

  // Premier rapport : gyro brut (10, -20, 30) → (100, -100, 100) °/s.
  device.emitInput(REPORT_ID.USB_INPUT, makeGyroUsbData(10, -20, 30, 0));
  assert.equal(states.length, 1);
  assert.equal(pad.state, states[0]);
  assert.equal(pad.transport, 'usb');
  assert.equal(states[0].motion.gyro.x, 100);
  assert.equal(states[0].motion.gyro.y, -100);
  assert.equal(states[0].motion.gyro.z, 100);
  assert.deepEqual(states[0].orientation, { x: 0, y: 0, z: 0, w: 1 });

  // Deuxième rapport 0,1 s plus tard : l'orientation est intégrée.
  device.emitInput(REPORT_ID.USB_INPUT, makeGyroUsbData(10, 20, 30, 300_000));
  assert.equal(states.length, 2);
  assert.ok(states[1].orientation.z > 0.05);
  assert.ok(Math.abs(states[1].orientation.w) < 1);

  // Les trames invalides déclenchent inputerror sans casser le flux.
  const bad = makeGyroUsbData(0, 0, 0, 600_000);
  device.emitInput(0x02, bad);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].reportId, 0x02);
  assert.equal(errors[0].error.code, 'UNSUPPORTED_REPORT');
  assert.equal(states.length, 2);

  // Un rapport simulé passe par le même pipeline.
  const demo = buildDemoInputReport(1.25, 7);
  device.emitInput(demo.reportId, demo.data);
  assert.equal(states.length, 3);
  assert.equal(states[2].sequence, 7);

  // Recentrage : trois échantillons, puis le biais constant est annulé.
  pad.recenter(3);
  assert.equal(pad.processor.isCalibrating, true);
  device.emitInput(REPORT_ID.USB_INPUT, makeGyroUsbData(50, 0, 0, 900_000));
  device.emitInput(REPORT_ID.USB_INPUT, makeGyroUsbData(50, 0, 0, 1_200_000));
  device.emitInput(REPORT_ID.USB_INPUT, makeGyroUsbData(50, 0, 0, 1_500_000));
  assert.equal(pad.processor.isCalibrating, false);
  const before = states.length;
  device.emitInput(REPORT_ID.USB_INPUT, makeGyroUsbData(50, 0, 0, 1_800_000));
  assert.equal(states.length, before + 1);
  const recentered = states.at(-1);
  assert.ok(Math.abs(recentered.motion.gyro.x) < 1e-9);
  assert.ok(Math.abs(recentered.orientation.x) < 1e-9);
  assert.ok(Math.abs(recentered.orientation.z) < 1e-9);

  // Fermeture demandée par la page.
  await pad.close();
  assert.equal(pad.connected, false);
  assert.equal(pad.state, null);
  assert.equal(pad.device, null);
  assert.equal(device.opened, false);
  assert.equal(disconnections.length, 1);

  // Plus aucun état après fermeture.
  device.emitInput(REPORT_ID.USB_INPUT, makeGyroUsbData(0, 0, 0, 2_100_000));
  assert.equal(states.length, before + 1);
});

test('DualSenseController : retrait physique de la manette', async () => {
  const hid = installFakeHid();
  const device = new FakeHIDDevice({ dataOnly: true });
  const pad = new DualSenseController();
  const disconnectEvents = [];
  pad.addEventListener('disconnect', (event) => disconnectEvents.push(event.detail));

  await pad.open(device);
  // DataView sans octet d'identifiant : la calibration doit quand même être lue.
  assert.equal(pad.calibrationSource, 'device');
  assert.equal(pad.calibration.gyro.axes[0].scaleDps, 10);

  const event = new Event('disconnect');
  event.device = device;
  hid.dispatchEvent(event);

  assert.equal(pad.connected, false);
  assert.equal(pad.state, null);
  assert.equal(disconnectEvents.length, 1);
  assert.equal(disconnectEvents[0].device, device);

  // Un périphérique qui n'est pas celui de la manette ne doit rien changer.
  const other = new FakeHIDDevice();
  const otherPad = new DualSenseController();
  await otherPad.open(other);
  const otherGone = new Event('disconnect');
  otherGone.device = new FakeHIDDevice();
  hid.dispatchEvent(otherGone);
  assert.equal(otherPad.connected, true);
  await otherPad.close();
});

test('DualSenseController : repli sur la calibration nominale si 0x05 échoue', async () => {
  installFakeHid();
  const device = new FakeHIDDevice();
  device.failFeature = true;
  const pad = new DualSenseController();
  const states = [];
  pad.addEventListener('state', (event) => states.push(event.detail));

  await pad.open(device);
  assert.equal(pad.connected, true);
  assert.equal(pad.calibrationSource, 'nominal');
  assert.ok(pad.calibrationError instanceof Error);
  assert.match(pad.calibrationError.message, /0x05/);

  // La lecture des entrées continue avec l'échelle nominale.
  device.emitInput(REPORT_ID.USB_INPUT, makeGyroUsbData(1024, 0, 0, 0));
  assert.equal(states.length, 1);
  assert.ok(Math.abs(states[0].motion.gyro.x - 1024 * (2048 / 32767)) < 1e-9);

  await pad.close();
});

test('DualSenseController : refus d’un périphérique non DualSense', async () => {
  installFakeHid();
  const other = new FakeHIDDevice({ productId: 0x1234 });
  const pad = new DualSenseController();

  await assert.rejects(() => pad.open(other), TypeError);
  assert.equal(pad.connected, false);
  assert.equal(other.opened, false);
});
