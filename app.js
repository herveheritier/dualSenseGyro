/**
 * Interface de test DualSense Lab.
 * Tout est branché sur les mêmes briques que celles exportées dans src/.
 */

import {
  DualSenseController,
  DualSenseProcessor,
  REPORT_ID,
  TOUCHPAD_HEIGHT,
  TOUCHPAD_WIDTH,
  buildDemoInputReport,
  createNeutralInputData,
  detectOperatingSystem,
  getConnectionMethod,
  getGrantedDualSenseDevices,
  isDualSenseDevice,
  isWebHidSupported,
  requestDualSenseDevice,
} from './src/index.js';
import { RotationView } from './webgl-view.js';

const $ = (id) => document.getElementById(id);

const els = {
  connPill: $('conn-pill'),
  connLabel: $('conn-label'),
  btnConnect: $('btn-connect'),
  btnDemo: $('btn-demo'),
  browserWarning: $('browser-warning'),
  errorBanner: $('error-banner'),
  errorText: $('error-text'),
  errorClose: $('error-close'),

  glCanvas: $('gl-canvas'),
  glFallback: $('gl-fallback'),
  btnRecenter: $('btn-recenter'),
  calBadge: $('cal-badge'),
  gyroX: $('gyro-x'),
  gyroY: $('gyro-y'),
  gyroZ: $('gyro-z'),
  gyroBarX: $('gyro-bar-x'),
  gyroBarY: $('gyro-bar-y'),
  gyroBarZ: $('gyro-bar-z'),
  accelX: $('accel-x'),
  accelY: $('accel-y'),
  accelZ: $('accel-z'),
  accelBarX: $('accel-bar-x'),
  accelBarY: $('accel-bar-y'),
  accelBarZ: $('accel-bar-z'),
  quatX: $('quat-x'),
  quatY: $('quat-y'),
  quatZ: $('quat-z'),
  quatW: $('quat-w'),

  stickLeftDot: $('stick-left-dot'),
  stickLeftVal: $('stick-left-val'),
  stickRightDot: $('stick-right-dot'),
  stickRightVal: $('stick-right-val'),
  triggerL2Fill: $('trigger-l2-fill'),
  triggerL2Val: $('trigger-l2-val'),
  triggerR2Fill: $('trigger-r2-fill'),
  triggerR2Val: $('trigger-r2-val'),

  touchCanvas: $('touch-canvas'),
  touchRows: [...document.querySelectorAll('.touch-row')],
  touchStates: [$('touch-1-state'), $('touch-2-state')],
  touchCoords: [$('touch-1-coords'), $('touch-2-coords')],

  battCapacity: $('battery-capacity'),
  battFill: $('battery-fill'),
  battBar: $('battery-bar'),
  battStatus: $('battery-status'),
  statTransport: $('stat-transport'),
  statSequence: $('stat-sequence'),
  statRate: $('stat-rate'),
  statClock: $('stat-clock'),
  statCalibration: $('stat-calibration'),
  statHeadphones: $('stat-headphones'),
  statMicrophone: $('stat-microphone'),
  statMuted: $('stat-muted'),
  statPlatform: $('stat-platform'),
};

const chips = [...document.querySelectorAll('.chip[data-btn]')].map((element) => ({
  element,
  name: element.dataset.btn,
}));

const TOUCH_COLORS = ['#4ee1d2', '#ffc66d'];
const TOUCH_GLOWS = ['rgba(78, 225, 210,', 'rgba(255, 198, 109,'];
const GYRO_BAR_MAX = 400; // °/s affichés pleine échelle
const ACCEL_BAR_MAX = 2.5; // g affichés pleine échelle

// L'application choisit la méthode de connexion selon le système détecté.
const detectedOs = detectOperatingSystem();
const connectionMethod = getConnectionMethod(detectedOs);

const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);

function fmtSigned(value, digits = 1) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const safe = Object.is(value, -0) ? 0 : value;
  const abs = Math.abs(safe).toFixed(digits);
  if (Number(abs) === 0) return (0).toFixed(digits);
  return `${safe > 0 ? '+' : '-'}${abs}`;
}

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

/* -------------------------------------------------------------------------- */
/* État de l'application                                                      */
/* -------------------------------------------------------------------------- */

let controller = null;
let demoRunning = false;
let demoProcessor = null;
let demoFrame = 0;
let demoStart = 0;
let glView = null;
let latestState = null;
let rate = 0;
let rateFrames = 0;
let rateWindowStart = 0;
let lastErrorMessage = '';
let lastFrameAt = 0;
let slowRenderingSince = 0;

const touchCtx = els.touchCanvas.getContext('2d');

function createInitialState() {
  const processor = new DualSenseProcessor();
  return processor.process(REPORT_ID.USB_INPUT, createNeutralInputData(), 0);
}

latestState = createInitialState();

function hasSource() {
  return demoRunning || Boolean(controller?.connected);
}

function activeProcessor() {
  if (demoRunning) return demoProcessor;
  return controller?.connected ? controller.processor : null;
}

/* -------------------------------------------------------------------------- */
/* Messages et erreurs                                                        */
/* -------------------------------------------------------------------------- */

function explainError(error) {
  if (typeof error === 'string') return error;
  switch (error?.name) {
    case 'NotAllowedError': {
      const detail = typeof error.message === 'string' ? error.message.trim() : '';
      if (/user gesture|activation/i.test(detail)) {
        return "Le navigateur a bloqué l'ouverture de la boîte de dialogue : cliquez directement sur Connecter, sans lancer l'action par script.";
      }
      if (/open the device|failed to open/i.test(detail)) {
        const hint =
          detectedOs === 'windows'
            ? "Sous Windows, fermez Steam, DS4Windows et HidHide, puis débranchez et rebranchez la manette (ou vérifiez l'appairage Bluetooth)."
            : detectedOs === 'linux'
              ? 'Sous Linux, vérifiez les droits de /dev/hidraw* (règles udev).'
              : 'Fermez les autres programmes qui utilisent la manette, puis rebranchez-la.';
        return `La manette est autorisée, mais le système n'a pas pu l'ouvrir${detail ? ` (${detail})` : ''}. ${hint}`;
      }
      return `Accès à la manette refusé par le navigateur ou le système${detail ? ` (${detail})` : ''}. Vérifiez l'autorisation HID du site, fermez les autres programmes qui utilisent la manette, puis réessayez.`;
    }
    case 'SecurityError':
      return "WebHID exige une page sécurisée : ouvrez cette page via http://localhost ou en HTTPS.";
    case 'NetworkError':
      return "Connexion à la manette impossible. Débranchez-la, rebranchez-la puis réessayez.";
    case 'NotSupportedError':
      return error.message;
    default:
      return error?.message || String(error);
  }
}

function showError(error) {
  const message = explainError(error);
  if (message === lastErrorMessage && !els.errorBanner.hidden) return;
  lastErrorMessage = message;
  els.errorText.textContent = message;
  els.errorBanner.hidden = false;
}

function hideError() {
  els.errorBanner.hidden = true;
  lastErrorMessage = '';
}

/* -------------------------------------------------------------------------- */
/* Débit de rapports                                                          */
/* -------------------------------------------------------------------------- */

function resetRate() {
  rate = 0;
  rateFrames = 0;
  rateWindowStart = 0;
}

function noteState(now) {
  if (!rateWindowStart) {
    rateWindowStart = now;
    rateFrames = 1;
    return;
  }
  rateFrames += 1;
  const elapsed = now - rateWindowStart;
  if (elapsed >= 500) {
    rate = Math.round((rateFrames * 1000) / elapsed);
    rateFrames = 0;
    rateWindowStart = now;
  }
}

/* -------------------------------------------------------------------------- */
/* Contrôles : connexion WebHID, démo, recentrage                              */
/* -------------------------------------------------------------------------- */

function syncControls() {
  const connected = Boolean(controller?.connected) && !demoRunning;
  const supported = isWebHidSupported();

  setText(els.btnConnect, connected ? 'Déconnecter' : 'Connecter');
  els.btnConnect.classList.toggle('is-connected', connected);
  els.btnConnect.disabled = !supported && !connected;

  setText(els.btnDemo, demoRunning ? 'Arrêter la démo' : 'Lancer la démo');
  els.btnDemo.classList.toggle('is-active', demoRunning);
  els.btnDemo.setAttribute('aria-pressed', String(demoRunning));

  els.connPill.classList.remove('pill-idle', 'pill-live', 'pill-demo');
  if (demoRunning) {
    els.connPill.classList.add('pill-demo');
    setText(els.connLabel, 'Démo en cours');
  } else if (connected) {
    els.connPill.classList.add('pill-live');
    setText(els.connLabel, 'Connectée');
  } else {
    els.connPill.classList.add('pill-idle');
    setText(els.connLabel, 'Déconnectée');
  }
}

function ensureController() {
  if (controller) return controller;
  controller = new DualSenseController({ platform: detectedOs });

  controller.addEventListener('connect', () => {
    resetRate();
    syncControls();
  });

  controller.addEventListener('state', (event) => {
    if (demoRunning) return;
    latestState = event.detail;
    noteState(performance.now());
  });

  controller.addEventListener('inputerror', (event) => {
    const { error, reportId } = event.detail;
    if (error?.code === 'AUDIO_REPORT') return;
    showError(`Trame 0x${Number(reportId).toString(16)} ignorée : ${error?.message ?? error}`);
  });

  controller.addEventListener('disconnect', () => {
    if (!demoRunning) {
      latestState = createInitialState();
    }
    resetRate();
    syncControls();
  });

  return controller;
}

async function connectDevice(device) {
  const pad = ensureController();
  latestState = createInitialState();
  await pad.open(device);
  resetRate();
  syncControls();
}

async function onConnectClick() {
  hideError();
  els.btnConnect.disabled = true;

  try {
    if (controller?.connected) {
      await controller.close();
      return;
    }

    if (demoRunning) stopDemo();

    if (!isWebHidSupported()) {
      showError(
        "WebHID n'est pas disponible dans ce navigateur. Utilisez Chrome, Edge ou Opera sur ordinateur, en HTTPS ou sur localhost.",
      );
      return;
    }

    setText(els.btnConnect, 'Sélection…');
    const device = await requestDualSenseDevice();
    if (!device) return; // sélecteur fermé sans choix
    await connectDevice(device);
  } catch (error) {
    if (error?.name !== 'NotFoundError') showError(error);
  } finally {
    els.btnConnect.disabled = !isWebHidSupported() && !controller?.connected;
    syncControls();
  }
}

function stopDemo() {
  demoRunning = false;
  demoProcessor = null;
  latestState = createInitialState();
  resetRate();
  slowRenderingSince = 0;
  syncControls();
  render(); // état neutre immédiat, sans attendre la prochaine image
}

async function onDemoClick() {
  hideError();

  if (demoRunning) {
    stopDemo();
    return;
  }

  if (controller?.connected) {
    try {
      await controller.close();
    } catch {
      // La déconnexion a déjà nettoyé l'état.
    }
  }

  latestState = createInitialState();
  demoProcessor = new DualSenseProcessor();
  demoFrame = 0;
  demoStart = performance.now();
  demoRunning = true;
  resetRate();
  syncControls();
}

function onRecenterClick() {
  const processor = activeProcessor();
  if (!processor) return;
  hideError();
  processor.recenter(60);
}

/* -------------------------------------------------------------------------- */
/* Rendu : mouvement                                                          */
/* -------------------------------------------------------------------------- */

function setCenteredBar(element, value, max) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    element.style.width = '0%';
    element.style.left = '50%';
    return;
  }
  const ratio = clamp(value / max, -1, 1);
  const width = Math.abs(ratio) * 50;
  element.style.width = `${width}%`;
  element.style.left = ratio >= 0 ? '50%' : `${50 - width}%`;
}

function renderMotion(state) {
  const motion = state.motion;

  if (glView) glView.render(state.orientation ?? null);

  setText(els.gyroX, motion ? fmtSigned(motion.gyro.x, 1) : '—');
  setText(els.gyroY, motion ? fmtSigned(motion.gyro.y, 1) : '—');
  setText(els.gyroZ, motion ? fmtSigned(motion.gyro.z, 1) : '—');
  setCenteredBar(els.gyroBarX, motion?.gyro.x, GYRO_BAR_MAX);
  setCenteredBar(els.gyroBarY, motion?.gyro.y, GYRO_BAR_MAX);
  setCenteredBar(els.gyroBarZ, motion?.gyro.z, GYRO_BAR_MAX);

  setText(els.accelX, motion ? fmtSigned(motion.accel.x, 2) : '—');
  setText(els.accelY, motion ? fmtSigned(motion.accel.y, 2) : '—');
  setText(els.accelZ, motion ? fmtSigned(motion.accel.z, 2) : '—');
  setCenteredBar(els.accelBarX, motion?.accel.x, ACCEL_BAR_MAX);
  setCenteredBar(els.accelBarY, motion?.accel.y, ACCEL_BAR_MAX);
  setCenteredBar(els.accelBarZ, motion?.accel.z, ACCEL_BAR_MAX);

  const q = state.orientation;
  setText(els.quatX, q ? q.x.toFixed(3) : '—');
  setText(els.quatY, q ? q.y.toFixed(3) : '—');
  setText(els.quatZ, q ? q.z.toFixed(3) : '—');
  setText(els.quatW, q ? q.w.toFixed(3) : '—');

  const processor = activeProcessor();
  const progress = processor?.calibrationProgress ?? null;
  els.calBadge.hidden = progress === null;
  if (progress !== null) {
    setText(els.calBadge, `Recentrage… ${Math.round(progress * 100)} %`);
  }
  els.btnRecenter.disabled = !hasSource() || !motion || !processor;
}

/* -------------------------------------------------------------------------- */
/* Rendu : entrées                                                            */
/* -------------------------------------------------------------------------- */

function renderInputs(state) {
  const buttons = state.buttons;
  for (const chip of chips) {
    chip.element.classList.toggle('is-on', Boolean(buttons[chip.name]));
  }

  const { left, right } = state.sticks;
  els.stickLeftDot.style.left = `${50 + left.x * 42}%`;
  els.stickLeftDot.style.top = `${50 - left.y * 42}%`;
  els.stickRightDot.style.left = `${50 + right.x * 42}%`;
  els.stickRightDot.style.top = `${50 - right.y * 42}%`;
  setText(els.stickLeftVal, `${fmtSigned(left.x, 2)} · ${fmtSigned(left.y, 2)}`);
  setText(els.stickRightVal, `${fmtSigned(right.x, 2)} · ${fmtSigned(right.y, 2)}`);

  const { left: l2, right: r2 } = state.triggers;
  els.triggerL2Fill.style.width = `${clamp(l2.value, 0, 1) * 100}%`;
  els.triggerR2Fill.style.width = `${clamp(r2.value, 0, 1) * 100}%`;
  setText(els.triggerL2Val, `${Math.round(clamp(l2.value, 0, 1) * 100)} %`);
  setText(els.triggerR2Val, `${Math.round(clamp(r2.value, 0, 1) * 100)} %`);
}

/* -------------------------------------------------------------------------- */
/* Rendu : pavé tactile                                                       */
/* -------------------------------------------------------------------------- */

function drawTouchpad(touchpad, idle) {
  const canvas = els.touchCanvas;
  if (!touchCtx) return;

  const rect = canvas.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelWidth = Math.max(1, Math.round(rect.width * dpr));
  const pixelHeight = Math.max(1, Math.round(rect.height * dpr));
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  const ctx = touchCtx;
  const w = rect.width;
  const h = rect.height;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Fond et grille 16 × 9 (120 × 120 unités brutes par case).
  const background = ctx.createLinearGradient(0, 0, w, h);
  background.addColorStop(0, '#07101d');
  background.addColorStop(1, '#0a1324');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, w, h);

  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.11)';
  ctx.beginPath();
  for (let col = 1; col < 16; col += 1) {
    const x = Math.round((col / 16) * w) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
  }
  for (let row = 1; row < 9; row += 1) {
    const y = Math.round((row / 9) * h) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  // Légende discrète en haut à droite.
  const smallFont = Math.max(9, Math.round(w * 0.024));
  ctx.font = `600 ${smallFont}px ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = 'rgba(144, 162, 192, 0.7)';
  ctx.fillText('X 0–1920 · Y 0–1080', w - 10, 9);

  // Message central : inactif, indisponible, ou aucun contact.
  let message = null;
  if (!touchpad) {
    message = idle ? 'Connectez une manette ou lancez la démo' : 'Pavé tactile indisponible sur ce rapport';
  } else if (!touchpad.points.some((point) => point.active)) {
    message = 'En attente de contact';
  }

  if (message) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `600 ${Math.max(11, Math.round(w * 0.032))}px ui-sans-serif, system-ui, sans-serif`;
    ctx.fillStyle = touchpad ? 'rgba(144, 162, 192, 0.72)' : 'rgba(144, 162, 192, 0.9)';
    ctx.fillText(message, w / 2, h / 2);
  }

  if (!touchpad) return;

  touchpad.points.forEach((point, index) => {
    if (!point.active) return;
    const x = clamp(point.x / TOUCHPAD_WIDTH, 0, 1) * w;
    const y = clamp(point.y / TOUCHPAD_HEIGHT, 0, 1) * h;
    const radius = clamp(Math.min(w, h) * 0.075, 15, 26);
    const color = TOUCH_COLORS[index];

    const glow = ctx.createRadialGradient(x, y, 0, x, y, radius * 2.2);
    glow.addColorStop(0, `${TOUCH_GLOWS[index]} 0.3)`);
    glow.addColorStop(1, `${TOUCH_GLOWS[index]} 0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(x, y, radius * 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, radius * 0.46, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#04121f';
    ctx.font = `700 ${Math.round(radius * 0.62)}px ui-sans-serif, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), x, y + 0.5);
  });
}

function renderTouch(state, idle) {
  const touchpad = state.touchpad;

  for (let index = 0; index < 2; index += 1) {
    const point = touchpad?.points[index] ?? null;
    const active = Boolean(point?.active);
    const activeState = idle ? false : active;
    const row = els.touchRows[index];
    const stateElement = els.touchStates[index];
    const coordsElement = els.touchCoords[index];

    row.classList.toggle('is-active', activeState);
    stateElement.classList.toggle('is-active', activeState);

    if (idle) {
      setText(stateElement, '—');
      setText(coordsElement, '—');
    } else if (!touchpad) {
      setText(stateElement, 'N/D');
      setText(coordsElement, '—');
    } else if (active) {
      setText(stateElement, 'Actif');
      setText(coordsElement, `x ${point.x} · y ${point.y}`);
    } else {
      setText(stateElement, 'Libre');
      setText(coordsElement, '—');
    }
  }

  drawTouchpad(idle ? null : touchpad, idle);
}

/* -------------------------------------------------------------------------- */
/* Rendu : statut                                                             */
/* -------------------------------------------------------------------------- */

const BATTERY_LABELS = {
  discharging: 'Sur batterie',
  charging: 'En charge',
  full: 'Pleine',
  error: 'Erreur de charge',
  unknown: 'Inconnu',
};

const TRANSPORT_LABELS = {
  usb: 'USB',
  bluetooth: 'Bluetooth',
  'bluetooth-lite': 'Bluetooth réduit',
};

function renderStatus(state, idle) {
  const battery = idle ? null : state.battery;

  if (battery && typeof battery.capacity === 'number') {
    setText(els.battCapacity, `${battery.capacity} %`);
    els.battFill.style.width = `${battery.capacity}%`;
    els.battBar.style.width = `${battery.capacity}%`;
    els.battFill.classList.toggle(
      'is-low',
      battery.capacity <= 20 && battery.status !== 'charging' && battery.status !== 'full',
    );
    els.battFill.classList.toggle('is-charging', battery.status === 'charging');
    setText(els.battStatus, BATTERY_LABELS[battery.status] ?? 'Inconnu');
    els.battStatus.className = 'battery-status';
    if (battery.status === 'charging') els.battStatus.classList.add('is-charging');
    if (battery.status === 'full') els.battStatus.classList.add('is-full');
    if (battery.status === 'error') els.battStatus.classList.add('is-error');
  } else {
    setText(els.battCapacity, battery ? '—' : 'Indisponible');
    els.battFill.style.width = '0%';
    els.battBar.style.width = '0%';
    els.battFill.classList.remove('is-low', 'is-charging');
    setText(els.battStatus, battery ? 'Inconnu' : 'En attente');
    els.battStatus.className = 'battery-status';
  }

  if (idle) {
    setText(els.statTransport, '—');
    setText(els.statSequence, '—');
    setText(els.statRate, '—');
    setText(els.statClock, '—');
    setText(els.statCalibration, '—');
    setText(els.statHeadphones, '—');
    setText(els.statMicrophone, '—');
    setText(els.statMuted, '—');
    return;
  }

  const transport = TRANSPORT_LABELS[state.transport] ?? state.transport ?? '—';
  setText(els.statTransport, demoRunning ? 'Démo (USB simulé)' : transport);
  setText(els.statSequence, state.sequence === null ? '—' : `#${String(state.sequence).padStart(3, '0')}`);
  setText(els.statRate, rate > 0 ? `${rate} i/s` : '—');
  setText(
    els.statClock,
    state.motion ? `${(state.motion.timestampUs / 1_000_000).toFixed(2)} s` : '—',
  );

  const processor = activeProcessor();
  if (processor) {
    if (processor.calibration.source === 'device') {
      setText(els.statCalibration, 'Usine (0x05)');
    } else if (controller?.connected && controller.calibrationError) {
      setText(els.statCalibration, 'Nominale (repli)');
    } else {
      setText(els.statCalibration, 'Nominale');
    }
  } else {
    setText(els.statCalibration, '—');
  }

  const audio = state.audio;
  setText(els.statHeadphones, audio ? (audio.headphones ? 'Branché' : 'Aucun') : '—');
  setText(els.statMicrophone, audio ? (audio.microphone ? 'Branché' : 'Aucun') : '—');
  setText(els.statMuted, audio ? (audio.muted ? 'Oui' : 'Non') : '—');
}

/* -------------------------------------------------------------------------- */
/* Boucle de rendu                                                            */
/* -------------------------------------------------------------------------- */

function render() {
  const state = latestState;
  const idle = !hasSource();
  renderMotion(state);
  renderInputs(state);
  renderTouch(state, idle);
  renderStatus(state, idle);
}

/**
 * Coupe l'aperçu 3D si le rendu WebGL fait durablement chuter la cadence
 * (machine sans accélération graphique, pilote logiciel...). Les capteurs et
 * les autres entrées continuent à se mettre à jour à la cadence de la page.
 */
function disableGlPreview() {
  if (glView) {
    try {
      glView.gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Le contexte est peut-être déjà perdu : le masquer suffit.
    }
  }
  glView = null;
  slowRenderingSince = 0;
  els.glCanvas.hidden = true;
  els.glFallback.hidden = false;
  els.glFallback.textContent =
    "Aperçu 3D désactivé : WebGL ne tient pas la cadence sur cet appareil. Les valeurs des capteurs restent lisibles.";
}

function frame(now) {
  const frameDelta = lastFrameAt ? now - lastFrameAt : 0;
  lastFrameAt = now;

  if (glView && hasSource() && frameDelta > 0) {
    if (frameDelta > 90) {
      if (!slowRenderingSince) slowRenderingSince = now;
    } else if (frameDelta < 50) {
      slowRenderingSince = 0;
    }
    if (slowRenderingSince && now - slowRenderingSince > 1200) {
      disableGlPreview();
    }
  } else if (!hasSource()) {
    slowRenderingSince = 0;
  }

  if (demoRunning && demoProcessor) {
    const elapsed = Math.max(0, (now - demoStart) / 1000);
    const report = buildDemoInputReport(elapsed, demoFrame);
    demoFrame += 1;
    try {
      const state = demoProcessor.process(report.reportId, report.data, now);
      if (state) {
        latestState = state;
        noteState(now);
      }
    } catch (error) {
      showError(error);
      stopDemo();
    }
  }

  render();
  requestAnimationFrame(frame);
}

/* -------------------------------------------------------------------------- */
/* Initialisation                                                             */
/* -------------------------------------------------------------------------- */

function init() {
  try {
    glView = new RotationView(els.glCanvas);
  } catch (error) {
    glView = null;
    els.glCanvas.hidden = true;
    els.glFallback.hidden = false;
    els.glFallback.textContent = `WebGL n'est pas disponible (${error.message}). Les valeurs des capteurs restent lisibles.`;
  }

  setText(els.statPlatform, connectionMethod.label);

  if (!isWebHidSupported()) {
    els.browserWarning.hidden = false;
    els.btnConnect.disabled = true;
    els.btnConnect.title = 'WebHID est indisponible dans ce navigateur.';
  }

  els.btnConnect.addEventListener('click', () => {
    onConnectClick().catch((error) => showError(error));
  });
  els.btnDemo.addEventListener('click', () => {
    onDemoClick().catch((error) => showError(error));
  });
  els.btnRecenter.addEventListener('click', onRecenterClick);
  els.errorClose.addEventListener('click', hideError);

  document.addEventListener('visibilitychange', () => {
    // Évite un grand saut d'horloge après un onglet laissé en arrière-plan.
    if (document.visibilityState === 'visible' && demoRunning) {
      demoStart = performance.now();
      lastFrameAt = 0;
      slowRenderingSince = 0;
      resetRate();
    }
  });

  syncControls();
  requestAnimationFrame(frame);

  // Reconnexion automatique des manettes déjà autorisées sur cette origine.
  if (isWebHidSupported()) {
    navigator.hid.addEventListener('connect', (event) => {
      if (!isDualSenseDevice(event.device) || demoRunning || controller?.connected) return;
      connectDevice(event.device).catch((error) => {
        if (error?.name !== 'NotFoundError') showError(error);
        syncControls();
      });
    });

    getGrantedDualSenseDevices()
      .then(async (devices) => {
        if (!devices.length || demoRunning || controller?.connected) return;
        try {
          await connectDevice(devices[0]);
          hideError();
        } catch (error) {
          if (error?.name !== 'NotFoundError') showError(error);
          syncControls();
        }
      })
      .catch(() => {
        // getDevices() peut échouer hors contexte sécurisé : le bouton reste disponible.
      });
  }
}

init();
