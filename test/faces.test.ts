import { FakeNative, translation } from './fakeNative';
import type { XRSession } from '../src/core/XRSession';
import type { XRFrame } from '../src/core/XRFrame';
import type { FaceData } from '../src/bridge/protocol';
import { FACE_TRACKING_FEATURE, type XRFace } from '../src/modules/faces';
import { bufferToBase64 } from '../src/modules/world-map';

let native: FakeNative;

beforeEach(() => {
  native = new FakeNative();
});

afterEach(() => FakeNative.reset());

function start(features: string[] = [FACE_TRACKING_FEATURE]): Promise<XRSession> {
  return native.system.requestSession('immersive-ar', { requiredFeatures: features });
}

function inFrame<T>(session: XRSession, read: (frame: XRFrame) => T, options: Parameters<FakeNative['frame']>[0] = {}): T {
  let result: T | undefined;
  session.requestAnimationFrame((_time, frame) => {
    result = read(frame);
  });
  native.frame(options);
  return result as T;
}

const base64 = (array: Float32Array | Uint16Array) => bufferToBase64(new Uint8Array(array.buffer));

function face(overrides: Partial<FaceData> = {}): FaceData {
  return {
    id: 'face-1',
    transform: translation(0, 0, -0.4),
    vertices: base64(new Float32Array([0, 0, 0, 0.1, 0, 0, 0, 0.1, 0])),
    indices: base64(new Uint16Array([0, 1, 2])),
    uvs: base64(new Float32Array([0, 0, 1, 0, 0, 1])),
    blendShapes: { jawOpen: 0.5, eyeBlinkLeft: 0.25 },
    leftEye: translation(0.03, 0.03, 0),
    rightEye: translation(-0.03, 0.03, 0),
    lookAt: [0, 0, 1],
    ...overrides,
  };
}

describe('face tracking', () => {
  it('lists tracked faces with mesh, blend shapes and look-at point', async () => {
    const session = await start();

    const faces = inFrame(session, (frame) => [...frame.trackedFaces!], { faces: [face()] });

    expect(faces).toHaveLength(1);
    const tracked = faces[0]!;
    expect([...tracked.vertices]).toEqual([0, 0, 0, expect.closeTo(0.1), 0, 0, 0, expect.closeTo(0.1), 0]);
    expect([...tracked.indices]).toEqual([0, 1, 2]);
    expect(tracked.textureCoordinates).toHaveLength(6);
    expect(tracked.blendShapes.get('jawOpen')).toBe(0.5);
    expect(tracked.lookAtPoint.z).toBe(1);
  });

  it('keeps the same XRFace and its triangles across frames', async () => {
    const session = await start();
    const first = inFrame(session, (frame) => [...frame.trackedFaces!][0], { faces: [face()] });

    const second = inFrame(session, (frame) => [...frame.trackedFaces!][0], {
      faces: [face({ indices: undefined, uvs: undefined, blendShapes: { jawOpen: 0.9 } })],
    });

    expect(second).toBe(first);
    expect([...second!.indices]).toEqual([0, 1, 2]);
    expect(second!.blendShapes.get('jawOpen')).toBe(0.9);
  });

  it('locates the face and eye spaces', async () => {
    const session = await start();
    const space = await session.requestReferenceSpace('local');

    const [facePose, eyePose] = inFrame(
      session,
      (frame) => {
        const tracked = [...frame.trackedFaces!][0] as XRFace;
        return [frame.getPose(tracked.faceSpace, space), frame.getPose(tracked.leftEyeSpace, space)];
      },
      { faces: [face()] },
    );

    expect(facePose!.transform.position.z).toBeCloseTo(-0.4);
    expect(eyePose!.transform.position.x).toBeCloseTo(0.03);
    expect(eyePose!.transform.position.z).toBeCloseTo(-0.4);
  });

  it('drops faces that are no longer tracked', async () => {
    const session = await start();
    inFrame(session, () => null, { faces: [face()] });

    const count = inFrame(session, (frame) => frame.trackedFaces!.size, { faces: [] });

    expect(count).toBe(0);
  });

  it('is undefined without the feature', async () => {
    const session = await start(['local']);

    expect(inFrame(session, (frame) => frame.trackedFaces, { faces: [face()] })).toBeUndefined();
  });
});
