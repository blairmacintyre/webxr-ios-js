import type { Bridge } from '../bridge/bridge';
import type { CreateAnchorResult, PersistAnchorResult } from '../bridge/protocol';
import { XRDerivedSpace, type XRSpace } from '../core/spaces';
import type { FrameState } from '../core/XRFrame';
import type { XRSession } from '../core/XRSession';
import type { Mat4 } from '../math/mat4';

/** A point ARKit keeps fixed to the real world as its map improves. */
export class XRAnchor {
  readonly anchorSpace: XRSpace;
  /** @internal */
  readonly id: string;
  /** @internal */
  deleted = false;
  private readonly manager: AnchorManager;

  /** @internal */
  constructor(session: XRSession, id: string, manager: AnchorManager) {
    this.id = id;
    this.manager = manager;
    this.anchorSpace = new XRDerivedSpace(session, (frame) => (this.deleted ? null : frame.anchors.get(id) ?? null));
  }

  delete(): void {
    if (this.deleted) return;
    this.deleted = true;
    this.manager.remove(this);
  }

  /**
   * Keeps the anchor in world maps saved from now on and returns its handle. After loading such a map in a later
   * session, `XRSession.restorePersistentAnchor(handle)` tracks it again. Needs `webxr-ios-world-map`.
   */
  requestPersistentHandle(): Promise<string> {
    return this.manager.persist(this);
  }
}

/** The anchors tracked in a frame. */
export class XRAnchorSet extends Set<XRAnchor> {}

/** Creates and deletes a session's anchors through native. */
export class AnchorManager {
  private readonly anchors = new Map<string, XRAnchor>();
  /** Persistent anchor handles in the session: requested this session, or restored from a loaded map. */
  readonly persistentHandles = new Set<string>();

  constructor(
    private readonly session: XRSession,
    private readonly bridge: Bridge | null,
  ) {}

  async create(transformInLocal: Mat4): Promise<XRAnchor> {
    if (!this.bridge || !this.session.enabledFeatures.includes('anchors')) {
      throw new DOMException('The anchors feature is not enabled', 'NotSupportedError');
    }
    if (this.session.ended) throw new DOMException('The session has ended', 'InvalidStateError');
    const { anchorId } = await this.bridge.request<CreateAnchorResult>('createAnchor', { transform: Array.from(transformInLocal) });
    if (this.session.ended) throw new DOMException('The session has ended', 'InvalidStateError');
    const anchor = new XRAnchor(this.session, anchorId, this);
    this.anchors.set(anchorId, anchor);
    return anchor;
  }

  async persist(anchor: XRAnchor): Promise<string> {
    const bridge = this.session.worldMapManager.check();
    if (anchor.deleted) throw new DOMException('The anchor has been deleted', 'InvalidStateError');
    const { handle } = await bridge.request<PersistAnchorResult>('persistAnchor', { anchorId: anchor.id });
    this.persistentHandles.add(handle);
    return handle;
  }

  async restore(handle: string): Promise<XRAnchor> {
    const bridge = this.session.worldMapManager.check();
    const { anchorId } = await bridge.request<CreateAnchorResult>('restoreAnchor', { handle: String(handle) });
    if (this.session.ended) throw new DOMException('The session has ended', 'InvalidStateError');
    const anchor = new XRAnchor(this.session, anchorId, this);
    this.anchors.set(anchorId, anchor);
    return anchor;
  }

  async deletePersistent(handle: string): Promise<void> {
    const bridge = this.session.worldMapManager.check();
    await bridge.request('deletePersistentAnchor', { handle: String(handle) });
    this.persistentHandles.delete(String(handle));
  }

  /** A world map was loaded: every anchor from before is gone, and the map's persistent anchors can be restored. */
  replaceWithMap(handles: string[]): void {
    for (const anchor of this.anchors.values()) anchor.deleted = true;
    this.anchors.clear();
    this.persistentHandles.clear();
    for (const handle of handles) this.persistentHandles.add(handle);
  }

  /** @internal */
  remove(anchor: XRAnchor): void {
    this.anchors.delete(anchor.id);
    if (!this.session.ended) this.bridge?.post('deleteAnchor', { anchorId: anchor.id });
  }

  tracked(frame: FrameState): XRAnchorSet {
    const set = new XRAnchorSet();
    for (const [id, anchor] of this.anchors) {
      if (frame.anchors.has(id)) set.add(anchor);
    }
    return set;
  }

  clear(): void {
    for (const anchor of this.anchors.values()) anchor.deleted = true;
    this.anchors.clear();
    this.persistentHandles.clear();
  }
}
