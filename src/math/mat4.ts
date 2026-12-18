/** Column-major 4×4 matrices and quaternions ([x, y, z, w]), as WebXR uses them. */

export type Mat4 = Float32Array;
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export function identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function fromArray(values: ArrayLike<number>): Mat4 {
  if (values.length !== 16) throw new TypeError('A matrix needs 16 values');
  return Float32Array.from(values);
}

export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += a[k * 4 + row]! * b[col * 4 + k]!;
      out[col * 4 + row] = sum;
    }
  }
  return out;
}

/** The inverse of `m`, or null if it is singular. */
export function invert(m: Mat4): Mat4 | null {
  const [a00, a01, a02, a03, a10, a11, a12, a13, a20, a21, a22, a23, a30, a31, a32, a33] = m as unknown as number[];
  const b00 = a00! * a11! - a01! * a10!;
  const b01 = a00! * a12! - a02! * a10!;
  const b02 = a00! * a13! - a03! * a10!;
  const b03 = a01! * a12! - a02! * a11!;
  const b04 = a01! * a13! - a03! * a11!;
  const b05 = a02! * a13! - a03! * a12!;
  const b06 = a20! * a31! - a21! * a30!;
  const b07 = a20! * a32! - a22! * a30!;
  const b08 = a20! * a33! - a23! * a30!;
  const b09 = a21! * a32! - a22! * a31!;
  const b10 = a21! * a33! - a23! * a31!;
  const b11 = a22! * a33! - a23! * a32!;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return null;
  det = 1 / det;
  return Float32Array.from([
    (a11! * b11 - a12! * b10 + a13! * b09) * det,
    (a02! * b10 - a01! * b11 - a03! * b09) * det,
    (a31! * b05 - a32! * b04 + a33! * b03) * det,
    (a22! * b04 - a21! * b05 - a23! * b03) * det,
    (a12! * b08 - a10! * b11 - a13! * b07) * det,
    (a00! * b11 - a02! * b08 + a03! * b07) * det,
    (a32! * b02 - a30! * b05 - a33! * b01) * det,
    (a20! * b05 - a22! * b02 + a23! * b01) * det,
    (a10! * b10 - a11! * b08 + a13! * b06) * det,
    (a01! * b08 - a00! * b10 - a03! * b06) * det,
    (a30! * b04 - a31! * b02 + a33! * b00) * det,
    (a21! * b02 - a20! * b04 - a23! * b00) * det,
    (a11! * b07 - a10! * b09 - a12! * b06) * det,
    (a00! * b09 - a01! * b07 + a02! * b06) * det,
    (a31! * b01 - a30! * b03 - a32! * b00) * det,
    (a20! * b03 - a21! * b01 + a22! * b00) * det,
  ]);
}

export function fromRotationTranslation(q: Quat, v: Vec3): Mat4 {
  const [x, y, z, w] = q;
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  return Float32Array.from([
    1 - (yy + zz), xy + wz, xz - wy, 0,
    xy - wz, 1 - (xx + zz), yz + wx, 0,
    xz + wy, yz - wx, 1 - (xx + yy), 0,
    v[0], v[1], v[2], 1,
  ]);
}

export function getTranslation(m: Mat4): Vec3 {
  return [m[12]!, m[13]!, m[14]!];
}

/** The rotation of a rigid transform, as a unit quaternion. */
export function getRotation(m: Mat4): Quat {
  const m00 = m[0]!, m01 = m[1]!, m02 = m[2]!;
  const m10 = m[4]!, m11 = m[5]!, m12 = m[6]!;
  const m20 = m[8]!, m21 = m[9]!, m22 = m[10]!;
  const trace = m00 + m11 + m22;
  let q: Quat;
  if (trace > 0) {
    const s = Math.sqrt(trace + 1) * 2;
    q = [(m12 - m21) / s, (m20 - m02) / s, (m01 - m10) / s, 0.25 * s];
  } else if (m00 > m11 && m00 > m22) {
    const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [0.25 * s, (m01 + m10) / s, (m20 + m02) / s, (m12 - m21) / s];
  } else if (m11 > m22) {
    const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m20 - m02) / s];
  } else {
    const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(m20 + m02) / s, (m12 + m21) / s, 0.25 * s, (m01 - m10) / s];
  }
  return normalizeQuat(q);
}

export function normalizeQuat(q: Quat): Quat {
  const length = Math.hypot(q[0], q[1], q[2], q[3]);
  if (!length) return [0, 0, 0, 1];
  return [q[0] / length, q[1] / length, q[2] / length, q[3] / length];
}

export function transformPoint(m: Mat4, p: Vec3): Vec3 {
  const [x, y, z] = p;
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]! || 1;
  return [
    (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w,
    (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w,
    (m[2]! * x + m[6]! * y + m[10]! * z + m[14]!) / w,
  ];
}

export function normalize(v: Vec3): Vec3 {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length ? [v[0] / length, v[1] / length, v[2] / length] : [0, 0, -1];
}

/** The rotation that turns -Z into `direction` (a unit vector). */
export function rotationFromNegativeZ(direction: Vec3): Quat {
  const [x, y, z] = direction;
  const dot = -z;
  if (dot < -0.999999) return [0, 1, 0, 0];
  // cross((0, 0, -1), direction) = (y, -x, 0); the quaternion halfway between the two vectors.
  return normalizeQuat([y, -x, 0, 1 + dot]);
}

/** A perspective projection, for inline sessions. */
export function perspective(verticalFov: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(verticalFov / 2);
  const m = new Float32Array(16);
  m[0] = f / aspect;
  m[5] = f;
  m[10] = (far + near) / (near - far);
  m[11] = -1;
  m[14] = (2 * far * near) / (near - far);
  return m;
}

/** Rotates a direction by the matrix, ignoring translation. */
export function transformDirection(m: Mat4, d: Vec3): Vec3 {
  return [
    m[0]! * d[0] + m[4]! * d[1] + m[8]! * d[2],
    m[1]! * d[0] + m[5]! * d[1] + m[9]! * d[2],
    m[2]! * d[0] + m[6]! * d[1] + m[10]! * d[2],
  ];
}
