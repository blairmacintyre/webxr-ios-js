import type { XRFrame } from './XRFrame';
import type { XRInputSource } from '../input/XRInputSource';
import type { XRReferenceSpace } from './spaces';
import type { XRRigidTransform } from './XRRigidTransform';
import type { XRSession } from './XRSession';

export class XRSessionEvent extends Event {
  readonly session: XRSession;

  constructor(type: string, init: EventInit & { session: XRSession }) {
    super(type, init);
    this.session = init.session;
  }
}

export class XRInputSourceEvent extends Event {
  readonly frame: XRFrame;
  readonly inputSource: XRInputSource;

  constructor(type: string, init: EventInit & { frame: XRFrame; inputSource: XRInputSource }) {
    super(type, init);
    this.frame = init.frame;
    this.inputSource = init.inputSource;
  }
}

export class XRInputSourcesChangeEvent extends Event {
  readonly session: XRSession;
  readonly added: readonly XRInputSource[];
  readonly removed: readonly XRInputSource[];

  constructor(
    type: string,
    init: EventInit & { session: XRSession; added: XRInputSource[]; removed: XRInputSource[] },
  ) {
    super(type, init);
    this.session = init.session;
    this.added = Object.freeze([...init.added]);
    this.removed = Object.freeze([...init.removed]);
  }
}

export class XRReferenceSpaceEvent extends Event {
  readonly referenceSpace: XRReferenceSpace;
  readonly transform: XRRigidTransform | null;

  constructor(
    type: string,
    init: EventInit & { referenceSpace: XRReferenceSpace; transform?: XRRigidTransform | null },
  ) {
    super(type, init);
    this.referenceSpace = init.referenceSpace;
    this.transform = init.transform ?? null;
  }
}

/** Adds `on<type>` handler properties, like the DOM's, to an EventTarget subclass. */
export function defineEventHandlers(target: { prototype: EventTarget }, types: string[]): void {
  for (const type of types) {
    const key = Symbol(`on${type}`);
    Object.defineProperty(target.prototype, `on${type}`, {
      configurable: true,
      enumerable: true,
      get(this: Record<symbol, EventListener | null>) {
        return this[key] ?? null;
      },
      set(this: EventTarget & Record<symbol, EventListener | null>, handler: EventListener | null) {
        const old = this[key];
        if (old) this.removeEventListener(type, old);
        this[key] = typeof handler === 'function' ? handler : null;
        if (this[key]) this.addEventListener(type, this[key]!);
      },
    });
  }
}
