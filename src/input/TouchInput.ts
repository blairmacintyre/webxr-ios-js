import { fromRotationTranslation, invert, multiply, normalize, rotationFromNegativeZ, transformPoint, type Mat4, type Vec3 } from '../math/mat4';
import { XRDerivedSpace } from '../core/spaces';
import type { FrameState } from '../core/XRFrame';
import type { XRSession } from '../core/XRSession';
import { XRInputSource } from './XRInputSource';

interface Touch {
  id: number;
  x: number;
  y: number;
  source: XRInputSource | null;
}

export type TouchAction = { kind: 'start' | 'end' | 'cancel'; source: XRInputSource };

/**
 * Turns screen touches into transient `screen` input sources. Touches are queued and handed to the session at its
 * next frame, which fires `inputsourceschange` and the `select*` events.
 */
export class TouchInput {
  private readonly touches = new Map<number, Touch>();
  private readonly queue: { kind: 'start' | 'end' | 'cancel'; touch: Touch }[] = [];
  private readonly onTouch = (event: TouchEvent) => this.handle(event);

  constructor(
    private readonly session: XRSession,
    private readonly overlayRoot: () => Element | null,
    private readonly target: Window = window,
  ) {
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      target.addEventListener(type, this.onTouch as EventListener, { capture: true, passive: true });
    }
  }

  stop(): void {
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      this.target.removeEventListener(type, this.onTouch as EventListener, { capture: true });
    }
    this.touches.clear();
    this.queue.length = 0;
  }

  /**
   * The touches that started or ended since the last frame, in order. A tap that starts and ends between two frames
   * ends one frame later, so the page sees its input source for at least a frame (and transient hit tests can run).
   */
  takeActions(): TouchAction[] {
    const actions: TouchAction[] = [];
    const started = new Set<Touch>();
    const deferred: typeof this.queue = [];
    for (const entry of this.queue.splice(0)) {
      const { kind, touch } = entry;
      if (kind === 'start') {
        touch.source = new XRInputSource(new XRDerivedSpace(this.session, (frame) => this.rayInLocal(touch, frame)));
        started.add(touch);
      } else if (started.has(touch)) {
        deferred.push(entry);
        continue;
      }
      if (touch.source) actions.push({ kind, source: touch.source });
    }
    this.queue.unshift(...deferred);
    return actions;
  }

  private handle(event: TouchEvent): void {
    for (const changed of Array.from(event.changedTouches)) {
      const point = this.normalizedPoint(changed.clientX, changed.clientY);
      if (event.type === 'touchstart') {
        if (this.touches.has(changed.identifier) || !this.allowsSelect(changed.target)) continue;
        const touch: Touch = { id: changed.identifier, ...point, source: null };
        this.touches.set(touch.id, touch);
        this.queue.push({ kind: 'start', touch });
        continue;
      }
      const touch = this.touches.get(changed.identifier);
      if (!touch) continue;
      touch.x = point.x;
      touch.y = point.y;
      if (event.type === 'touchmove') continue;
      this.touches.delete(touch.id);
      this.queue.push({ kind: event.type === 'touchend' ? 'end' : 'cancel', touch });
    }
  }

  /** In the DOM overlay, a `beforexrselect` listener that cancels the event keeps the touch out of WebXR. */
  private allowsSelect(target: EventTarget | null): boolean {
    const root = this.overlayRoot();
    if (!root || !(target instanceof Node) || !root.contains(target)) return true;
    const event = new Event('beforexrselect', { bubbles: true, cancelable: true });
    return target.dispatchEvent(event);
  }

  private normalizedPoint(clientX: number, clientY: number): { x: number; y: number } {
    const viewport = this.target.visualViewport;
    const left = viewport?.offsetLeft ?? 0;
    const top = viewport?.offsetTop ?? 0;
    const width = viewport?.width ?? this.target.innerWidth;
    const height = viewport?.height ?? this.target.innerHeight;
    return { x: (clientX - left) / width, y: (clientY - top) / height };
  }

  /** The touch's ray: from the near plane under the finger, pointing into the scene. */
  private rayInLocal(touch: Touch, frame: FrameState): Mat4 | null {
    const inverseProjection = invert(frame.projection);
    if (!inverseProjection) return null;
    const ndcX = touch.x * 2 - 1;
    const ndcY = 1 - touch.y * 2;
    const near: Vec3 = transformPoint(inverseProjection, [ndcX, ndcY, -1]);
    const far: Vec3 = transformPoint(inverseProjection, [ndcX, ndcY, 1]);
    const direction = normalize([far[0] - near[0], far[1] - near[1], far[2] - near[2]]);
    return multiply(frame.viewer, fromRotationTranslation(rotationFromNegativeZ(direction), near));
  }
}
