import type { Bridge } from '../bridge/bridge';
import type { GetWorldMapResult, LoadWorldMapResult, WorldMappingStatus } from '../bridge/protocol';
import type { XRSession } from '../core/XRSession';

/** The custom feature for saving and restoring ARKit world maps and the anchors in them. */
export const WORLD_MAP_FEATURE = 'webxr-ios-world-map';

/**
 * A saved map of the room. `data` is ARKit's archived world map; keep it (for example in IndexedDB) and pass it to
 * `XRSession.loadWorldMap` later to relocalize against the same room and restore its persistent anchors.
 */
export class XRWorldMap {
  readonly data: ArrayBuffer;
  /** Persistent anchor handles saved in the map. */
  readonly anchors: readonly string[];

  constructor(data: ArrayBuffer, anchors: readonly string[] = []) {
    this.data = data;
    this.anchors = Object.freeze([...anchors]);
  }
}

/** Saves and loads a session's world maps through native, and tracks its mapping status. */
export class WorldMapManager {
  status: WorldMappingStatus = 'not-available';

  constructor(
    private readonly session: XRSession,
    private readonly bridge: Bridge | null,
  ) {}

  get enabled(): boolean {
    return !!this.bridge && this.session.enabledFeatures.includes(WORLD_MAP_FEATURE);
  }

  check(): Bridge {
    if (!this.bridge || !this.enabled) {
      throw new DOMException(`The ${WORLD_MAP_FEATURE} feature is not enabled`, 'NotSupportedError');
    }
    if (this.session.ended) throw new DOMException('The session has ended', 'InvalidStateError');
    return this.bridge;
  }

  async get(): Promise<XRWorldMap> {
    const result = await this.check().request<GetWorldMapResult>('getWorldMap');
    return new XRWorldMap(base64ToBuffer(result.data), result.anchors);
  }

  async load(map: XRWorldMap | ArrayBuffer | ArrayBufferView): Promise<string[]> {
    const bridge = this.check();
    const result = await bridge.request<LoadWorldMapResult>('loadWorldMap', { data: bufferToBase64(bytesOf(map)) });
    this.status = 'not-available';
    return result.anchors;
  }
}

function bytesOf(map: XRWorldMap | ArrayBuffer | ArrayBufferView): Uint8Array {
  if (map instanceof XRWorldMap) return new Uint8Array(map.data);
  if (ArrayBuffer.isView(map)) return new Uint8Array(map.buffer, map.byteOffset, map.byteLength);
  if (map instanceof ArrayBuffer) return new Uint8Array(map);
  throw new TypeError('Expected an XRWorldMap, ArrayBuffer or typed array');
}

export function base64ToBuffer(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export function bufferToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}
