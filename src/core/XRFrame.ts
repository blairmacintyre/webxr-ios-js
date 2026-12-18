import { invert, multiply, type Mat4 } from '../math/mat4';
import { XRPose, XRView, XRViewerPose } from './views';
import { XRReferenceSpace, XRSpace } from './spaces';
import { XRRigidTransform } from './XRRigidTransform';
import type { XRSession } from './XRSession';

/** What a frame knows about the world, in `local` coordinates. */
export interface FrameState {
  /** Native time of the camera frame, in ms; 0 for inline sessions. */
  timestamp: number;
  /** The viewer (camera) pose. */
  viewer: Mat4;
  /** The projection for the current viewport, with the session's depth range. */
  projection: Mat4;
  /** Height of the floor in `local` coordinates. */
  floorY: number;
  /** Whether tracking is limited, so poses are estimates. */
  emulatedPosition: boolean;
}

export class XRFrame {
  readonly session: XRSession;
  readonly predictedDisplayTime: number;
  /** @internal */
  readonly state: FrameState;
  /** @internal */
  active = false;
  /** @internal */
  animationFrame = false;

  /** @internal */
  constructor(session: XRSession, state: FrameState, predictedDisplayTime: number) {
    this.session = session;
    this.state = state;
    this.predictedDisplayTime = predictedDisplayTime;
  }

  getPose(space: XRSpace, baseSpace: XRSpace): XRPose | null {
    this.checkActive();
    this.checkSpace(space);
    this.checkSpace(baseSpace);
    const relative = this.relativeMatrix(space, baseSpace);
    return relative ? new XRPose(XRRigidTransform.fromMatrix(relative), this.state.emulatedPosition) : null;
  }

  getViewerPose(referenceSpace: XRReferenceSpace): XRViewerPose | null {
    this.checkActive();
    if (!this.animationFrame) throw new DOMException('getViewerPose needs an animation frame', 'InvalidStateError');
    this.checkSpace(referenceSpace);
    const base = referenceSpace.originInLocal(this.state);
    const inverse = base && invert(base);
    if (!inverse) return null;
    const transform = XRRigidTransform.fromMatrix(multiply(inverse, this.state.viewer));
    const view = new XRView('none', this.state.projection, transform, this.session);
    return new XRViewerPose(transform, [view], this.state.emulatedPosition);
  }

  /** @internal `space` expressed in `baseSpace`, or null when either can't be located. */
  relativeMatrix(space: XRSpace, baseSpace: XRSpace): Mat4 | null {
    const target = space.originInLocal(this.state);
    const base = baseSpace.originInLocal(this.state);
    const inverse = base && invert(base);
    return target && inverse ? multiply(inverse, target) : null;
  }

  private checkActive(): void {
    if (!this.active) throw new DOMException('The frame is not active', 'InvalidStateError');
  }

  private checkSpace(space: XRSpace): void {
    if (!(space instanceof XRSpace)) throw new TypeError('Expected an XRSpace');
    if (space.session !== this.session) throw new DOMException('The space belongs to another session', 'InvalidStateError');
  }
}
