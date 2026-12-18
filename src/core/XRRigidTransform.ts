import { fromRotationTranslation, getRotation, getTranslation, invert, normalizeQuat, type Mat4, type Quat } from '../math/mat4';
import { makePoint } from './points';

/** A position and orientation; also built from a matrix internally. */
export class XRRigidTransform {
  readonly position: DOMPointReadOnly;
  readonly orientation: DOMPointReadOnly;
  readonly matrix: Float32Array;
  private inverseTransform: XRRigidTransform | null = null;

  constructor(position: DOMPointInit = {}, orientation: DOMPointInit = {}) {
    if ((position.w ?? 1) !== 1) throw new TypeError('position.w must be 1');
    const q = normalizeQuat([orientation.x ?? 0, orientation.y ?? 0, orientation.z ?? 0, orientation.w ?? 1]);
    const p: [number, number, number] = [position.x ?? 0, position.y ?? 0, position.z ?? 0];
    this.position = makePoint(p[0], p[1], p[2], 1);
    this.orientation = makePoint(q[0], q[1], q[2], q[3]);
    this.matrix = fromRotationTranslation(q, p);
  }

  get inverse(): XRRigidTransform {
    if (!this.inverseTransform) {
      const inverse = XRRigidTransform.fromMatrix(invert(this.matrix) ?? this.matrix);
      inverse.inverseTransform = this;
      this.inverseTransform = inverse;
    }
    return this.inverseTransform;
  }

  /** @internal A transform whose `matrix` is `m` exactly, even when `m` scales or mirrors, as depth mappings do. */
  static fromRawMatrix(m: Mat4): XRRigidTransform {
    const transform = XRRigidTransform.fromMatrix(m);
    (transform as { matrix: Float32Array }).matrix = Float32Array.from(m);
    return transform;
  }

  /** @internal */
  static fromMatrix(m: Mat4): XRRigidTransform {
    const [x, y, z] = getTranslation(m);
    const q: Quat = getRotation(m);
    return new XRRigidTransform({ x, y, z }, { x: q[0], y: q[1], z: q[2], w: q[3] });
  }
}
