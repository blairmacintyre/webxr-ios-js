import type { Bridge } from '../bridge/bridge';
import type { FrameMessage } from '../bridge/protocol';
import { TouchInput } from '../input/TouchInput';
import { XRInputSourceArray, type XRInputSource } from '../input/XRInputSource';
import { Presentation } from '../layers/presentation';
import { XRWebGLLayer } from '../layers/XRWebGLLayer';
import { fromArray, identity, perspective, type Mat4 } from '../math/mat4';
import { AnchorManager, type XRAnchor } from '../modules/anchors';
import { decodeCameraImage, type CameraImage } from '../modules/camera';
import { DepthManager, type DepthConfiguration, type XRDepthDataFormat, type XRDepthUsage } from '../modules/depth';
import { XRLightProbe, type XRReflectionFormat } from '../modules/lighting';
import { PlaneManager } from '../modules/planes';
import { FACE_TRACKING_FEATURE, FaceManager, type FacePoses } from '../modules/faces';
import {
  IMAGE_TRACKING_FEATURE,
  ImageTrackingManager,
  type ImagePose,
  type XRImageTrackingScore,
} from '../modules/image-tracking';
import { WorldMapManager, type XRWorldMap } from '../modules/world-map';
import type { WorldMappingStatus } from '../bridge/protocol';
import {
  HitTestManager,
  type HitTestOptionsInit,
  type TransientHitTestOptionsInit,
  type XRHitTestSource,
  type XRTransientInputHitTestSource,
} from '../modules/hit-test';
import {
  defineEventHandlers,
  XRInputSourceEvent,
  XRInputSourcesChangeEvent,
  XRReferenceSpaceEvent,
  XRSessionEvent,
} from './events';
import { XRReferenceSpace, type ReferenceSpaceType } from './spaces';
import { XRFrame, type FrameState } from './XRFrame';
import { XRRenderState } from './XRRenderState';
import { XRRigidTransform } from './XRRigidTransform';

export type XRSessionMode = 'inline' | 'immersive-ar' | 'immersive-vr';

/** How far below the first viewer position the floor is assumed to be until native reports it. */
export const ESTIMATED_FLOOR_DEPTH = 1.5;

/** @internal What `XRSystem` hands a new session. */
export interface SessionOptions {
  mode: 'inline' | 'immersive-ar';
  enabledFeatures: string[];
  bridge: Bridge | null;
  /** Device pixels per point for the native viewport. */
  pixelRatio: number;
  domOverlayRoot: Element | null;
  /** The depth usage and format agreed for `depth-sensing`, if requested. */
  depth?: DepthConfiguration | null;
  /** Native's verdict on each of the session's `trackedImages`. */
  trackedImageScores?: XRImageTrackingScore[];
  onEnd: (session: XRSession) => void;
  /** For inline sessions: whether an immersive session is running, which pauses inline frames. */
  isSuspended?: () => boolean;
  win?: Window;
}

type FrameCallback = (time: number, frame: XRFrame) => void;

interface RenderStateInit {
  baseLayer?: XRWebGLLayer | null;
  depthNear?: number;
  depthFar?: number;
  inlineVerticalFieldOfView?: number | null;
}

export class XRSession extends EventTarget {
  readonly enabledFeatures: readonly string[];
  readonly environmentBlendMode: 'opaque' | 'alpha-blend' | 'additive';
  readonly interactionMode: 'screen-space' | 'world-space' = 'screen-space';
  readonly isSystemKeyboardSupported = false;
  readonly preferredReflectionFormat: XRReflectionFormat = 'srgba8';
  /** @internal */
  readonly mode: 'inline' | 'immersive-ar';
  /** @internal */
  ended = false;
  /** @internal */
  readonly hitTestManager: HitTestManager;
  /** @internal */
  readonly anchorManager: AnchorManager;
  /** @internal */
  readonly worldMapManager: WorldMapManager;
  /** @internal */
  readonly faceManager: FaceManager;
  /** @internal */
  readonly imageTrackingManager: ImageTrackingManager;
  /** @internal */
  readonly planeManager: PlaneManager;
  /** @internal */
  readonly depthManager: DepthManager;

  declare onend: ((event: XRSessionEvent) => void) | null;
  declare onvisibilitychange: ((event: XRSessionEvent) => void) | null;
  declare oninputsourceschange: ((event: XRInputSourcesChangeEvent) => void) | null;
  declare onselect: ((event: XRInputSourceEvent) => void) | null;
  declare onselectstart: ((event: XRInputSourceEvent) => void) | null;
  declare onselectend: ((event: XRInputSourceEvent) => void) | null;
  declare onsqueeze: ((event: XRInputSourceEvent) => void) | null;
  declare onsqueezestart: ((event: XRInputSourceEvent) => void) | null;
  declare onsqueezeend: ((event: XRInputSourceEvent) => void) | null;

  private currentRenderState = new XRRenderState({
    depthNear: 0.1,
    depthFar: 1000,
    inlineVerticalFieldOfView: null,
    baseLayer: null,
  });
  private pendingRenderState: XRRenderState | null = null;
  private visibility: 'visible' | 'visible-blurred' | 'hidden' = 'visible';
  private readonly sources = new XRInputSourceArray();
  private callbacks = new Map<number, FrameCallback>();
  private nextHandle = 1;
  private inlineFrameRequest: number | null = null;
  private readonly rootSpaces = new Set<XRReferenceSpace>();
  private floorY: number | null = null;
  private viewportPoints = { width: 0, height: 0 };
  /** Counts native frames, so a frame whose camera image decodes after a newer frame arrived is dropped. */
  private frameSequence = 0;
  private readonly unsubscribers: (() => void)[] = [];
  private readonly presentation: Presentation | null;
  private readonly touchInput: TouchInput | null;
  private readonly overlayRoot: Element | null;
  private readonly options: SessionOptions;
  private readonly win: Window;

  /** @internal */
  constructor(options: SessionOptions) {
    super();
    this.options = options;
    this.win = options.win ?? window;
    this.mode = options.mode;
    this.enabledFeatures = Object.freeze([...options.enabledFeatures]);
    const immersive = options.mode === 'immersive-ar';
    this.environmentBlendMode = immersive ? 'alpha-blend' : 'opaque';
    this.overlayRoot = immersive && this.enabledFeatures.includes('dom-overlay') ? options.domOverlayRoot : null;
    this.hitTestManager = new HitTestManager(this, immersive ? options.bridge : null);
    this.anchorManager = new AnchorManager(this, immersive ? options.bridge : null);
    this.worldMapManager = new WorldMapManager(this, immersive ? options.bridge : null);
    this.faceManager = new FaceManager(this);
    this.imageTrackingManager = new ImageTrackingManager(this, options.trackedImageScores ?? []);
    this.planeManager = new PlaneManager(this);
    const depth = immersive && this.enabledFeatures.includes('depth-sensing') ? options.depth ?? null : null;
    this.depthManager = new DepthManager(immersive ? options.bridge : null, depth);
    if (immersive) {
      if (!options.bridge) throw new DOMException('Immersive sessions need the native bridge', 'NotSupportedError');
      const bridge = options.bridge;
      this.presentation = new Presentation(this.win.document);
      this.presentation.begin();
      this.presentation.showOverlay(this.overlayRoot as HTMLElement | null);
      this.touchInput = new TouchInput(this, () => this.overlayRoot, this.win);
      this.unsubscribers.push(
        bridge.on('frame', (message) => this.onNativeFrame(message)),
        bridge.on('visibility', (message) => this.setVisibility(message.state)),
        bridge.on('reset', (message) => this.resetSpaces(message.transform ? XRRigidTransform.fromMatrix(fromArray(message.transform)) : null)),
        bridge.on('sessionEnded', () => this.shutdown(false)),
      );
    } else {
      this.presentation = null;
      this.touchInput = null;
    }
  }

  get renderState(): XRRenderState {
    return this.currentRenderState;
  }

  get inputSources(): XRInputSourceArray {
    return this.sources;
  }

  get visibilityState(): 'visible' | 'visible-blurred' | 'hidden' {
    return this.visibility;
  }

  get depthUsage(): XRDepthUsage {
    return this.depthConfiguration().usage;
  }

  get depthDataFormat(): XRDepthDataFormat {
    return this.depthConfiguration().format;
  }

  get domOverlayState(): { type: 'screen' } | null {
    return this.overlayRoot ? { type: 'screen' } : null;
  }

  updateRenderState(init: RenderStateInit = {}): void {
    if (this.ended) throw new DOMException('The session has ended', 'InvalidStateError');
    if (init.baseLayer && (!(init.baseLayer instanceof XRWebGLLayer) || init.baseLayer.session !== this)) {
      throw new DOMException('baseLayer must be an XRWebGLLayer created for this session', 'InvalidStateError');
    }
    if (init.inlineVerticalFieldOfView != null && this.mode !== 'inline') {
      throw new DOMException('inlineVerticalFieldOfView is only for inline sessions', 'InvalidStateError');
    }
    const base = this.pendingRenderState ?? this.currentRenderState;
    const depthNear = Math.max(init.depthNear ?? base.depthNear, 0.0001);
    this.pendingRenderState = new XRRenderState({
      depthNear,
      depthFar: Math.max(init.depthFar ?? base.depthFar, depthNear + 0.0001),
      inlineVerticalFieldOfView:
        this.mode === 'inline'
          ? Math.min(Math.max(init.inlineVerticalFieldOfView ?? base.inlineVerticalFieldOfView ?? Math.PI / 2, 0.01), Math.PI - 0.01)
          : null,
      baseLayer: init.baseLayer ?? base.baseLayer,
    });
    if (this.mode === 'inline') this.scheduleInlineFrame();
  }

  requestReferenceSpace(type: ReferenceSpaceType): Promise<XRReferenceSpace> {
    if (this.ended) return Promise.reject(new DOMException('The session has ended', 'InvalidStateError'));
    const allowed =
      type === 'viewer' ||
      (type === 'local' && (this.mode === 'immersive-ar' || this.enabledFeatures.includes('local'))) ||
      ((type === 'local-floor' || type === 'unbounded') && this.enabledFeatures.includes(type));
    if (!allowed) {
      return Promise.reject(new DOMException(`Reference space "${type}" is not supported or not enabled`, 'NotSupportedError'));
    }
    const space = new XRReferenceSpace(this, type);
    this.rootSpaces.add(space);
    return Promise.resolve(space);
  }

  requestLightProbe(options: { reflectionFormat?: XRReflectionFormat } = {}): Promise<XRLightProbe> {
    if (this.ended) return Promise.reject(new DOMException('The session has ended', 'InvalidStateError'));
    if (!this.enabledFeatures.includes('light-estimation')) {
      return Promise.reject(new DOMException('The light-estimation feature is not enabled', 'NotSupportedError'));
    }
    const format = options.reflectionFormat ?? 'srgba8';
    if (format !== 'srgba8' && format !== 'rgba16f') return Promise.reject(new TypeError(`Unknown reflection format "${String(format)}"`));
    return Promise.resolve(new XRLightProbe(this));
  }

  requestHitTestSource(options: HitTestOptionsInit): Promise<XRHitTestSource> {
    return this.hitTestManager.request(options);
  }

  requestHitTestSourceForTransientInput(options: TransientHitTestOptionsInit): Promise<XRTransientInputHitTestSource> {
    return this.hitTestManager.requestForTransientInput(options);
  }

  /** @internal */
  createAnchorInLocal(transform: Mat4): Promise<XRAnchor> {
    return this.anchorManager.create(transform);
  }

  // MARK: - World maps (webxr-ios-world-map)

  /** How much of the room ARKit has mapped; a map can be saved once this is `extending` or `mapped`. */
  get worldMappingStatus(): WorldMappingStatus {
    return this.worldMapManager.status;
  }

  get persistentAnchors(): readonly string[] {
    return Object.freeze([...this.anchorManager.persistentHandles]);
  }

  /** Saves ARKit's map of the room, with the persistent anchors in it. */
  /** Whether ARKit can track each image in `trackedImages`, in order. */
  getTrackedImageScores(): Promise<XRImageTrackingScore[]> {
    if (!this.enabledFeatures.includes(IMAGE_TRACKING_FEATURE)) {
      return Promise.reject(new DOMException('The image-tracking feature is not enabled', 'NotSupportedError'));
    }
    return Promise.resolve([...this.imageTrackingManager.scores]);
  }

  getWorldMap(): Promise<XRWorldMap> {
    return this.worldMapManager.get();
  }

  /**
   * Restarts tracking from a saved map. Anchors from before are deleted; once ARKit recognizes the room, the
   * reference spaces fire `reset` and the map's persistent anchors can be restored.
   */
  async loadWorldMap(map: XRWorldMap | ArrayBuffer | ArrayBufferView): Promise<void> {
    const handles = await this.worldMapManager.load(map);
    if (this.ended) return;
    this.anchorManager.replaceWithMap(handles);
    this.resetSpaces(null);
  }

  restorePersistentAnchor(uuid: string): Promise<XRAnchor> {
    return this.anchorManager.restore(uuid);
  }

  deletePersistentAnchor(uuid: string): Promise<void> {
    return this.anchorManager.deletePersistent(uuid);
  }

  requestAnimationFrame(callback: FrameCallback): number {
    if (this.ended) return 0;
    if (typeof callback !== 'function') throw new TypeError('callback must be a function');
    const handle = this.nextHandle++;
    this.callbacks.set(handle, callback);
    if (this.mode === 'inline') this.scheduleInlineFrame();
    return handle;
  }

  cancelAnimationFrame(handle: number): void {
    this.callbacks.delete(handle);
  }

  end(): Promise<void> {
    if (this.ended) return Promise.reject(new DOMException('The session has already ended', 'InvalidStateError'));
    this.shutdown(true);
    return Promise.resolve();
  }

  // MARK: - Frames

  private onNativeFrame(message: FrameMessage): void {
    if (this.ended) return;
    const sequence = ++this.frameSequence;
    if (!message.camera || !this.enabledFeatures.includes('camera-access')) {
      this.processFrame(message, null);
      return;
    }
    decodeCameraImage(this.win, message.camera)
      .catch(() => null)
      .then((camera) => {
        if (this.ended || sequence !== this.frameSequence) {
          camera?.bitmap.close();
          return;
        }
        try {
          this.processFrame(message, camera);
        } finally {
          camera?.bitmap.close();
        }
      });
  }

  private processFrame(message: FrameMessage, camera: CameraImage | null): void {
    this.viewportPoints = message.viewport;
    const viewer = fromArray(message.viewer);
    this.updateFloor(message.floor ?? null, viewer);
    if (message.worldMapping) this.worldMapManager.status = message.worldMapping;
    this.depthManager.frameDidStart();
    const planes = this.enabledFeatures.includes('plane-detection')
      ? this.planeManager.apply(message.planes, this.win.performance.now())
      : new Map<string, Mat4>();
    this.runFrame(
      {
        timestamp: message.timestamp,
        viewer,
        projection: fromArray(message.projection),
        floorY: this.floorY ?? 0,
        emulatedPosition: message.tracking !== 'normal',
        hitTests: new Map(Object.entries(message.hitTests ?? {}).map(([id, hits]) => [Number(id), hits.map(fromArray)])),
        anchors: new Map((message.anchors ?? []).map((anchor) => [anchor.id, fromArray(anchor.transform)])),
        planes,
        light: message.light ?? null,
        depth: message.depth ?? null,
        camera,
        faces: this.enabledFeatures.includes(FACE_TRACKING_FEATURE)
          ? this.faceManager.apply(message.faces, this.win.performance.now())
          : new Map<string, FacePoses>(),
        images: this.enabledFeatures.includes(IMAGE_TRACKING_FEATURE)
          ? this.imageTrackingManager.apply(message.images)
          : new Map<number, ImagePose>(),
      },
      message.timestamp,
    );
  }

  /** Native reports the floor once it has found one; until then it is estimated below the first viewer position. */
  private updateFloor(nativeFloor: number | null, viewer: Mat4): void {
    if (nativeFloor === null) {
      if (this.floorY === null) this.floorY = viewer[13]! - ESTIMATED_FLOOR_DEPTH;
      return;
    }
    const previous = this.floorY;
    this.floorY = nativeFloor;
    if (previous === null || Math.abs(previous - nativeFloor) < 0.01) return;
    const moved = new XRRigidTransform({ y: previous - nativeFloor });
    for (const space of this.rootSpaces) {
      if (space.type !== 'local-floor') continue;
      space.dispatchEvent(new XRReferenceSpaceEvent('reset', { referenceSpace: space, transform: moved }));
    }
  }

  private runFrame(state: FrameState, nativeTimestamp: number): void {
    this.applyPendingRenderState();
    const layer = this.currentRenderState.baseLayer;
    if (this.mode === 'immersive-ar' && layer) {
      layer.resize(this.viewportPoints.width * this.options.pixelRatio, this.viewportPoints.height * this.options.pixelRatio);
    }
    state.projection = this.withDepthRange(state.projection);
    const now = this.win.performance.now();
    const frame = new XRFrame(this, state, now);
    frame.active = true;
    try {
      this.dispatchInput(frame);
      this.hitTestManager.update(state, this.sources);
      if (this.visibility !== 'hidden') this.runCallbacks(frame, now);
    } finally {
      frame.active = false;
      if (this.mode === 'immersive-ar' && !this.ended) this.options.bridge?.post('frameDone', { timestamp: nativeTimestamp });
    }
  }

  private runCallbacks(frame: XRFrame, now: number): void {
    const callbacks = this.callbacks;
    this.callbacks = new Map();
    frame.animationFrame = true;
    for (const callback of callbacks.values()) {
      if (this.ended) break;
      try {
        callback(now, frame);
      } catch (error) {
        reportError(error);
      }
    }
    frame.animationFrame = false;
  }

  private applyPendingRenderState(): void {
    if (!this.pendingRenderState) return;
    this.currentRenderState = this.pendingRenderState;
    this.pendingRenderState = null;
    this.presentation?.showCanvas(this.currentRenderState.baseLayer?.canvas ?? null);
  }

  /** Native projections use a fixed depth range; pages choose their own. */
  private withDepthRange(projection: Mat4): Mat4 {
    const { depthNear: n, depthFar: f } = this.currentRenderState;
    const m = Float32Array.from(projection);
    if (m[11] === -1 && m[15] === 0) {
      m[10] = (f + n) / (n - f);
      m[14] = (2 * f * n) / (n - f);
    }
    return m;
  }

  private scheduleInlineFrame(): void {
    if (this.inlineFrameRequest !== null || this.ended) return;
    this.inlineFrameRequest = this.win.requestAnimationFrame(() => {
      this.inlineFrameRequest = null;
      if (this.ended) return;
      if (this.options.isSuspended?.()) {
        this.scheduleInlineFrame();
        return;
      }
      this.applyPendingRenderState();
      const canvas = this.currentRenderState.baseLayer?.canvas;
      const aspect = canvas && canvas.height ? canvas.width / canvas.height : 1;
      const fov = this.currentRenderState.inlineVerticalFieldOfView ?? Math.PI / 2;
      const { depthNear, depthFar } = this.currentRenderState;
      this.runFrame(
        {
          timestamp: 0,
          viewer: identity(),
          projection: perspective(fov, aspect, depthNear, depthFar),
          floorY: 0,
          emulatedPosition: false,
          hitTests: new Map(),
          anchors: new Map(),
          planes: new Map(),
          light: null,
          depth: null,
          camera: null,
          faces: new Map(),
          images: new Map(),
        },
        0,
      );
    });
  }

  // MARK: - Input

  private dispatchInput(frame: XRFrame): void {
    for (const action of this.touchInput?.takeActions() ?? []) {
      const source = action.source;
      if (action.kind === 'start') {
        this.sources.push(source);
        this.fireSourcesChange([source], []);
        this.fireInput('selectstart', frame, source);
        continue;
      }
      if (action.kind === 'end') this.fireInput('select', frame, source);
      this.fireInput('selectend', frame, source);
      const index = this.sources.indexOf(source);
      if (index !== -1) this.sources.splice(index, 1);
      this.fireSourcesChange([], [source]);
    }
  }

  private fireInput(type: string, frame: XRFrame, inputSource: XRInputSource): void {
    this.dispatchEvent(new XRInputSourceEvent(type, { frame, inputSource }));
  }

  private fireSourcesChange(added: XRInputSource[], removed: XRInputSource[]): void {
    this.dispatchEvent(new XRInputSourcesChangeEvent('inputsourceschange', { session: this, added, removed }));
  }

  private depthConfiguration(): DepthConfiguration {
    const configuration = this.depthManager.configuration;
    if (!configuration) throw new DOMException('The depth-sensing feature is not enabled', 'InvalidStateError');
    return configuration;
  }

  // MARK: - Session events

  private setVisibility(state: 'visible' | 'hidden'): void {
    if (this.ended || state === this.visibility) return;
    this.visibility = state;
    this.dispatchEvent(new XRSessionEvent('visibilitychange', { session: this }));
  }

  private resetSpaces(transform: XRRigidTransform | null): void {
    for (const space of this.rootSpaces) {
      space.dispatchEvent(new XRReferenceSpaceEvent('reset', { referenceSpace: space, transform }));
    }
  }

  private shutdown(notifyNative: boolean): void {
    if (this.ended) return;
    this.ended = true;
    if (notifyNative && this.mode === 'immersive-ar') this.options.bridge?.post('endSession');
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe();
    this.touchInput?.stop();
    this.hitTestManager.clear();
    this.anchorManager.clear();
    this.planeManager.clear();
    this.faceManager.clear();
    this.imageTrackingManager.clear();
    this.depthManager.clear();
    this.presentation?.end();
    if (this.inlineFrameRequest !== null) this.win.cancelAnimationFrame(this.inlineFrameRequest);
    this.callbacks.clear();
    const removed = [...this.sources];
    this.sources.length = 0;
    if (removed.length) this.fireSourcesChange([], removed);
    this.options.onEnd(this);
    this.dispatchEvent(new XRSessionEvent('end', { session: this }));
  }
}
defineEventHandlers(XRSession, [
  'end',
  'visibilitychange',
  'inputsourceschange',
  'select',
  'selectstart',
  'selectend',
  'squeeze',
  'squeezestart',
  'squeezeend',
]);

/** Reports a page callback's exception without stopping the frame; `setTimeout` rethrows would hide its details. */
function reportError(error: unknown): void {
  const scope = globalThis as { reportError?: (error: unknown) => void };
  if (typeof scope.reportError === 'function') {
    scope.reportError(error);
  } else {
    console.error(error);
  }
}
