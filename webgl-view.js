/**
 * Aperçu WebGL minimal, sans dépendance : un cube coloré sur trois axes.
 * La matrice de modèle vient directement du quaternion d'orientation fourni
 * par les briques de lecture DualSense.
 */

import { quaternionToMat4 } from './src/motion.js';

const VERTEX_SHADER = `
  attribute vec3 aPosition;
  attribute vec3 aNormal;
  attribute vec3 aColor;

  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform mat4 uModel;
  uniform float uUnlit;

  varying vec3 vColor;

  void main() {
    vec4 world = uModel * vec4(aPosition, 1.0);
    vec3 normal = normalize(mat3(uModel) * aNormal);
    float shade = 0.52 + 0.48 * max(dot(normal, normalize(vec3(0.35, 0.75, 0.60))), 0.0);
    vColor = aColor * mix(shade, 1.0, uUnlit);
    gl_Position = uProjection * uView * world;
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  varying vec3 vColor;

  void main() {
    gl_FragColor = vec4(vColor, 1.0);
  }
`;

// Six faces d'un cube unité : normale, quatre coins dans le sens anti-horaire.
const BOX_FACES = [
  { normal: [1, 0, 0], corners: [[1, -1, -1], [1, 1, -1], [1, 1, 1], [1, -1, 1]] },
  { normal: [-1, 0, 0], corners: [[-1, -1, 1], [-1, 1, 1], [-1, 1, -1], [-1, -1, -1]] },
  { normal: [0, 1, 0], corners: [[-1, 1, -1], [-1, 1, 1], [1, 1, 1], [1, 1, -1]] },
  { normal: [0, -1, 0], corners: [[-1, -1, -1], [1, -1, -1], [1, -1, 1], [-1, -1, 1]] },
  { normal: [0, 0, 1], corners: [[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]] },
  { normal: [0, 0, -1], corners: [[1, -1, -1], [-1, -1, -1], [-1, 1, -1], [1, 1, -1]] },
];

function addBox(geometry, center, half, colors) {
  for (let faceIndex = 0; faceIndex < BOX_FACES.length; faceIndex += 1) {
    const face = BOX_FACES[faceIndex];
    const color = Array.isArray(colors[0]) ? colors[faceIndex] : colors;
    const base = geometry.positions.length / 3;
    for (const corner of face.corners) {
      geometry.positions.push(
        center[0] + corner[0] * half[0],
        center[1] + corner[1] * half[1],
        center[2] + corner[2] * half[2],
      );
      geometry.normals.push(face.normal[0], face.normal[1], face.normal[2]);
      geometry.colors.push(color[0], color[1], color[2]);
    }
    geometry.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}

function createCubeGeometry() {
  const geometry = { positions: [], normals: [], colors: [], indices: [] };
  const faceColors = [
    [0.98, 0.45, 0.53], // +X corail
    [0.68, 0.24, 0.40], // -X corail sombre
    [0.31, 0.89, 0.83], // +Y turquoise
    [0.13, 0.52, 0.56], // -Y turquoise sombre
    [0.61, 0.55, 0.99], // +Z violet
    [0.34, 0.27, 0.66], // -Z violet sombre
  ];
  addBox(geometry, [0, 0, 0], [0.66, 0.66, 0.66], faceColors);
  return geometry;
}

function createAxisGeometry() {
  const geometry = { positions: [], normals: [], colors: [], indices: [] };
  const h = 0.018;
  const length = 1.08;
  addBox(geometry, [(length - h) / 2, 0, 0], [length / 2 - h / 2, h, h], [1.0, 0.42, 0.55]);
  addBox(geometry, [0, (length - h) / 2, 0], [h, length / 2 - h / 2, h], [0.41, 0.93, 0.57]);
  addBox(geometry, [0, 0, (length - h) / 2], [h, h, length / 2 - h / 2], [0.43, 0.66, 1.0]);
  return geometry;
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`Shader WebGL invalide : ${log}`);
  }
  return shader;
}

function createProgram(gl) {
  const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
  const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
  const program = gl.createProgram();
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`Programme WebGL invalide : ${log}`);
  }
  return program;
}

function uploadGeometry(gl, geometry) {
  const vertexCount = geometry.positions.length / 3;
  const data = new Float32Array(vertexCount * 9);
  for (let i = 0; i < vertexCount; i += 1) {
    const j = i * 9;
    data[j] = geometry.positions[i * 3];
    data[j + 1] = geometry.positions[i * 3 + 1];
    data[j + 2] = geometry.positions[i * 3 + 2];
    data[j + 3] = geometry.normals[i * 3];
    data[j + 4] = geometry.normals[i * 3 + 1];
    data[j + 5] = geometry.normals[i * 3 + 2];
    data[j + 6] = geometry.colors[i * 3];
    data[j + 7] = geometry.colors[i * 3 + 1];
    data[j + 8] = geometry.colors[i * 3 + 2];
  }

  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);

  const indexBuffer = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(geometry.indices), gl.STATIC_DRAW);

  return { buffer, indexBuffer, indexCount: geometry.indices.length };
}

function perspective(out, fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

export class RotationView {
  /**
   * @param {HTMLCanvasElement} canvas
   * @throws {Error} si WebGL n'est pas disponible
   */
  constructor(canvas) {
    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    });
    if (!gl) throw new Error('WebGL indisponible dans ce navigateur.');

    this.canvas = canvas;
    this.gl = gl;
    this.program = createProgram(gl);
    this.cube = uploadGeometry(gl, createCubeGeometry());
    this.axes = uploadGeometry(gl, createAxisGeometry());

    this.attributes = {
      position: gl.getAttribLocation(this.program, 'aPosition'),
      normal: gl.getAttribLocation(this.program, 'aNormal'),
      color: gl.getAttribLocation(this.program, 'aColor'),
    };
    this.uniforms = {
      projection: gl.getUniformLocation(this.program, 'uProjection'),
      view: gl.getUniformLocation(this.program, 'uView'),
      model: gl.getUniformLocation(this.program, 'uModel'),
      unlit: gl.getUniformLocation(this.program, 'uUnlit'),
    };

    this._projection = new Float32Array(16);
    this._view = new Float32Array(16);
    this._identity = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    this._model = new Float32Array(16);

    // Caméra reculée sur +Z, regard vers l'origine.
    this._view[0] = 1;
    this._view[5] = 1;
    this._view[10] = 1;
    this._view[14] = -3.7;
    this._view[15] = 1;

    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.clearColor(0, 0, 0, 0);

    if (typeof ResizeObserver !== 'undefined') {
      this._observer = new ResizeObserver(() => this.resize());
      this._observer.observe(canvas);
    }
    this.resize();
  }

  resize() {
    const canvas = this.canvas;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    return width / height;
  }

  _bindGeometry(geometry) {
    const gl = this.gl;
    const stride = 9 * 4;
    gl.bindBuffer(gl.ARRAY_BUFFER, geometry.buffer);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, geometry.indexBuffer);
    gl.enableVertexAttribArray(this.attributes.position);
    gl.vertexAttribPointer(this.attributes.position, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(this.attributes.normal);
    gl.vertexAttribPointer(this.attributes.normal, 3, gl.FLOAT, false, stride, 3 * 4);
    gl.enableVertexAttribArray(this.attributes.color);
    gl.vertexAttribPointer(this.attributes.color, 3, gl.FLOAT, false, stride, 6 * 4);
  }

  /**
   * Dessine la scène pour une orientation donnée.
   * @param {{x:number,y:number,z:number,w:number}|null} quaternion
   */
  render(quaternion) {
    const gl = this.gl;
    const aspect = this.resize();
    perspective(this._projection, (40 * Math.PI) / 180, aspect, 0.1, 30);
    quaternionToMat4(quaternion ?? { x: 0, y: 0, z: 0, w: 1 }, this._model);

    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniformMatrix4fv(this.uniforms.projection, false, this._projection);
    gl.uniformMatrix4fv(this.uniforms.view, false, this._view);
    gl.uniformMatrix4fv(this.uniforms.model, false, this._model);

    this._bindGeometry(this.cube);
    gl.uniform1f(this.uniforms.unlit, 0);
    gl.drawElements(gl.TRIANGLES, this.cube.indexCount, gl.UNSIGNED_SHORT, 0);

    this._bindGeometry(this.axes);
    gl.uniform1f(this.uniforms.unlit, 1);
    gl.drawElements(gl.TRIANGLES, this.axes.indexCount, gl.UNSIGNED_SHORT, 0);
  }
}
