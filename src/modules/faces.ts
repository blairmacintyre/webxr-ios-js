import type { FaceData } from '../bridge/protocol';
import { makePoint } from '../core/points';
import { XRDerivedSpace, type XRSpace } from '../core/spaces';
import type { FrameState } from '../core/XRFrame';
import type { XRSession } from '../core/XRSession';
import { fromArray, multiply, type Mat4 } from '../math/mat4';
import { base64ToBuffer } from './world-map';

/** The custom feature for tracking faces with the front (TrueDepth) camera. */
export const FACE_TRACKING_FEATURE = 'webxr-ios-face-tracking';

/** Where a face and its eyes are in a frame, in `local` coordinates. */
export interface FacePoses {
  face: Mat4;
  leftEye: Mat4;
  rightEye: Mat4;
}

/**
 * A face ARKit is tracking. `faceSpace` is centred behind the nose with +Y up and +Z out of the face. The mesh is in
 * face space, in metres: `vertices` as x, y, z triples, `indices` as triangles, `textureCoordinates` as u, v pairs.
 * `blendShapes` holds ARKit's expression coefficients (0 to 1) by name, such as `jawOpen` or `eyeBlinkLeft`.
 */
export class XRFace {
  readonly faceSpace: XRSpace;
  readonly leftEyeSpace: XRSpace;
  readonly rightEyeSpace: XRSpace;
  /** @internal */
  readonly id: string;
  private mesh = new Float32Array(0);
  private triangles = new Uint16Array(0);
  private uvs = new Float32Array(0);
  private shapes: ReadonlyMap<string, number> = new Map();
  private lookAt: DOMPointReadOnly = makePoint(0, 0, 0, 1);
  private changedTime = 0;

  /** @internal */
  constructor(session: XRSession, id: string) {
    this.id = id;
    this.faceSpace = new XRDerivedSpace(session, (frame) => frame.faces.get(id)?.face ?? null);
    this.leftEyeSpace = new XRDerivedSpace(session, (frame) => frame.faces.get(id)?.leftEye ?? null);
    this.rightEyeSpace = new XRDerivedSpace(session, (frame) => frame.faces.get(id)?.rightEye ?? null);
  }

  get vertices(): Float32Array {
    return this.mesh;
  }

  get indices(): Uint16Array {
    return this.triangles;
  }

  get textureCoordinates(): Float32Array {
    return this.uvs;
  }

  get blendShapes(): ReadonlyMap<string, number> {
    return this.shapes;
  }

  /** Where the eyes are looking, in face space. */
  get lookAtPoint(): DOMPointReadOnly {
    return this.lookAt;
  }

  get lastChangedTime(): number {
    return this.changedTime;
  }

  /** @internal */
  update(data: FaceData, time: number): void {
    this.mesh = new Float32Array(base64ToBuffer(data.vertices));
    if (data.indices) this.triangles = new Uint16Array(base64ToBuffer(data.indices));
    if (data.uvs) this.uvs = new Float32Array(base64ToBuffer(data.uvs));
    this.shapes = new Map(Object.entries(data.blendShapes));
    this.lookAt = makePoint(data.lookAt[0], data.lookAt[1], data.lookAt[2], 1);
    this.changedTime = time;
  }
}

/** The faces tracked in a frame. */
export class XRFaceSet extends Set<XRFace> {}

/** Keeps one `XRFace` per native face, so pages can follow faces across frames. */
export class FaceManager {
  private readonly faces = new Map<string, XRFace>();

  constructor(private readonly session: XRSession) {}

  /** Applies a frame's faces and returns where each tracked face and its eyes are. */
  apply(data: FaceData[] | undefined, time: number): Map<string, FacePoses> {
    const poses = new Map<string, FacePoses>();
    for (const faceData of data ?? []) {
      let face = this.faces.get(faceData.id);
      if (!face) {
        face = new XRFace(this.session, faceData.id);
        this.faces.set(faceData.id, face);
      }
      face.update(faceData, time);
      const transform = fromArray(faceData.transform);
      poses.set(faceData.id, {
        face: transform,
        leftEye: multiply(transform, fromArray(faceData.leftEye)),
        rightEye: multiply(transform, fromArray(faceData.rightEye)),
      });
    }
    return poses;
  }

  tracked(frame: FrameState): XRFaceSet {
    const set = new XRFaceSet();
    for (const id of frame.faces.keys()) {
      const face = this.faces.get(id);
      if (face) set.add(face);
    }
    return set;
  }

  clear(): void {
    this.faces.clear();
  }
}
