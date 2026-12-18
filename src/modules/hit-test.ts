import type { Bridge } from '../bridge/bridge';
import type { HitTestEntityType } from '../bridge/protocol';
import { XRReferenceSpace, XRSpace } from '../core/spaces';
import { XRPose } from '../core/views';
import type { FrameState, XRFrame } from '../core/XRFrame';
import { XRRigidTransform } from '../core/XRRigidTransform';
import type { XRSession } from '../core/XRSession';
import type { XRInputSource } from '../input/XRInputSource';
import { identity, invert, multiply, type Mat4, type Vec3 } from '../math/mat4';
import type { XRAnchor } from './anchors';
import { XRRay } from './XRRay';

const ENTITY_TYPES: readonly string[] = ['point', 'plane', 'mesh'];

export interface HitTestOptionsInit {
  space: XRSpace;
  offsetRay?: XRRay;
  entityTypes?: HitTestEntityType[];
}

export interface TransientHitTestOptionsInit {
  profile: string;
  offsetRay?: XRRay;
  entityTypes?: HitTestEntityType[];
}

export class XRHitTestSource {
  /** @internal */
  readonly id: number;
  private readonly manager: HitTestManager;

  /** @internal */
  constructor(id: number, manager: HitTestManager) {
    this.id = id;
    this.manager = manager;
  }

  cancel(): void {
    this.manager.cancel(this.id);
  }
}

export class XRTransientInputHitTestSource {
  /** @internal */
  readonly id: number;
  private readonly manager: HitTestManager;

  /** @internal */
  constructor(id: number, manager: HitTestManager) {
    this.id = id;
    this.manager = manager;
  }

  cancel(): void {
    this.manager.cancelTransient(this.id);
  }
}

export class XRHitTestResult {
  /** @internal */
  readonly frame: XRFrame;
  /** @internal */
  readonly transformInLocal: Mat4;

  /** @internal */
  constructor(frame: XRFrame, transformInLocal: Mat4) {
    this.frame = frame;
    this.transformInLocal = transformInLocal;
  }

  getPose(baseSpace: XRSpace): XRPose | null {
    if (!this.frame.active) throw new DOMException('The frame is not active', 'InvalidStateError');
    if (!(baseSpace instanceof XRSpace)) throw new TypeError('Expected an XRSpace');
    const base = baseSpace.originInLocal(this.frame.state);
    const inverse = base && invert(base);
    return inverse ? new XRPose(XRRigidTransform.fromMatrix(multiply(inverse, this.transformInLocal)), false) : null;
  }

  createAnchor(): Promise<XRAnchor> {
    return this.frame.session.createAnchorInLocal(this.transformInLocal);
  }
}

export class XRTransientInputHitTestResult {
  readonly inputSource: XRInputSource;
  readonly results: readonly XRHitTestResult[];

  /** @internal */
  constructor(inputSource: XRInputSource, results: XRHitTestResult[]) {
    this.inputSource = inputSource;
    this.results = Object.freeze([...results]);
  }
}

/** A ray native casts every frame. Viewer rays are applied by native to the current camera pose. */
interface NativeSource {
  id: number;
  entityTypes: HitTestEntityType[];
  /** Set for rays relative to the viewer, which native moves with the camera itself. */
  viewerRay: { origin: Vec3; direction: Vec3 } | null;
  /** For other rays: locates the ray in `local` coordinates each frame. */
  locate: ((frame: FrameState) => Mat4 | null) | null;
  offsetRay: XRRay;
  sent: string | null;
}

interface TransientSource {
  profile: string;
  offsetRay: XRRay;
  entityTypes: HitTestEntityType[];
  /** The native source for each matching input source. */
  perInput: Map<XRInputSource, number>;
}

/** Hit-test sources for one session. Native IDs are shared by both kinds. */
export class HitTestManager {
  private nextId = 1;
  private readonly sources = new Map<number, NativeSource>();
  private readonly transients = new Map<number, TransientSource>();

  constructor(
    private readonly session: XRSession,
    private readonly bridge: Bridge | null,
  ) {}

  request(options: HitTestOptionsInit): Promise<XRHitTestSource> {
    const error = this.checkEnabled();
    if (error) return Promise.reject(error);
    if (!options || !(options.space instanceof XRSpace)) return Promise.reject(new TypeError('options.space must be an XRSpace'));
    const entityTypes = parseEntityTypes(options.entityTypes);
    if (entityTypes instanceof Error) return Promise.reject(entityTypes);
    const id = this.addNativeSource(options.space, options.offsetRay ?? new XRRay(), entityTypes);
    return Promise.resolve(new XRHitTestSource(id, this));
  }

  requestForTransientInput(options: TransientHitTestOptionsInit): Promise<XRTransientInputHitTestSource> {
    const error = this.checkEnabled();
    if (error) return Promise.reject(error);
    if (!options || typeof options.profile !== 'string') return Promise.reject(new TypeError('options.profile must be a string'));
    const entityTypes = parseEntityTypes(options.entityTypes);
    if (entityTypes instanceof Error) return Promise.reject(entityTypes);
    const id = this.nextId++;
    this.transients.set(id, { profile: options.profile, offsetRay: options.offsetRay ?? new XRRay(), entityTypes, perInput: new Map() });
    return Promise.resolve(new XRTransientInputHitTestSource(id, this));
  }

  /** Before the page's callbacks: follow input sources and send rays that moved. Results come in a later frame. */
  update(frame: FrameState, inputSources: readonly XRInputSource[]): void {
    for (const transient of this.transients.values()) {
      for (const [input, id] of transient.perInput) {
        if (!inputSources.includes(input)) {
          transient.perInput.delete(input);
          this.cancel(id);
        }
      }
      for (const input of inputSources) {
        if (transient.perInput.has(input) || !matchesProfile(input, transient.profile)) continue;
        transient.perInput.set(input, this.addNativeSource(input.targetRaySpace, transient.offsetRay, transient.entityTypes));
      }
    }
    for (const source of this.sources.values()) {
      if (!source.locate) continue;
      const space = source.locate(frame);
      if (!space) continue;
      const ray = XRRay.transformed(space, source.offsetRay);
      const key = ray.origin.concat(ray.direction).map((n) => n.toFixed(4)).join(',');
      if (key === source.sent) continue;
      this.bridge?.post(source.sent === null ? 'hitTestSource' : 'updateHitTestSource', {
        sourceId: source.id,
        space: 'local',
        origin: ray.origin,
        direction: ray.direction,
        entityTypes: source.entityTypes,
      });
      source.sent = key;
    }
  }

  results(frame: XRFrame, source: XRHitTestSource): XRHitTestResult[] {
    if (!(source instanceof XRHitTestSource)) throw new TypeError('Expected an XRHitTestSource');
    return this.resultsFor(frame, source.id);
  }

  transientResults(frame: XRFrame, source: XRTransientInputHitTestSource): XRTransientInputHitTestResult[] {
    if (!(source instanceof XRTransientInputHitTestSource)) throw new TypeError('Expected an XRTransientInputHitTestSource');
    const transient = this.transients.get(source.id);
    if (!transient) return [];
    return [...transient.perInput].map(([input, id]) => new XRTransientInputHitTestResult(input, this.resultsFor(frame, id)));
  }

  /** @internal */
  cancel(id: number): void {
    if (!this.sources.delete(id)) return;
    if (!this.session.ended) this.bridge?.post('cancelHitTestSource', { sourceId: id });
  }

  /** @internal */
  cancelTransient(id: number): void {
    const transient = this.transients.get(id);
    if (!transient) return;
    this.transients.delete(id);
    for (const nativeId of transient.perInput.values()) this.cancel(nativeId);
  }

  clear(): void {
    this.sources.clear();
    this.transients.clear();
  }

  private resultsFor(frame: XRFrame, id: number): XRHitTestResult[] {
    return (frame.state.hitTests.get(id) ?? []).map((m) => new XRHitTestResult(frame, m));
  }

  private addNativeSource(space: XRSpace, offsetRay: XRRay, entityTypes: HitTestEntityType[]): number {
    const id = this.nextId++;
    const viewerOffset = offsetFromViewer(space);
    const source: NativeSource = {
      id,
      entityTypes,
      viewerRay: viewerOffset ? XRRay.transformed(viewerOffset, offsetRay) : null,
      locate: viewerOffset ? null : (frame) => space.originInLocal(frame),
      offsetRay,
      sent: null,
    };
    this.sources.set(id, source);
    if (source.viewerRay) {
      this.bridge?.post('hitTestSource', { sourceId: id, space: 'viewer', ...source.viewerRay, entityTypes });
      source.sent = 'viewer';
    }
    return id;
  }

  private checkEnabled(): DOMException | null {
    if (this.session.ended) return new DOMException('The session has ended', 'InvalidStateError');
    if (!this.bridge || !this.session.enabledFeatures.includes('hit-test')) {
      return new DOMException('The hit-test feature is not enabled', 'NotSupportedError');
    }
    return null;
  }
}

/** For a `viewer` reference space (or one offset from it), its pose relative to the viewer; otherwise null. */
function offsetFromViewer(space: XRSpace): Mat4 | null {
  if (!(space instanceof XRReferenceSpace) || space.type !== 'viewer') return null;
  let m = identity();
  for (let s: XRReferenceSpace | null = space; s; s = s.parent) m = multiply(s.offset, m);
  return m;
}

function matchesProfile(input: XRInputSource, profile: string): boolean {
  return profile === '' || input.profiles.includes(profile);
}

function parseEntityTypes(types: unknown): HitTestEntityType[] | TypeError {
  const list = types === undefined ? ['plane'] : Array.isArray(types) ? types.map(String) : null;
  if (!list || !list.length || list.some((type) => !ENTITY_TYPES.includes(type))) {
    return new TypeError('entityTypes must be a non-empty list of "point", "plane" or "mesh"');
  }
  return list as HitTestEntityType[];
}
