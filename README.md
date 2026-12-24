# DualSense Lab — gyroscope et entrées WebHID, sans dépendance

Briques JavaScript réutilisables pour lire le **gyroscope**, l'**accéléromètre** et
**toutes les entrées** d'une manette Sony DualSense (ou DualSense Edge) dans un
navigateur, via **WebHID**, sous **Linux** et sous **Windows**. L'application
détecte le système et choisit la méthode adaptée. Le tout sans bibliothèque
externe, sans build et sans serveur applicatif. Une page de test WebGL est incluse.

## Démarrage rapide

```bash
python3 -m http.server 8080
# puis ouvrir http://localhost:8080 dans Chrome, Edge ou Opera (ordinateur)
```

- **Connecter** ouvre le sélecteur WebHID puis lit la manette (calibration incluse).
- **Lancer la démo** fait tourner un simulateur de manette : la page est utilisable
  sans matériel, y compris dans un navigateur sans WebHID.
- **Recentrer** remet le cube à l'identité et mesure le biais gyro sur les 60
  rapports suivants : gardez la manette immobile pendant cette fraction de seconde.

WebHID exige un **contexte sécurisé** : `http://localhost` ou HTTPS. Il fonctionne
dans les navigateurs Chromium sur ordinateur ; Firefox et Safari ne l'exposent pas.
Un accès au fichier en `file://` ne suffit pas en général.

## Linux : si la manette ne s'ouvre pas

Symptômes : après avoir cliqué **Connecter** et autorisé la manette dans la boîte de
dialogue, la page affiche **« La manette est autorisée, mais le système n'a pas pu
l'ouvrir (Failed to open the device.) »** ou **« Accès à la manette refusé »**.
La manette marche pourtant en jeu normal.

C'est presque toujours un problème de droits sur `/dev/hidraw*`. Le jeu standard
passe par `/dev/input/event*`, mais WebHID ouvre un autre fichier, souvent réservé à
`root` par défaut. Le message d'erreur du système est `Failed to open the device`.

### Étapes de résolution (Fedora, Ubuntu, etc.)

1. **Vérifier le fichier et ses droits.**

   ```bash
   ls -l /dev/hidraw*
   for f in /sys/class/hidraw/hidraw*/device/uevent; do echo "$f"; grep -E "HID_NAME|HID_ID" "$f"; done
   ```

   Repérez la ligne `HID_NAME=DualSense Wireless Controller` et notez le numéro
   `hidrawX` associé. Si le fichier est `crw------- root root`, seul `root` peut
   l'ouvrir : passez à l'étape 2.

   Note : `HID_ID` commençant par `0005` signifie Bluetooth, `0003` signifie USB.
   La règle ci-dessous couvre les deux.

2. **Installer la règle udev** (une seule fois, avec `sudo`) :

   ```bash
   sudo tee /etc/udev/rules.d/70-dualsense.rules >/dev/null <<'EOF'
   # DualSense / DualSense Edge en USB
   KERNEL=="hidraw*", ATTRS{idVendor}=="054c", ATTRS{idProduct}=="0ce6", MODE="0660", TAG+="uaccess"
   KERNEL=="hidraw*", ATTRS{idVendor}=="054c", ATTRS{idProduct}=="0df2", MODE="0660", TAG+="uaccess"

   # DualSense / DualSense Edge en Bluetooth (le parent n'est pas un périphérique USB)
   KERNEL=="hidraw*", KERNELS=="*054C:0CE6*", MODE="0660", TAG+="uaccess"
   KERNEL=="hidraw*", KERNELS=="*054C:0DF2*", MODE="0660", TAG+="uaccess"
   EOF
   sudo udevadm control --reload-rules
   sudo udevadm trigger --subsystem-match=hidraw
   sudo udevadm trigger --subsystem-match=usb
   ```

   Les règles Bluetooth sont indispensables : en Bluetooth, le fichier `hidraw`
   n'a pas de parent USB, et la règle `ATTRS{idVendor}` ne s'applique pas.

3. **Reconnecter la manette.** Débranchez-la puis rebranchez-la en USB, ou
   éteignez-la (maintien du bouton PS environ 10 s) puis rallumez-la.

4. **Vérifier.**

   ```bash
   ls -l /dev/hidraw*
   getfacl /dev/hidraw* 2>/dev/null | grep -E "file:|$USER"
   ```

   Le `hidraw` de la manette doit afficher un `+` à la fin des droits, et `getfacl`
   doit montrer `user:<votre_nom>:rw-`. Rechargez la page et cliquez **Connecter**.

### Si l'erreur reste

- **Navigateur en Snap ou Flatpak** : le bac à sable bloque souvent `/dev/hidraw`
  même avec les bons droits. Utilisez un paquet classique (`.deb`, `.rpm`) ou
  Google Chrome. Pour Flatpak : `flatpak override --user --device=all org.chromium.Chromium`.
- **Autre programme** : fermez Steam, les outils de manette et les autres onglets
  qui utilisent la manette, puis réessayez.
- **Pilote noyau** : vérifiez `lsmod | grep playstation` et `dmesg | tail -30` après
  rebranchement. Le noyau Linux 5.12 ou plus est nécessaire.

## Windows : méthode et dépannage

Sous Windows, aucun pilote noyau ne lit la calibration ni ne bascule une manette
Bluetooth en rapport complet. L'application détecte le système (`src/platform.js`) et
utilise la **variante Windows** : à l'ouverture, elle lit le feature report `0x05`
(`receiveFeatureReport`, repli sur `getFeatureReport`). Cette lecture active le mode
complet (rapport `0x31`) et fournit la calibration usine. Sous Linux, `hid-playstation`
fait déjà ce basculement ; l'application lit seulement la calibration. Si une manette
Bluetooth Windows reste en rapport réduit (`0x01`, 9 octets, sans gyroscope),
l'application retente une fois la lecture `0x05`.

Aucune règle système ni droit administrateur n'est nécessaire sous Windows.

### Si la manette ne s'ouvre pas ou reste sans gyroscope

- **Liste vide ou « Failed to open the device »** : fermez Steam, DS4Windows et
  HidHide (et tout autre outil ou onglet qui utilise la manette), puis débranchez-la
  et rebranchez-la. Vérifiez aussi l'autorisation HID du site (icône du cadenas →
  paramètres du site → appareils HID).
- **« Bluetooth réduit » dans Type de liaison** : la manette n'a pas basculé en mode
  complet. Éteignez-la (bouton PS maintenu environ 10 s), rallumez-la, ou supprimez
  puis réappairez-la dans les paramètres Bluetooth de Windows, puis cliquez
  **Connecter**.
- **Câble** : utilisez un câble USB de données, pas un câble de charge seule.
- **Navigateur** : Chrome ou Edge en contexte sécurisé (`http://localhost` ou HTTPS).
- **macOS** : même méthode que Windows (lecture `0x05` pour le mode complet).

## Ce qui est lu

| Famille | Détails |
| --- | --- |
| Sticks | Gauche et droit, `x`/`y` normalisés dans `[-1, 1]` (Y vers le haut) et valeurs brutes 0–255 |
| Gâchettes | L2 et R2 analogiques (0–255, `value` 0–1) et bits numériques `l2`/`r2` |
| Boutons | Carré, croix, cercle, triangle, L1, R1, L3, R3, Créer, Options, PS, clic du pavé tactile, micro |
| Croix directionnelle | Huit directions + relâchée, exposées en quatre booléens `up`, `down`, `left`, `right` |
| DualSense Edge | `fnLeft`, `fnRight`, `paddleLeft`, `paddleRight` |
| Pavé tactile | Deux points de contact : actif, identifiant, `x`/`y` bruts (1920 × 1080), `u`/`v` normalisés, horodatage tactile |
| Gyroscope | Brut (`gyroRaw`), calibré en °/s (`gyro`), horodatage capteur |
| Accéléromètre | Brut (`accelRaw`), calibré en g (`accel`) |
| Statut | Batterie (niveau, charge, capacité estimée), casque, micro casque, micro coupé |

Ne sont pas décodés : le flux audio du microphone, les retours d'état des effets de
gâchettes et les commandes sortantes (LED, vibrations, gâchettes adaptatives, audio).
Ce sont des sorties ou des statuts internes, pas des entrées de jeu.

## Arborescence

```text
index.html, styles.css, app.js   Interface de test (mode WebHID + mode démo)
webgl-view.js                    Cube WebGL d'exemple, alimenté par le quaternion
src/
  constants.js                   IDs, filtres WebHID, tailles, échelles nominales
  report.js                      Analyse pure des trames et de la calibration, CRC32
  motion.js                      Quaternion, intégration gyroscopique, matrice 4×4
  processor.js                   Recentrage, pas de temps, état enrichi
  platform.js                    Détection de l'OS et méthode de connexion (Linux/Windows)
  dualsense.js                   Connexion WebHID, mode complet 0x05, événements
  simulator.js                   Générateur de rapports pour la démo et les tests
  index.js                       Point d'entrée : exporte toutes les briques
tests/                           Tests Node sans dépendance (node:test)
```

## Réutiliser dans un projet WebGL

### 1. Avec WebHID : la voie la plus simple

```js
import {
  DualSenseController,
  requestDualSenseDevice,
  quaternionToMat4,
} from './src/index.js';

const pad = new DualSenseController();

pad.addEventListener('state', (event) => {
  const { motion, orientation, buttons, sticks, triggers, touchpad, battery } = event.detail;

  // motion.gyro  : { x, y, z } en °/s
  // motion.accel : { x, y, z } en g
  // orientation  : quaternion { x, y, z, w }
  const modelMatrix = quaternionToMat4(orientation); // Float32Array colonne-major

  // gl.uniformMatrix4fv(location, false, modelMatrix);
});

const device = await requestDualSenseDevice(); // à appeler depuis un clic
if (device) await pad.open(device); // choisit la méthode Linux ou Windows toute seule

// Plus tard
pad.recenter(60); // recentre l'orientation et mesure le biais gyro
await pad.close();
```

`DualSenseController` émet aussi `connect`, `disconnect` et `inputerror`
(`detail = { error, reportId }`). `open()` lit le feature report de calibration
`0x05` ; si cette lecture échoue, l'échelle nominale est utilisée et
`controller.calibrationError` contient la cause. Le système est détecté
automatiquement (`controller.platform`, `controller.method`) ou imposé avec
`new DualSenseController({ platform: 'windows' })`.

### 2. Sans WebHID : vos propres trames

`DualSenseProcessor` ne dépend d'aucun transport. Il accepte exactement le format
WebHID (`reportId` séparé, données sans l'octet d'identifiant) :

```js
import { DualSenseProcessor, REPORT_ID } from './src/index.js';

const processor = new DualSenseProcessor();

// data : Uint8Array de 63 octets (USB), 77 octets (Bluetooth 0x31) ou 9 octets (0x31 réduit)
function onReport(reportId, data, nowMs) {
  try {
    const state = processor.process(reportId, data, nowMs);
    if (state?.motion) {
      // state.motion.gyro ( °/s ), state.motion.accel ( g ), state.orientation (quaternion)
    }
  } catch (error) {
    // error.code : UNSUPPORTED_REPORT, UNSUPPORTED_LENGTH, CRC_MISMATCH...
  }
}
```

Pour un flux déjà complet (identifiant compris), utiliser
`parseFullInputReport(bytes)`. Pour un besoin encore plus bas niveau, combiner
`parseInputReport()` et `new MotionTracker()`.

## État produit par `parseInputReport` / `DualSenseProcessor`

```js
{
  transport: 'usb' | 'bluetooth' | 'bluetooth-lite',
  reportId: 0x01 | 0x31,
  sequence: 0..255 | null,            // compteur de trame
  buttons: {
    up, right, down, left,
    square, cross, circle, triangle,
    l1, r1, l2, r2, create, options, l3, r3,
    ps, touchpad, mute,
    fnLeft, fnRight, paddleLeft, paddleRight,
  },                                  // 23 booléens
  sticks: {
    left:  { x, y, rawX, rawY },      // x, y dans [-1, 1] ; Y vers le haut
    right: { x, y, rawX, rawY },
  },
  triggers: {
    left:  { raw, value, pressed },   // raw 0..255, value 0..1
    right: { raw, value, pressed },
  },
  touchpad: {
    points: [
      { active, id, x, y, u, v },     // x/y : 0..1920 / 0..1080 ; u/v : 0..1
      { active, id, x, y, u, v },
    ],
    timestamp,
  } | null,
  motion: {
    gyroRaw:  { x, y, z },            // counts int16
    accelRaw: { x, y, z },
    gyro:     { x, y, z },            // °/s (biais de recentrage retranché)
    accel:    { x, y, z },            // g
    timestampTicks,                   // horloge capteur, 3 ticks par µs
    timestampUs,
    dt,                               // secondes depuis le rapport précédent (processor)
  } | null,
  battery: {
    raw, level, state, status, capacity, charging, full,
  } | null,
  audio: { headphones, microphone, muted } | null,
  orientation: { x, y, z, w },        // ajouté par DualSenseProcessor (quaternion)
}
```

En Bluetooth réduit (`bluetooth-lite`), `motion`, `touchpad`, `battery` et `audio`
valent `null` : ce rapport de 10 octets ne contient que sticks, boutons, croix et
gâchettes analogiques.

## Comportement du gyroscope

- **Axes** : `x` = tangage, `y` = lacet, `z` = roulis, dans le repère de la manette.
  Les axes sont utilisés directement comme axes WebGL (X à droite, Y en haut, Z vers
  l'observateur). Pour un autre repère, appliquer une rotation de base au quaternion.
- **Calibration usine** : le feature report `0x05` est lu à l'ouverture. Les formules
  sont celles de `hid-playstation` (Linux) :
  - gyro : `°/s = raw × (speed_plus + speed_minus) / (|plus − bias| + |minus − bias|)` ;
  - accel : `g = (raw − (plus − range/2)) × 2 / range`, avec `range = plus − minus`.
  Un dénominateur nul ou une lecture impossible retombe sur l'échelle nominale
  (`2048 / 32767` °/s par count, `4 / 32767` g par count).
- **Biais et recentrage** : comme le pilote Linux, le biais gyro de la calibration
  n'est pas retranché de chaque mesure. `processor.recenter(60)` mesure la moyenne
  du gyro sur les prochains rapports et la retranche ensuite ; c'est la méthode à
  privilégier pour un contrôle à la manette. `recenter(0)` remet seulement le biais
  et l'orientation à zéro.
- **Intégration** : `q ← q ⊗ Δq` avec `Δq = (axe × sin(|ω|·dt/2), cos(|ω|·dt/2))`,
  où `ω` est en rad/s. Le pas de temps vient de l'horloge capteur (ticks de 1/3 µs,
  gestion du rebouclage 32 bits) ; l'horaire d'arrivée sert de repli si elle saute.
  Le pas est plafonné à 0,1 s par défaut (`maxStepSeconds`).
- **Dérive** : l'orientation est intégrée par gyroscope seul, sans fusion avec
  l'accéléromètre. Le lacet dérive donc lentement. Pour un suivi plus long, ajouter
  un filtre complémentaire ou un magnétomètre dans votre projet.
- **Limite du 60 Hz en démo** : le simulateur produit une trame par image
  d'affichage ; la manette réelle en produit environ 250 à 500 par seconde.

## Format HID et compatibilité

| Rapport | Taille | Contenu |
| --- | --- | --- |
| USB `0x01` | 64 octets (ID compris) | Payload complet à partir de l'octet 1 |
| Bluetooth `0x31` | 78 octets (ID compris) | En-tête à l'octet 1, payload à partir de l'octet 2, CRC32 aux octets 74–77 |
| Bluetooth `0x01` réduit | 10 octets (ID compris) | Sticks, croix, boutons, gâchettes ; aucun capteur |
| Feature `0x05` | 41 octets (ID compris) | Calibration usine |

- WebHID fournit `event.reportId` et `event.data` **sans** l'octet d'identifiant ;
  c'est le format attendu par `parseInputReport(reportId, data)`.
- En Bluetooth, le CRC32 est calculé sur `[graine 0xA1, 0x31, octets 1..73]` et
  stocké en little-endian. Une trame audio (bit 1 de l'octet de tête) est ignorée
  et `parseInputReport` renvoie `null`.
- Les manettes DualSense et DualSense Edge sont reconnues (`054c:0ce6` et
  `054c:0df2`). Sur une DualSense standard, les quatre champs Edge restent `false`.
- La lecture de la calibration `0x05` à l'ouverture demande aussi à la manette
  Bluetooth de passer au rapport complet `0x31` (comportement documenté du firmware).
  Si un modèle ou un adaptateur reste en rapport réduit, les sticks, boutons et
  gâchettes fonctionnent, mais `motion`, `touchpad` et `battery` restent `null`.

Références de protocole utilisées : `nondebug/dualsense`, `iamkaf/ds5-native`,
`torvalds/linux` (`drivers/hid/hid-playstation.c`).

## Tests

```bash
npm test
# ou, sans npm :
node --test tests/*.test.mjs
```

Node.js 20 ou plus est nécessaire (`node:test`, `EventTarget`, `CustomEvent`).
Aucun paquet n'est installé. Les 32 tests couvrent :

- l'analyse d'une capture USB neutre réelle et d'un rapport USB personnalisé ;
- le d-pad, les 23 boutons, sticks, gâchettes, tactile, batterie et statut audio ;
- le Bluetooth complet (CRC, trame audio, corruption) et le Bluetooth réduit ;
- la calibration usine et ses replis ;
- l'intégration gyroscopique, les matrices, le recentrage, le rebouclage d'horloge ;
- le simulateur (couverture de toutes les entrées, normes physiques) ;
- le contrôleur WebHID avec un périphérique factice (ouverture, calibration, flux,
  erreurs, recentrage, déconnexion, repli sans calibration) ;
- la détection de l'OS (Linux, Windows, macOS, Android) et les variantes de
  connexion : `getFeatureReport` sous Linux, `receiveFeatureReport` (0x05) et repli
  après rapport réduit sous Windows.

## Limites de la page de test

La page n'a pas été testée avec une vraie manette dans cet environnement : le flux
WebHID réel dépend du navigateur, du firmware et du transport (USB ou Bluetooth).
Le mode démo et les briques d'analyse sont couverts par les tests automatisés.

Si l'aperçu WebGL fait durablement chuter la cadence (machine sans accélération
graphique), la page coupe automatiquement le cube après environ une seconde et
l'indique dans la zone 3D ; les valeurs des capteurs et les autres entrées
continuent à se mettre à jour.
