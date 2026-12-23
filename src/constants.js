/**
 * Constantes du protocole HID Sony DualSense / DualSense Edge.
 * Aucune dépendance : ce module fonctionne dans un navigateur, un Web Worker
 * ou Node.js.
 */

export const SONY_VENDOR_ID = 0x054c;
export const DUALSENSE_PRODUCT_ID = 0x0ce6;
export const DUALSENSE_EDGE_PRODUCT_ID = 0x0df2;

/** Filtres à passer à navigator.hid.requestDevice(). */
export const DUALSHENSE_HID_FILTERS = [
  { vendorId: SONY_VENDOR_ID, productId: DUALSENSE_PRODUCT_ID },
  { vendorId: SONY_VENDOR_ID, productId: DUALSENSE_EDGE_PRODUCT_ID },
];

export const REPORT_ID = {
  /** Rapport d'entrée complet en USB (64 octets, ID compris). */
  USB_INPUT: 0x01,
  /** Rapport d'entrée complet en Bluetooth (78 octets, ID compris). */
  BLUETOOTH_INPUT: 0x31,
  /** Rapport de calibration (feature report, 41 octets, ID compris). */
  CALIBRATION_FEATURE: 0x05,
};

/** Tailles des données d'entrée SANS l'octet de report ID (format WebHID). */
export const USB_INPUT_DATA_LENGTH = 63;
export const BLUETOOTH_INPUT_DATA_LENGTH = 77;
/** Rapport Bluetooth réduit : ID 0x01, 9 octets de données, sans gyroscope. */
export const BLUETOOTH_LITE_INPUT_DATA_LENGTH = 9;
/** Données du feature report de calibration SANS l'octet de report ID. */
export const CALIBRATION_FEATURE_DATA_LENGTH = 40;

export const TOUCHPAD_WIDTH = 1920;
export const TOUCHPAD_HEIGHT = 1080;

/** Graine du CRC32 des rapports d'entrée Bluetooth. */
export const BLUETOOTH_INPUT_CRC_SEED = 0xa1;

/** Horloge capteur : 3 ticks par microseconde, soit 3 000 000 ticks/s. */
export const SENSOR_TICKS_PER_SECOND = 3_000_000;

/**
 * Échelles nominales utilisées si la calibration usine n'est pas disponible.
 * Elles reprennent les valeurs de repli du pilote Linux hid-playstation :
 * gyroscope ±2048 °/s et accéléromètre ±4 g sur toute la plage int16.
 */
export const GYRO_NOMINAL_DPS_PER_COUNT = 2048 / 32767;
export const ACCEL_NOMINAL_G_PER_COUNT = 4 / 32767;
