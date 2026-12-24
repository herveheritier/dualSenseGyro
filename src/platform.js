/**
 * Détection du système d'exploitation et choix de la méthode de connexion.
 * Aucune dépendance : utilisable dans un navigateur ou dans Node.js.
 *
 * Le protocole HID est le même sur tous les systèmes, mais le mode de la
 * manette Bluetooth diffère :
 * - sous Linux, le pilote noyau hid-playstation lit le rapport de calibration
 *   0x05 et met la manette en mode complet (rapport 0x31) à sa place ;
 * - sous Windows (et macOS), aucun pilote noyau ne le fait : l'application
 *   doit lire elle-même le rapport 0x05 pour obtenir le gyroscope.
 */

export const OPERATING_SYSTEM = {
  LINUX: 'linux',
  WINDOWS: 'windows',
  MACOS: 'macos',
  OTHER: 'other',
};

export const CONNECTION_METHOD = {
  /** Linux : WebHID lit directement le flux complet préparé par le noyau. */
  WEBHID_HIDRAW: 'webhid-hidraw',
  /** Windows/macOS : WebHID lit le rapport 0x05 pour activer le mode complet. */
  WEBHID_FULL_MODE: 'webhid-fullmode',
};

function platformSources(nav) {
  const sources = [];
  if (!nav) return sources;
  try {
    if (typeof nav.userAgentData?.platform === 'string') sources.push(nav.userAgentData.platform);
  } catch {
    // userAgentData peut être absent ou restreint.
  }
  if (typeof nav.platform === 'string') sources.push(nav.platform);
  if (typeof nav.userAgent === 'string') sources.push(nav.userAgent);
  return sources;
}

/**
 * Détecte le système d'exploitation à partir de l'objet navigateur.
 *
 * @param {Navigator|object|null} [nav] objet à inspecter (par défaut `navigator`)
 * @returns {'linux'|'windows'|'macos'|'other'}
 */
export function detectOperatingSystem(nav) {
  const source =
    nav !== undefined ? nav : typeof navigator !== 'undefined' ? navigator : null;
  const candidates = platformSources(source);
  if (candidates.length === 0) return OPERATING_SYSTEM.OTHER;

  // Android se présente comme Linux dans l'agent utilisateur : ce n'est pas
  // un bureau et WebHID n'y lit pas le flux brut de la même façon.
  const joined = candidates.join(' ').toLowerCase();
  if (joined.includes('android')) return OPERATING_SYSTEM.OTHER;

  for (const candidate of candidates) {
    const text = candidate.toLowerCase();
    if (text.includes('win')) return OPERATING_SYSTEM.WINDOWS;
    if (text.includes('mac') || text.includes('darwin')) return OPERATING_SYSTEM.MACOS;
    if (text.includes('linux') || text.includes('x11') || text.includes('cros')) {
      return OPERATING_SYSTEM.LINUX;
    }
  }
  return OPERATING_SYSTEM.OTHER;
}

/**
 * Profil de connexion à utiliser pour un système donné.
 *
 * - `activateFullMode` : l'application doit lire le rapport de calibration 0x05
 *   pour faire passer une manette Bluetooth en rapport complet 0x31.
 * - `kernelDriverFullMode` : le pilote noyau (Linux) le fait déjà.
 *
 * @param {'linux'|'windows'|'macos'|'other'} [os]
 */
export function getConnectionMethod(os = detectOperatingSystem()) {
  switch (os) {
    case OPERATING_SYSTEM.LINUX:
      return {
        os,
        id: CONNECTION_METHOD.WEBHID_HIDRAW,
        label: 'WebHID · hidraw (Linux)',
        kernelDriverFullMode: true,
        activateFullMode: false,
        setup:
          "Installez la règle udev pour /dev/hidraw* (voir la section Linux du README), puis rebranchez la manette.",
      };
    case OPERATING_SYSTEM.WINDOWS:
      return {
        os,
        id: CONNECTION_METHOD.WEBHID_FULL_MODE,
        label: 'WebHID · mode complet 0x05 (Windows)',
        kernelDriverFullMode: false,
        activateFullMode: true,
        setup:
          'Fermez Steam, DS4Windows et HidHide, puis rebranchez la manette. Aucune règle système n’est nécessaire.',
      };
    case OPERATING_SYSTEM.MACOS:
      return {
        os,
        id: CONNECTION_METHOD.WEBHID_FULL_MODE,
        label: 'WebHID · mode complet 0x05 (macOS)',
        kernelDriverFullMode: false,
        activateFullMode: true,
        setup:
          'Fermez les autres applications qui utilisent la manette, puis rebranchez-la.',
      };
    default:
      return {
        os: OPERATING_SYSTEM.OTHER,
        id: CONNECTION_METHOD.WEBHID_FULL_MODE,
        label: 'WebHID · mode complet 0x05',
        kernelDriverFullMode: false,
        activateFullMode: true,
        setup:
          'Fermez les autres applications qui utilisent la manette, puis rebranchez-la.',
      };
  }
}
