/**
 * Intégration de la vitesse angulaire et quaternions, sans dépendance.
 *
 * Le gyroscope mesure la vitesse angulaire dans le repère de la manette.
 * On intègre donc le quaternion par la droite : q ← q ⊗ Δq.
 * L'axe Y est celui de WebGL (haut), X va à droite et Z sort de l'écran.
 */

function identityQuaternion() {
  return { x: 0, y: 0, z: 0, w: 1 };
}

/**
 * Convertit un quaternion en matrice de rotation 4×4, en ordre colonne
 * (directement utilisable par gl.uniformMatrix4fv sans transposition).
 *
 * @param {{x:number,y:number,z:number,w:number}} q
 * @param {Float32Array} [out]
 * @returns {Float32Array}
 */
export function quaternionToMat4(q, out = new Float32Array(16)) {
  const { x, y, z, w } = q;
  const xx = x * x;
  const yy = y * y;
  const zz = z * z;
  const xy = x * y;
  const xz = x * z;
  const yz = y * z;
  const wx = w * x;
  const wy = w * y;
  const wz = w * z;

  out[0] = 1 - 2 * (yy + zz);
  out[1] = 2 * (xy + wz);
  out[2] = 2 * (xz - wy);
  out[3] = 0;

  out[4] = 2 * (xy - wz);
  out[5] = 1 - 2 * (xx + zz);
  out[6] = 2 * (yz + wx);
  out[7] = 0;

  out[8] = 2 * (xz + wy);
  out[9] = 2 * (yz - wx);
  out[10] = 1 - 2 * (xx + yy);
  out[11] = 0;

  out[12] = 0;
  out[13] = 0;
  out[14] = 0;
  out[15] = 1;
  return out;
}

/**
 * Intègre des vitesses angulaires (rad/s) en une orientation.
 * Aucune correction par l'accéléromètre n'est appliquée : le lacet dérive
 * lentement, comme avec tout gyroscope seul.
 */
export class MotionTracker {
  constructor() {
    this._q = identityQuaternion();
    this._matrix = new Float32Array(16);
    this._matrixDirty = true;
  }

  /** Remet l'orientation à l'identité. */
  reset() {
    this._q = identityQuaternion();
    this._matrixDirty = true;
    return this;
  }

  /** Copie de l'orientation courante. */
  get quaternion() {
    return { ...this._q };
  }

  /** Matrice de rotation 4×4 colonne-major, copie de travail. */
  get matrix() {
    if (this._matrixDirty) {
      quaternionToMat4(this._q, this._matrix);
      this._matrixDirty = false;
    }
    return this._matrix;
  }

  /**
   * Avance l'orientation de `dt` secondes.
   *
   * @param {{x:number,y:number,z:number}} angularVelocity rad/s
   * @param {number} dt secondes
   * @returns {{x:number,y:number,z:number,w:number}} nouvelle orientation
   */
  update(angularVelocity, dt) {
    if (!angularVelocity || !(dt > 0) || !Number.isFinite(dt)) {
      return this.quaternion;
    }

    const { x: wx, y: wy, z: wz } = angularVelocity;
    const speed = Math.hypot(wx, wy, wz);
    if (!(speed > 1e-12)) return this.quaternion;

    // Δq = (axe normalisé × sin(|ω|·dt/2), cos(|ω|·dt/2))
    const halfAngle = speed * dt * 0.5;
    const s = Math.sin(halfAngle) / speed;
    const dx = wx * s;
    const dy = wy * s;
    const dz = wz * s;
    const dw = Math.cos(halfAngle);

    const { x, y, z, w } = this._q;
    let nx = w * dx + x * dw + y * dz - z * dy;
    let ny = w * dy - x * dz + y * dw + z * dx;
    let nz = w * dz + x * dy - y * dx + z * dw;
    let nw = w * dw - x * dx - y * dy - z * dz;

    const norm = Math.hypot(nx, ny, nz, nw);
    if (norm > 0) {
      nx /= norm;
      ny /= norm;
      nz /= norm;
      nw /= norm;
    } else {
      nx = 0;
      ny = 0;
      nz = 0;
      nw = 1;
    }

    this._q.x = nx;
    this._q.y = ny;
    this._q.z = nz;
    this._q.w = nw;
    this._matrixDirty = true;
    return this.quaternion;
  }
}
