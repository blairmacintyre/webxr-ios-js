import type { Bridge } from '../bridge/bridge';
import type { CreateAnchorResult } from '../bridge/protocol';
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
}

/** The anchors tracked in a frame. */
export class XRAnchorSet extends Set<XRAnchor> {}

/** Creates and deletes a session's anchors through native. */
export class AnchorManager {
  private readonly anchors = new Map<string, XRAnchor>();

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
  }
}
