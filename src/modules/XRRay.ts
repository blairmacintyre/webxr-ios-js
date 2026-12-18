import { fromRotationTranslation, normalize, rotationFromNegativeZ, transformDirection, transformPoint, type Mat4, type Vec3 } from '../math/mat4';
import { makePoint } from '../core/points';
import { XRRigidTransform } from '../core/XRRigidTransform';

/** A ray: an origin and a unit direction. */
export class XRRay {
  readonly origin: DOMPointReadOnly;
  readonly direction: DOMPointReadOnly;
  readonly matrix: Float32Array;

  constructor(originOrTransform: DOMPointInit | XRRigidTransform = {}, direction: DOMPointInit = { z: -1 }) {
    let origin: Vec3;
    let dir: Vec3;
    if (originOrTransform instanceof XRRigidTransform) {
      origin = transformPoint(originOrTransform.matrix, [0, 0, 0]);
      dir = normalize(transformDirection(originOrTransform.matrix, [0, 0, -1]));
    } else {
      if ((originOrTransform.w ?? 1) !== 1) throw new TypeError('origin.w must be 1');
      if ((direction.w ?? 0) !== 0) throw new TypeError('direction.w must be 0');
      const raw: Vec3 = [direction.x ?? 0, direction.y ?? 0, direction.z ?? 0];
      if (!Math.hypot(...raw)) throw new TypeError('direction must not be zero');
      origin = [originOrTransform.x ?? 0, originOrTransform.y ?? 0, originOrTransform.z ?? 0];
      dir = normalize(raw);
    }
    this.origin = makePoint(origin[0], origin[1], origin[2], 1);
    this.direction = makePoint(dir[0], dir[1], dir[2], 0);
    this.matrix = fromRotationTranslation(rotationFromNegativeZ(dir), origin);
  }

  /** @internal This ray moved into another space by `m`. */
  static transformed(m: Mat4, ray: XRRay): { origin: Vec3; direction: Vec3 } {
    return {
      origin: transformPoint(m, [ray.origin.x, ray.origin.y, ray.origin.z]),
      direction: normalize(transformDirection(m, [ray.direction.x, ray.direction.y, ray.direction.z])),
    };
  }
}
