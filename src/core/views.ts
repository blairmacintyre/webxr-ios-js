import type { Mat4 } from '../math/mat4';
import type { XRCamera } from '../modules/camera';
import type { XRRigidTransform } from './XRRigidTransform';
import type { XRSession } from './XRSession';

export class XRPose {
  readonly transform: XRRigidTransform;
  readonly emulatedPosition: boolean;
  readonly linearVelocity: DOMPointReadOnly | null = null;
  readonly angularVelocity: DOMPointReadOnly | null = null;

  /** @internal */
  constructor(transform: XRRigidTransform, emulatedPosition: boolean) {
    this.transform = transform;
    this.emulatedPosition = emulatedPosition;
  }
}

export class XRView {
  readonly eye: XREye;
  readonly projectionMatrix: Float32Array;
  readonly transform: XRRigidTransform;
  readonly recommendedViewportScale: number | null = null;
  readonly camera: XRCamera | null;
  /** @internal */
  readonly session: XRSession;

  /** @internal */
  constructor(eye: XREye, projection: Mat4, transform: XRRigidTransform, session: XRSession, camera: XRCamera | null = null) {
    this.eye = eye;
    this.projectionMatrix = Float32Array.from(projection);
    this.transform = transform;
    this.session = session;
    this.camera = camera;
  }

  requestViewportScale(_scale: number | null): void {}
}

export class XRViewerPose extends XRPose {
  readonly views: readonly XRView[];

  /** @internal */
  constructor(transform: XRRigidTransform, views: XRView[], emulatedPosition: boolean) {
    super(transform, emulatedPosition);
    this.views = Object.freeze([...views]);
  }
}

export class XRViewport {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;

  /** @internal */
  constructor(x: number, y: number, width: number, height: number) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
  }
}

type XREye = 'none' | 'left' | 'right';
