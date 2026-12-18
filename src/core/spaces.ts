import { identity, multiply, type Mat4 } from '../math/mat4';
import { defineEventHandlers, XRReferenceSpaceEvent } from './events';
import { XRRigidTransform } from './XRRigidTransform';
import type { FrameState } from './XRFrame';
import type { XRSession } from './XRSession';

/** A coordinate system that can be located in a frame. Everything is located relative to `local`. */
export class XRSpace extends EventTarget {
  /** @internal */
  readonly session: XRSession;

  /** @internal */
  constructor(session: XRSession) {
    super();
    this.session = session;
  }

  /** @internal The space's origin in `local` coordinates for a frame, or null when it can't be located. */
  originInLocal(_frame: FrameState): Mat4 | null {
    return null;
  }
}

export type ReferenceSpaceType = 'viewer' | 'local' | 'local-floor' | 'unbounded' | 'bounded-floor';

export class XRReferenceSpace extends XRSpace {
  declare onreset: ((event: XRReferenceSpaceEvent) => void) | null;
  /** @internal */
  readonly type: ReferenceSpaceType;
  /** @internal */
  readonly offset: Mat4;
  /** @internal */
  readonly parent: XRReferenceSpace | null;

  /** @internal */
  constructor(session: XRSession, type: ReferenceSpaceType, offset: Mat4 = identity(), parent: XRReferenceSpace | null = null) {
    super(session);
    this.type = type;
    this.offset = offset;
    this.parent = parent;
  }

  getOffsetReferenceSpace(originOffset: XRRigidTransform): XRReferenceSpace {
    if (!(originOffset instanceof XRRigidTransform)) throw new TypeError('originOffset must be an XRRigidTransform');
    const space = new XRReferenceSpace(this.session, this.type, originOffset.matrix, this);
    // Offset spaces fire `reset` with their parent.
    this.addEventListener('reset', (event) => {
      const reset = event as XRReferenceSpaceEvent;
      space.dispatchEvent(new XRReferenceSpaceEvent('reset', { referenceSpace: space, transform: reset.transform }));
    });
    return space;
  }

  /** @internal */
  override originInLocal(frame: FrameState): Mat4 | null {
    const base = this.parent ? this.parent.originInLocal(frame) : this.rootInLocal(frame);
    return base ? multiply(base, this.offset) : null;
  }

  private rootInLocal(frame: FrameState): Mat4 | null {
    switch (this.type) {
      case 'viewer':
        return frame.viewer;
      case 'local-floor': {
        const m = identity();
        m[13] = frame.floorY;
        return m;
      }
      default:
        return identity();
    }
  }
}
defineEventHandlers(XRReferenceSpace, ['reset']);

/** An `XRSpace` located by a function of the frame, such as an input source's target ray. */
export class XRDerivedSpace extends XRSpace {
  /** @internal */
  constructor(session: XRSession, private readonly locate: (frame: FrameState) => Mat4 | null) {
    super(session);
  }

  /** @internal */
  override originInLocal(frame: FrameState): Mat4 | null {
    return this.locate(frame);
  }
}
