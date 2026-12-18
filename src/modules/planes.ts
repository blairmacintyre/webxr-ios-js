import type { PlaneChanges, PlaneOrientation } from '../bridge/protocol';
import { makePoint } from '../core/points';
import { XRDerivedSpace, type XRSpace } from '../core/spaces';
import type { FrameState } from '../core/XRFrame';
import type { XRSession } from '../core/XRSession';
import { fromArray, type Mat4 } from '../math/mat4';

/** A flat surface ARKit has found. Its `planeSpace` has the plane's normal along +Y. */
export class XRPlane {
  readonly planeSpace: XRSpace;
  /** @internal */
  readonly id: string;
  private outline: readonly DOMPointReadOnly[] = Object.freeze([]);
  private planeOrientation: PlaneOrientation = 'horizontal';
  private changedTime = 0;
  private label: string | undefined;

  /** @internal */
  constructor(session: XRSession, id: string) {
    this.id = id;
    this.planeSpace = new XRDerivedSpace(session, (frame) => frame.planes.get(id) ?? null);
  }

  get polygon(): readonly DOMPointReadOnly[] {
    return this.outline;
  }

  get orientation(): PlaneOrientation {
    return this.planeOrientation;
  }

  get lastChangedTime(): number {
    return this.changedTime;
  }

  get semanticLabel(): string | undefined {
    return this.label;
  }

  /** @internal */
  update(polygon: number[], orientation: PlaneOrientation, label: string | undefined, time: number): void {
    const points: DOMPointReadOnly[] = [];
    for (let i = 0; i + 1 < polygon.length; i += 2) points.push(makePoint(polygon[i]!, 0, polygon[i + 1]!, 1));
    this.outline = Object.freeze(points);
    this.planeOrientation = orientation;
    this.label = label;
    this.changedTime = time;
  }
}

/** The planes detected in a frame. */
export class XRPlaneSet extends Set<XRPlane> {}

/** Keeps one `XRPlane` per native plane, so pages can track them across frames. */
export class PlaneManager {
  private readonly planes = new Map<string, XRPlane>();
  private readonly transforms = new Map<string, Mat4>();

  constructor(private readonly session: XRSession) {}

  /** Applies a frame's changes and returns every current plane's transform. */
  apply(changes: PlaneChanges | undefined, time: number): Map<string, Mat4> {
    for (const id of changes?.removed ?? []) {
      this.planes.delete(id);
      this.transforms.delete(id);
    }
    for (const data of changes?.updated ?? []) {
      let plane = this.planes.get(data.id);
      if (!plane) {
        plane = new XRPlane(this.session, data.id);
        this.planes.set(data.id, plane);
      }
      plane.update(data.polygon, data.orientation, data.label, time);
      this.transforms.set(data.id, fromArray(data.transform));
    }
    return new Map(this.transforms);
  }

  detected(frame: FrameState): XRPlaneSet {
    const set = new XRPlaneSet();
    for (const id of frame.planes.keys()) {
      const plane = this.planes.get(id);
      if (plane) set.add(plane);
    }
    return set;
  }

  clear(): void {
    this.planes.clear();
    this.transforms.clear();
  }
}
