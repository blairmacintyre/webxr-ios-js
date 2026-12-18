import { Bridge } from './bridge/bridge';
import { PROTOCOL_VERSION } from './bridge/protocol';
import {
  XRInputSourceEvent,
  XRInputSourcesChangeEvent,
  XRReferenceSpaceEvent,
  XRSessionEvent,
} from './core/events';
import { XRReferenceSpace, XRSpace } from './core/spaces';
import { XRPose, XRView, XRViewerPose, XRViewport } from './core/views';
import { XRFrame } from './core/XRFrame';
import { XRRenderState } from './core/XRRenderState';
import { XRRigidTransform } from './core/XRRigidTransform';
import { XRSession } from './core/XRSession';
import { XRSystem } from './core/XRSystem';
import { XRInputSource, XRInputSourceArray } from './input/XRInputSource';
import { XRWebGLLayer } from './layers/XRWebGLLayer';
import { XRAnchor, XRAnchorSet } from './modules/anchors';
import { XRWorldMap } from './modules/world-map';
import { XRFace, XRFaceSet } from './modules/faces';
import { XRImageTrackingResult } from './modules/image-tracking';
import { XRCamera, XRWebGLBinding } from './modules/camera';
import { XRCPUDepthInformation, XRDepthInformation } from './modules/depth';
import { XRLightEstimate, XRLightProbe } from './modules/lighting';
import { XRPlane, XRPlaneSet } from './modules/planes';
import {
  XRHitTestResult,
  XRHitTestSource,
  XRTransientInputHitTestResult,
  XRTransientInputHitTestSource,
} from './modules/hit-test';
import { XRRay } from './modules/XRRay';

/** Protocol versions this build speaks with native. */
export const PROTOCOL_VERSIONS = [PROTOCOL_VERSION] as const;

const globals = {
  XRSystem,
  XRSession,
  XRRenderState,
  XRFrame,
  XRSpace,
  XRReferenceSpace,
  XRView,
  XRViewport,
  XRRigidTransform,
  XRPose,
  XRViewerPose,
  XRInputSource,
  XRInputSourceArray,
  XRWebGLLayer,
  XRSessionEvent,
  XRInputSourceEvent,
  XRInputSourcesChangeEvent,
  XRReferenceSpaceEvent,
  XRRay,
  XRHitTestSource,
  XRTransientInputHitTestSource,
  XRHitTestResult,
  XRTransientInputHitTestResult,
  XRAnchor,
  XRAnchorSet,
  XRWorldMap,
  XRFace,
  XRFaceSet,
  XRImageTrackingResult,
  XRPlane,
  XRPlaneSet,
  XRLightProbe,
  XRLightEstimate,
  XRDepthInformation,
  XRCPUDepthInformation,
  XRCamera,
  XRWebGLBinding,
};

/** Installs `navigator.xr` and the WebXR classes. Returns the system, or null when there is no native bridge. */
export function install(win: Window = window): XRSystem | null {
  const bridge = Bridge.connect(win);
  if (!bridge) return null;
  const system = new XRSystem(bridge, win);
  for (const [name, value] of Object.entries(globals)) {
    Object.defineProperty(win, name, { value, configurable: true, writable: true });
  }
  Object.defineProperty(win.navigator, 'xr', { value: system, configurable: true });
  addMakeXRCompatible(win);
  return system;
}

/** WebKit's WebGL contexts lack `makeXRCompatible`; every context can draw for this layer. */
function addMakeXRCompatible(win: Window): void {
  const scope = win as unknown as Record<string, { prototype: object } | undefined>;
  for (const context of [scope.WebGLRenderingContext, scope.WebGL2RenderingContext]) {
    if (!context || 'makeXRCompatible' in context.prototype) continue;
    Object.defineProperty(context.prototype, 'makeXRCompatible', {
      value: () => Promise.resolve(),
      configurable: true,
      writable: true,
    });
  }
}

if (typeof window !== 'undefined') install(window);
