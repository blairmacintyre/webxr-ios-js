import { FakeNative, touch, translation } from './fakeNative';
import type { XRSession } from '../src/core/XRSession';
import type { XRFrame } from '../src/core/XRFrame';
import { XRRigidTransform } from '../src/core/XRRigidTransform';
import { XRRay } from '../src/modules/XRRay';
import type { XRHitTestSource, XRTransientInputHitTestSource } from '../src/modules/hit-test';
import type { XRAnchor } from '../src/modules/anchors';

let native: FakeNative;

beforeEach(() => {
  native = new FakeNative();
});

afterEach(() => FakeNative.reset());

function start(features: string[] = ['hit-test', 'anchors']): Promise<XRSession> {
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

describe('XRRay', () => {
  it('normalizes the direction and builds a matrix pointing -Z along it', () => {
    const ray = new XRRay({ x: 1 }, { y: -2 });

    expect([ray.direction.x, ray.direction.y, ray.direction.z]).toEqual([0, -1, 0]);
    expect(ray.matrix[12]).toBe(1);
    // -Z mapped onto the direction: column 2 of the matrix is -direction.
    expect(ray.matrix[9]).toBeCloseTo(1);
  });

  it('rejects a zero direction', () => {
    expect(() => new XRRay({}, { x: 0, y: 0, z: 0 })).toThrow(TypeError);
  });
});

describe('hit test sources', () => {
  it('needs the hit-test feature', async () => {
    const session = await start([]);
    const viewer = await session.requestReferenceSpace('viewer');

    await expect(session.requestHitTestSource({ space: viewer })).rejects.toMatchObject({ name: 'NotSupportedError' });
  });

  it('asks native to cast a viewer ray each frame and returns its results', async () => {
    const session = await start();
    const viewer = await session.requestReferenceSpace('viewer');
    const local = await session.requestReferenceSpace('local');
    const source = await session.requestHitTestSource({ space: viewer });

    const message = native.messages('hitTestSource')[0]!;
    expect(message).toMatchObject({ space: 'viewer', origin: [0, 0, 0], direction: [0, 0, -1], entityTypes: ['plane'] });

    const sourceId = String(message.sourceId);
    const poses = inFrame(session, (frame) => frame.getHitTestResults(source).map((hit) => hit.getPose(local)!.transform.position.y), {
      hitTests: { [sourceId]: [translation(0, 0.25, -1), translation(0, 0, -3)] },
    });

    expect(poses).toEqual([0.25, 0]);
  });

  it('sends rays from other spaces in local coordinates, only when they move', async () => {
    const session = await start(['hit-test', 'local-floor']);
    const floor = await session.requestReferenceSpace('local-floor');
    await session.requestHitTestSource({ space: floor, offsetRay: new XRRay({ y: 1 }, { y: -1 }) });

    native.frame({ viewer: translation(0, 1.5, 0), floor: -1 });
    native.frame({ viewer: translation(0, 1.6, 0), floor: -1 });

    const sent = [...native.messages('hitTestSource'), ...native.messages('updateHitTestSource')];
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ space: 'local', origin: [0, 0, 0], direction: [0, -1, 0] });
  });

  it('stops native casting when cancelled', async () => {
    const session = await start();
    const viewer = await session.requestReferenceSpace('viewer');
    const source: XRHitTestSource = await session.requestHitTestSource({ space: viewer });

    source.cancel();

    expect(native.messages('cancelHitTestSource')).toEqual([{ v: 2, type: 'cancelHitTestSource', sourceId: native.messages('hitTestSource')[0]!.sourceId }]);
  });

  it('rejects unknown entity types', async () => {
    const session = await start();
    const viewer = await session.requestReferenceSpace('viewer');

    await expect(session.requestHitTestSource({ space: viewer, entityTypes: ['wall' as 'plane'] })).rejects.toBeInstanceOf(TypeError);
  });
});

describe('transient input hit tests', () => {
  it('casts a ray for each touch and groups results by input source', async () => {
    const session = await start();
    const source: XRTransientInputHitTestSource = await session.requestHitTestSourceForTransientInput({ profile: 'generic-touchscreen' });

    touch('touchstart', document.body, 1, window.innerWidth / 2, window.innerHeight / 2);
    native.frame();
    const sent = native.messages('hitTestSource')[0]!;
    expect(sent.space).toBe('local');

    const results = inFrame(session, (frame) => frame.getHitTestResultsForTransientInput(source), {
      hitTests: { [String(sent.sourceId)]: [translation(0, 0, -2)] },
    });

    expect(results).toHaveLength(1);
    expect(results[0]!.inputSource).toBe(session.inputSources[0]);
    expect(results[0]!.results).toHaveLength(1);

    touch('touchend', document.body, 1, 0, 0);
    native.frame();
    expect(native.messages('cancelHitTestSource')).toHaveLength(1);
  });

  it('ignores input sources with another profile', async () => {
    const session = await start();
    await session.requestHitTestSourceForTransientInput({ profile: 'oculus-touch' });

    touch('touchstart', document.body, 1, 10, 10);
    native.frame();

    expect(native.messages('hitTestSource')).toHaveLength(0);
  });
});

describe('anchors', () => {
  it('creates an anchor from a pose in a space and tracks it', async () => {
    const session = await start();
    const local = await session.requestReferenceSpace('local');
    let created: Promise<XRAnchor> | undefined;
    inFrame(session, (frame) => {
      created = frame.createAnchor(new XRRigidTransform({ x: 1 }), local);
    });
    const anchor = await created!;

    expect(native.messages('createAnchor')[0]!.transform).toEqual(translation(1, 0, 0));
    const tracked = inFrame(session, (frame) => ({
      has: frame.trackedAnchors.has(anchor),
      x: frame.getPose(anchor.anchorSpace, local)!.transform.position.x,
    }), { anchors: [{ id: anchor.id, transform: translation(1.1, 0, 0) }] });
    expect(tracked.has).toBe(true);
    expect(tracked.x).toBeCloseTo(1.1);
  });

  it('creates an anchor at a hit test result', async () => {
    const session = await start();
    const viewer = await session.requestReferenceSpace('viewer');
    const source = await session.requestHitTestSource({ space: viewer });
    const sourceId = String(native.messages('hitTestSource')[0]!.sourceId);
    let created: Promise<XRAnchor> | undefined;

    inFrame(session, (frame) => {
      created = frame.getHitTestResults(source)[0]!.createAnchor();
    }, { hitTests: { [sourceId]: [translation(0, 0, -2)] } });
    await created;

    expect(native.messages('createAnchor')[0]!.transform).toEqual(translation(0, 0, -2));
  });

  it('is not tracked when native stops reporting it, and deleting tells native', async () => {
    const session = await start();
    const local = await session.requestReferenceSpace('local');
    let created: Promise<XRAnchor> | undefined;
    inFrame(session, (frame) => {
      created = frame.createAnchor(new XRRigidTransform(), local);
    });
    const anchor = await created!;

    const pose = inFrame(session, (frame) => ({ tracked: frame.trackedAnchors.size, pose: frame.getPose(anchor.anchorSpace, local) }));
    expect(pose).toEqual({ tracked: 0, pose: null });

    anchor.delete();
    expect(native.messages('deleteAnchor')).toEqual([{ v: 2, type: 'deleteAnchor', anchorId: anchor.id }]);
  });

  it('needs the anchors feature', async () => {
    const session = await start([]);
    const local = await session.requestReferenceSpace('local');
    let created: Promise<XRAnchor> | undefined;
    inFrame(session, (frame) => {
      created = frame.createAnchor(new XRRigidTransform(), local);
    });

    await expect(created).rejects.toMatchObject({ name: 'NotSupportedError' });
  });
});
