import type { XRWebGLLayer } from '../layers/XRWebGLLayer';

export class XRRenderState {
  readonly depthNear: number;
  readonly depthFar: number;
  readonly inlineVerticalFieldOfView: number | null;
  readonly baseLayer: XRWebGLLayer | null;

  /** @internal */
  constructor(init: {
    depthNear: number;
    depthFar: number;
    inlineVerticalFieldOfView: number | null;
    baseLayer: XRWebGLLayer | null;
  }) {
    this.depthNear = init.depthNear;
    this.depthFar = init.depthFar;
    this.inlineVerticalFieldOfView = init.inlineVerticalFieldOfView;
    this.baseLayer = init.baseLayer;
  }
}
