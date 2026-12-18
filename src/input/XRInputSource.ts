import type { XRSpace } from '../core/spaces';

/** A screen touch, exposed as WebXR's transient `screen` input. */
export class XRInputSource {
  readonly handedness: XRHandedness = 'none';
  readonly targetRayMode: XRTargetRayMode = 'screen';
  readonly targetRaySpace: XRSpace;
  readonly gripSpace: XRSpace | null = null;
  readonly profiles: readonly string[] = Object.freeze(['generic-touchscreen']);
  readonly gamepad: Gamepad | null = null;
  readonly hand: null = null;

  /** @internal */
  constructor(targetRaySpace: XRSpace) {
    this.targetRaySpace = targetRaySpace;
  }
}

/** The session's input sources, read-only from the page. */
export class XRInputSourceArray extends Array<XRInputSource> {
  static override get [Symbol.species](): ArrayConstructor {
    return Array;
  }
}

type XRHandedness = 'none' | 'left' | 'right';
type XRTargetRayMode = 'gaze' | 'tracked-pointer' | 'screen' | 'transient-pointer';
