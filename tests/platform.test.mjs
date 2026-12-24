import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CONNECTION_METHOD,
  DualSenseController,
  OPERATING_SYSTEM,
  REPORT_ID,
  detectOperatingSystem,
  getConnectionMethod,
} from '../src/index.js';
import {
  buildBluetoothData,
  buildCalibrationReport,
  createNeutralInputData,
} from './helpers.mjs';

test('detectOperatingSystem reconnaît Linux, Windows, macOS et Android', () => {
  assert.equal(
    detectOperatingSystem({ userAgentData: { platform: 'Windows' }, platform: 'Win32' }),
    'windows',
  );
  assert.equal(detectOperatingSystem({ platform: 'Win32' }), 'windows');
  assert.equal(detectOperatingSystem({ platform: 'Linux x86_64' }), 'linux');
  assert.equal(
    detectOperatingSystem({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
      platform: 'Linux x86_64',
    }),
    'linux',
  );
  assert.equal(detectOperatingSystem({ platform: 'MacIntel' }), 'macos');
  assert.equal(
    detectOperatingSystem({
      userAgentData: { platform: 'Android' },
      userAgent: 'Mozilla/5.0 (Linux; Android 14) Mobile',
      platform: 'Linux armv8l',
    }),
    OPERATING_SYSTEM.OTHER,
  );
  assert.equal(detectOperatingSystem(null), OPERATING_SYSTEM.OTHER);
  assert.equal(detectOperatingSystem({}), OPERATING_SYSTEM.OTHER);
});

test('getConnectionMethod choisit la méthode adaptée au système', () => {
  const linux = getConnectionMethod(OPERATING_SYSTEM.LINUX);
  assert.equal(linux.id, CONNECTION_METHOD.WEBHID_HIDRAW);
  assert.equal(linux.activateFullMode, false);
  assert.equal(linux.kernelDriverFullMode, true);
  assert.ok(linux.label.length > 0);
  assert.ok(linux.setup.length > 0);

  const windows = getConnectionMethod(OPERATING_SYSTEM.WINDOWS);
  assert.equal(windows.id, CONNECTION_METHOD.WEBHID_FULL_MODE);
  assert.equal(windows.activateFullMode, true);
  assert.equal(windows.kernelDriverFullMode, false);
  assert.ok(windows.label.length > 0);
  assert.ok(windows.setup.length > 0);

  const mac = getConnectionMethod(OPERATING_SYSTEM.MACOS);
  assert.equal(mac.id, CONNECTION_METHOD.WEBHID_FULL_MODE);
  assert.equal(mac.activateFullMode, true);

  // Sans système reconnu, la variante qui active le mode complet reste sûre.
  const other = getConnectionMethod(OPERATING_SYSTEM.OTHER);
  assert.equal(other.activateFullMode, true);
});

class PlatformFakeDevice extends EventTarget {
  constructor({ calibration = buildCalibrationReport() } = {}) {
    super();
    this.vendorId = 0x054c;
    this.productId = 0x0ce6;
    this.productName = 'DualSense Wireless Controller';
    this.opened = false;
    this._calibration = calibration;
    this.getCalls = [];
    this.receiveCalls = [];
  }

  async open() {
    this.opened = true;
  }

  async close() {
    this.opened = false;
  }

  async getFeatureReport(reportId, reportLength) {
    this.getCalls.push([reportId, reportLength]);
    return new DataView(
      this._calibration.buffer,
      this._calibration.byteOffset,
      this._calibration.byteLength,
    );
  }

  async receiveFeatureReport(reportId) {
    this.receiveCalls.push(reportId);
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

function makeLiteData() {
  const lite = new Uint8Array(9);
  lite[0] = 128;
  lite[1] = 128;
  lite[2] = 128;
  lite[3] = 128;
  lite[4] = 0x08;
  return lite;
}

test('variante Windows : lecture de 0x05 par receiveFeatureReport et nouveau essai après un rapport réduit', async () => {
  const device = new PlatformFakeDevice();
  const pad = new DualSenseController({ platform: OPERATING_SYSTEM.WINDOWS });
  const states = [];
  const connections = [];
  pad.addEventListener('state', (event) => states.push(event.detail));
  pad.addEventListener('connect', (event) => connections.push(event.detail));

  assert.equal(pad.platform, 'windows');
  assert.equal(pad.method, CONNECTION_METHOD.WEBHID_FULL_MODE);

  await pad.open(device);
  assert.equal(pad.connected, true);
  assert.equal(pad.calibrationSource, 'device');
  // La variante Windows lit 0x05 via receiveFeatureReport (active le mode complet).
  assert.deepEqual(device.receiveCalls, [REPORT_ID.CALIBRATION_FEATURE]);
  assert.deepEqual(device.getCalls, []);
  assert.equal(connections[0].platform, 'windows');
  assert.equal(connections[0].method, CONNECTION_METHOD.WEBHID_FULL_MODE);

  // Un rapport réduit (sans gyroscope) déclenche un nouvel essai d'activation.
  device.emitInput(REPORT_ID.USB_INPUT, makeLiteData());
  assert.equal(states.length, 1);
  assert.equal(states[0].transport, 'bluetooth-lite');
  assert.equal(states[0].motion, null);
  await Promise.resolve();
  assert.deepEqual(device.receiveCalls, [
    REPORT_ID.CALIBRATION_FEATURE,
    REPORT_ID.CALIBRATION_FEATURE,
  ]);

  // Une seule tentative de repli par connexion.
  device.emitInput(REPORT_ID.USB_INPUT, makeLiteData());
  await Promise.resolve();
  assert.equal(device.receiveCalls.length, 2);

  // Le rapport Bluetooth complet arrive ensuite avec le gyroscope.
  const usbData = createNeutralInputData();
  device.emitInput(REPORT_ID.BLUETOOTH_INPUT, buildBluetoothData(usbData));
  const last = states.at(-1);
  assert.equal(last.transport, 'bluetooth');
  assert.notEqual(last.motion, null);
  assert.equal(states.length, 3);

  await pad.close();
});

test('variante Windows : repli sur getFeatureReport si receiveFeatureReport échoue', async () => {
  const device = new PlatformFakeDevice();
  device.receiveFeatureReport = async () => {
    throw new Error('receiveFeatureReport indisponible');
  };
  const pad = new DualSenseController({ platform: OPERATING_SYSTEM.WINDOWS });

  await pad.open(device);
  assert.equal(pad.calibrationSource, 'device');
  assert.equal(device.getCalls.length, 1);
  assert.deepEqual(device.getCalls[0], [REPORT_ID.CALIBRATION_FEATURE, 41]);
  await pad.close();
});

test('variante Linux : lecture directe par getFeatureReport, sans essai de mode complet', async () => {
  const device = new PlatformFakeDevice();
  const pad = new DualSenseController({ platform: OPERATING_SYSTEM.LINUX });

  assert.equal(pad.platform, 'linux');
  assert.equal(pad.method, CONNECTION_METHOD.WEBHID_HIDRAW);

  await pad.open(device);
  assert.deepEqual(device.getCalls, [[REPORT_ID.CALIBRATION_FEATURE, 41]]);
  assert.deepEqual(device.receiveCalls, []);

  device.emitInput(REPORT_ID.USB_INPUT, makeLiteData());
  await Promise.resolve();
  assert.deepEqual(device.receiveCalls, []);

  await pad.close();
});
