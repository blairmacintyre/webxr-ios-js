import type { Bridge } from '../bridge/bridge';
import type { HelloResult, RequestSessionResult } from '../bridge/protocol';
import { PROTOCOL_VERSION } from '../bridge/protocol';
import { chooseDepthConfiguration, type DepthStateInit } from '../modules/depth';
import { encodeTrackedImages, IMAGE_TRACKING_FEATURE } from '../modules/image-tracking';
import { defineEventHandlers } from './events';
import { XRSession, type XRSessionMode } from './XRSession';

const MODES: readonly string[] = ['inline', 'immersive-ar', 'immersive-vr'];

interface SessionInit {
  requiredFeatures?: unknown[];
  optionalFeatures?: unknown[];
  domOverlay?: { root?: Element | null } | null;
  depthSensing?: DepthStateInit | null;
  trackedImages?: unknown[] | null;
}

/** `navigator.xr`. */
export class XRSystem extends EventTarget {
  declare ondevicechange: ((event: Event) => void) | null;
  private hello: Promise<HelloResult> | null = null;
  private immersiveSession: XRSession | null = null;
  private pendingImmersive = false;

  /** @internal */
  constructor(private readonly bridge: Bridge | null, private readonly win: Window = window) {
    super();
  }

  isSessionSupported(mode: XRSessionMode): Promise<boolean> {
    if (!MODES.includes(mode)) return Promise.reject(new TypeError(`Unknown session mode "${String(mode)}"`));
    if (mode === 'inline') return Promise.resolve(true);
    if (mode !== 'immersive-ar' || !this.bridge) return Promise.resolve(false);
    return this.connect().then(
      () => true,
      () => false,
    );
  }

  async requestSession(mode: XRSessionMode, init: SessionInit = {}): Promise<XRSession> {
    if (!MODES.includes(mode)) throw new TypeError(`Unknown session mode "${String(mode)}"`);
    if (mode === 'immersive-vr') throw new DOMException('immersive-vr sessions are not supported', 'NotSupportedError');
    const required = featureList(init.requiredFeatures);
    const optional = featureList(init.optionalFeatures);
    if (mode === 'inline') {
      const unsupported = required.find((feature) => feature !== 'viewer');
      if (unsupported) throw new DOMException(`Feature "${unsupported}" is not supported inline`, 'NotSupportedError');
      return new XRSession({
        mode,
        enabledFeatures: ['viewer'],
        bridge: null,
        pixelRatio: this.win.devicePixelRatio || 1,
        domOverlayRoot: null,
        onEnd: () => {},
        isSuspended: () => this.immersiveSession !== null,
        win: this.win,
      });
    }
    if (!this.bridge) throw new DOMException('immersive-ar sessions are not supported', 'NotSupportedError');
    if (this.immersiveSession || this.pendingImmersive) {
      throw new DOMException('An immersive session is already running', 'InvalidStateError');
    }
    this.pendingImmersive = true;
    try {
      const hello = await this.connect();
      const root = init.domOverlay?.root ?? null;
      if (!root) {
        if (required.includes('dom-overlay')) throw new DOMException('dom-overlay needs domOverlay.root', 'NotSupportedError');
        removeFeature(optional, 'dom-overlay');
      }
      const depth = chooseDepthConfiguration(init.depthSensing ?? undefined);
      if (!depth) {
        if (required.includes('depth-sensing')) {
          throw new DOMException('depthSensing asks for a usage or format that is not supported', 'NotSupportedError');
        }
        removeFeature(optional, 'depth-sensing');
      }
      let trackedImages: Awaited<ReturnType<typeof encodeTrackedImages>> = [];
      if (required.includes(IMAGE_TRACKING_FEATURE) || optional.includes(IMAGE_TRACKING_FEATURE)) {
        if (init.trackedImages?.length) {
          trackedImages = await encodeTrackedImages(init.trackedImages, this.win.document);
        } else if (required.includes(IMAGE_TRACKING_FEATURE)) {
          throw new DOMException('image-tracking needs trackedImages', 'NotSupportedError');
        } else {
          removeFeature(optional, IMAGE_TRACKING_FEATURE);
        }
      }
      const result = await this.bridge.request<RequestSessionResult>('requestSession', {
        mode,
        requiredFeatures: unique(['viewer', 'local', ...required]),
        optionalFeatures: unique(optional),
        ...(trackedImages.length ? { trackedImages } : {}),
      });
      const session = new XRSession({
        mode,
        enabledFeatures: result.enabledFeatures,
        bridge: this.bridge,
        pixelRatio: hello.device.screen?.scale ?? (this.win.devicePixelRatio || 1),
        domOverlayRoot: root,
        depth,
        trackedImageScores: result.trackedImageScores ?? [],
        onEnd: (ended) => {
          if (this.immersiveSession === ended) this.immersiveSession = null;
        },
        win: this.win,
      });
      this.immersiveSession = session;
      return session;
    } finally {
      this.pendingImmersive = false;
    }
  }

  private connect(): Promise<HelloResult> {
    if (!this.hello) {
      this.hello = this.bridge!.request<HelloResult>('hello', { versions: [PROTOCOL_VERSION] });
      this.hello.catch(() => {
        this.hello = null;
      });
    }
    return this.hello;
  }
}
defineEventHandlers(XRSystem, ['devicechange']);

function featureList(features: unknown[] | undefined): string[] {
  return (features ?? []).map((feature) => String(feature));
}

function unique(features: string[]): string[] {
  return [...new Set(features)];
}

function removeFeature(features: string[], feature: string): void {
  const index = features.indexOf(feature);
  if (index !== -1) features.splice(index, 1);
}
