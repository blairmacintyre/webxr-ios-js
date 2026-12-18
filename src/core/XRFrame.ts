import { invert, multiply, type Mat4 } from '../math/mat4';
import { XRPose, XRView, XRViewerPose } from './views';
import { XRReferenceSpace, XRSpace } from './spaces';
import type { DepthData, LightData } from '../bridge/protocol';
import type { XRAnchor, XRAnchorSet } from '../modules/anchors';
import { XRCamera, type CameraImage } from '../modules/camera';
import type { XRCPUDepthInformation } from '../modules/depth';
import { XRLightEstimate, XRLightProbe } from '../modules/lighting';
import type { XRPlaneSet } from '../modules/planes';
import { FACE_TRACKING_FEATURE, type FacePoses, type XRFaceSet } from '../modules/faces';
import { IMAGE_TRACKING_FEATURE, type ImagePose, type XRImageTrackingResult } from '../modules/image-tracking';
import type {
  XRHitTestResult,
  XRHitTestSource,
  XRTransientInputHitTestResult,
  XRTransientInputHitTestSource,
} from '../modules/hit-test';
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
  /** Hit-test results per native source ID, in `local` coordinates. */
  hitTests: Map<number, Mat4[]>;
  /** Tracked anchors by ID, in `local` coordinates. */
  anchors: Map<string, Mat4>;
  /** Detected planes by ID, in `local` coordinates. */
  planes: Map<string, Mat4>;
  light: LightData | null;
  depth: DepthData | null;
  camera: CameraImage | null;
  /** Tracked faces by ID, in `local` coordinates. */
  faces: Map<string, FacePoses>;
  /** Tracked images by index in `trackedImages`, in `local` coordinates. */
  images: Map<number, ImagePose>;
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
  private planeSet: XRPlaneSet | null = null;
  private faceSet: XRFaceSet | null = null;
  private cameraObject: XRCamera | null = null;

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
    const view = new XRView('none', this.state.projection, transform, this.session, this.camera());
    return new XRViewerPose(transform, [view], this.state.emulatedPosition);
  }

  get trackedAnchors(): XRAnchorSet {
    return this.session.anchorManager.tracked(this.state);
  }

  createAnchor(pose: XRRigidTransform, space: XRSpace): Promise<XRAnchor> {
    if (!this.active) return Promise.reject(new DOMException('The frame is not active', 'InvalidStateError'));
    if (!(pose instanceof XRRigidTransform)) return Promise.reject(new TypeError('pose must be an XRRigidTransform'));
    if (!(space instanceof XRSpace)) return Promise.reject(new TypeError('Expected an XRSpace'));
    const origin = space.originInLocal(this.state);
    if (!origin) return Promise.reject(new DOMException('The space cannot be located', 'InvalidStateError'));
    return this.session.createAnchorInLocal(multiply(origin, pose.matrix));
  }

  /** Undefined unless the session enabled `plane-detection`. */
  get detectedPlanes(): XRPlaneSet | undefined {
    if (!this.session.enabledFeatures.includes('plane-detection')) return undefined;
    this.checkActive();
    this.planeSet ??= this.session.planeManager.detected(this.state);
    return this.planeSet;
  }

  /** Undefined unless the session enabled `webxr-ios-face-tracking`. */
  get trackedFaces(): XRFaceSet | undefined {
    if (!this.session.enabledFeatures.includes(FACE_TRACKING_FEATURE)) return undefined;
    this.checkActive();
    this.faceSet ??= this.session.faceManager.tracked(this.state);
    return this.faceSet;
  }

  /** The images found so far, by their index in `trackedImages`. */
  getImageTrackingResults(): XRImageTrackingResult[] {
    if (!this.session.enabledFeatures.includes(IMAGE_TRACKING_FEATURE)) {
      throw new DOMException('The image-tracking feature is not enabled', 'NotSupportedError');
    }
    this.checkActive();
    return this.session.imageTrackingManager.results(this.state);
  }

  getLightEstimate(lightProbe: XRLightProbe): XRLightEstimate | null {
    this.checkActive();
    if (!(lightProbe instanceof XRLightProbe)) throw new TypeError('Expected an XRLightProbe');
    return this.state.light ? XRLightEstimate.fromAmbient(this.state.light) : null;
  }

  getDepthInformation(_view: XRView): XRCPUDepthInformation | null {
    if (!this.active || !this.animationFrame) throw new DOMException('The frame is not an active animation frame', 'InvalidStateError');
    const configuration = this.session.depthManager.configuration;
    if (!configuration) throw new DOMException('The depth-sensing feature is not enabled', 'NotSupportedError');
    if (configuration.usage !== 'cpu-optimized') throw new DOMException('Depth is not CPU-optimized', 'InvalidStateError');
    return this.session.depthManager.information(this.state.depth);
  }

  getHitTestResults(source: XRHitTestSource): XRHitTestResult[] {
    this.checkActive();
    return this.session.hitTestManager.results(this, source);
  }

  getHitTestResultsForTransientInput(source: XRTransientInputHitTestSource): XRTransientInputHitTestResult[] {
    this.checkActive();
    return this.session.hitTestManager.transientResults(this, source);
  }

  private camera(): XRCamera | null {
    if (!this.state.camera || !this.session.enabledFeatures.includes('camera-access')) return null;
    this.cameraObject ??= new XRCamera(this, this.state.camera);
    return this.cameraObject;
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
