import { install } from '../src/index';
import type {
  CameraImageData,
  DepthData,
  FaceData,
  ImageTrackingData,
  LightData,
  NativeMessage,
  PlaneChanges,
  WorldMappingStatus,
} from '../src/bridge/protocol';
import type { XRSystem } from '../src/core/XRSystem';

export interface PostedMessage {
  v: number;
  type: string;
  id?: number;
  [key: string]: unknown;
}

/** A column-major translation matrix. */
export function translation(x: number, y: number, z: number): number[] {
  return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1];
}

/** A symmetric perspective projection with a fixed native depth range (0.001 to 1000). */
export function nativeProjection(aspect = 0.5, fovY = Math.PI / 2): number[] {
  const f = 1 / Math.tan(fovY / 2);
  const n = 0.001;
  const far = 1000;
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + n) / (n - far), -1, 0, 0, (2 * far * n) / (n - far), 0];
}

/**
 * Stands in for the app: records what the page posts, answers `hello` and `requestSession`, and pushes frames.
 */
export class FakeNative {
  readonly posted: PostedMessage[] = [];
  enabledFeatures: string[] | null = null;
  denySession: { name: string; message: string } | null = null;
  private anchorCount = 0;
  /** What `getWorldMap` returns, base64, and the handles `loadWorldMap` restores. */
  worldMapData = 'AAEC';
  persistentHandles: string[] = [];
  /** What `requestSession` reports for the session's tracked images. */
  trackedImageScores: ('untrackable' | 'trackable')[] | null = null;
  readonly system: XRSystem;

  constructor() {
    (window as unknown as { webkit: unknown }).webkit = {
      messageHandlers: {
        webxr: { postMessage: (message: PostedMessage) => this.handle(message) },
      },
    };
    this.system = install(window)!;
  }

  static reset(): void {
    delete (window as unknown as { webkit?: unknown }).webkit;
    delete (window.navigator as unknown as { xr?: unknown }).xr;
    document.documentElement.className = '';
    document.head.innerHTML = '';
    document.body.innerHTML = '';
  }

  messages(type: string): PostedMessage[] {
    return this.posted.filter((message) => message.type === type);
  }

  push(message: NativeMessage): void {
    (window as unknown as { __webxrIOS: { receive(message: NativeMessage): void } }).__webxrIOS.receive(message);
  }

  frame(
    options: {
      timestamp?: number;
      viewer?: number[];
      floor?: number;
      width?: number;
      height?: number;
      hitTests?: Record<string, number[][]>;
      anchors?: { id: string; transform: number[] }[];
      planes?: PlaneChanges;
      light?: LightData;
      depth?: DepthData;
      camera?: CameraImageData;
      worldMapping?: WorldMappingStatus;
      faces?: FaceData[];
      images?: ImageTrackingData[];
    } = {},
  ): void {
    const width = options.width ?? 400;
    const height = options.height ?? 800;
    this.push({
      type: 'frame',
      timestamp: options.timestamp ?? 1000,
      viewer: options.viewer ?? translation(0, 1.6, 0),
      projection: nativeProjection(width / height),
      viewport: { width, height },
      tracking: 'normal',
      ...(options.floor === undefined ? {} : { floor: options.floor }),
      ...(options.hitTests ? { hitTests: options.hitTests } : {}),
      ...(options.anchors ? { anchors: options.anchors } : {}),
      ...(options.planes ? { planes: options.planes } : {}),
      ...(options.light ? { light: options.light } : {}),
      ...(options.depth ? { depth: options.depth } : {}),
      ...(options.camera ? { camera: options.camera } : {}),
      ...(options.worldMapping ? { worldMapping: options.worldMapping } : {}),
      ...(options.faces ? { faces: options.faces } : {}),
      ...(options.images ? { images: options.images } : {}),
    });
  }

  private handle(message: PostedMessage): void {
    this.posted.push(message);
    if (message.id === undefined) return;
    const id = message.id;
    queueMicrotask(() => {
      if (message.type === 'hello') {
        this.push({ type: 'reply', id, ok: true, result: { version: 2, features: [], device: { screen: { width: 400, height: 800, scale: 3 } } } });
      } else if (message.type === 'createAnchor' || message.type === 'restoreAnchor') {
        this.push({ type: 'reply', id, ok: true, result: { anchorId: `anchor-${++this.anchorCount}` } });
      } else if (message.type === 'getWorldMap') {
        this.push({ type: 'reply', id, ok: true, result: { data: this.worldMapData, anchors: this.persistentHandles } });
      } else if (message.type === 'loadWorldMap') {
        this.push({ type: 'reply', id, ok: true, result: { anchors: this.persistentHandles } });
      } else if (message.type === 'persistAnchor') {
        this.push({ type: 'reply', id, ok: true, result: { handle: `handle-for-${message.anchorId as string}` } });
      } else if (message.type === 'deletePersistentAnchor') {
        this.push({ type: 'reply', id, ok: true, result: {} });
      } else if (message.type === 'requestSession') {
        if (this.denySession) {
          this.push({ type: 'reply', id, ok: false, error: this.denySession });
          return;
        }
        const requested = [...(message.requiredFeatures as string[]), ...(message.optionalFeatures as string[])];
        const result = {
          enabledFeatures: this.enabledFeatures ?? requested,
          ...(this.trackedImageScores ? { trackedImageScores: this.trackedImageScores } : {}),
        };
        this.push({ type: 'reply', id, ok: true, result });
      }
    });
  }
}

/** A stand-in WebGL context backed by a real canvas element. */
export function fakeContext(canvas = document.createElement('canvas')): WebGLRenderingContext {
  return {
    canvas,
    getContextAttributes: () => ({ antialias: true }),
    isContextLost: () => false,
    get drawingBufferWidth() {
      return canvas.width;
    },
    get drawingBufferHeight() {
      return canvas.height;
    },
  } as unknown as WebGLRenderingContext;
}

/** Dispatches a touch event on `target` with one changed touch. */
export function touch(type: string, target: EventTarget, id: number, clientX: number, clientY: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'changedTouches', { value: [{ identifier: id, clientX, clientY, target }] });
  target.dispatchEvent(event);
}
