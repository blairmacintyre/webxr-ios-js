import { FakeNative, translation } from './fakeNative';
import type { XRSession } from '../src/core/XRSession';
import type { XRFrame } from '../src/core/XRFrame';
import { XRRigidTransform } from '../src/core/XRRigidTransform';
import { XRWorldMap, WORLD_MAP_FEATURE, base64ToBuffer, bufferToBase64 } from '../src/modules/world-map';
import type { XRAnchor } from '../src/modules/anchors';

let native: FakeNative;

beforeEach(() => {
  native = new FakeNative();
});

afterEach(() => FakeNative.reset());

function start(features: string[] = ['anchors', WORLD_MAP_FEATURE]): Promise<XRSession> {
  return native.system.requestSession('immersive-ar', { requiredFeatures: features });
}

async function anchorIn(session: XRSession): Promise<XRAnchor> {
  const space = await session.requestReferenceSpace('local');
  let pending: Promise<XRAnchor> | undefined;
  session.requestAnimationFrame((_time, frame: XRFrame) => {
    pending = frame.createAnchor!(new XRRigidTransform({ x: 1 }), space);
  });
  native.frame();
  return pending!;
}

describe('world maps', () => {
  it('reports the mapping status from frames', async () => {
    const session = await start();
    expect(session.worldMappingStatus).toBe('not-available');

    native.frame({ worldMapping: 'extending' });

    expect(session.worldMappingStatus).toBe('extending');
  });

  it('saves the map as an ArrayBuffer with its persistent anchors', async () => {
    const session = await start();
    native.persistentHandles = ['h1'];

    const map = await session.getWorldMap();

    expect(map).toBeInstanceOf(XRWorldMap);
    expect([...new Uint8Array(map.data)]).toEqual([0, 1, 2]);
    expect(map.anchors).toEqual(['h1']);
  });

  it('loads a map: old anchors are deleted, its handles listed, and spaces reset', async () => {
    const session = await start();
    const anchor = await anchorIn(session);
    const space = await session.requestReferenceSpace('local');
    const resets: unknown[] = [];
    space.addEventListener('reset', (event) => resets.push(event));
    native.persistentHandles = ['h1', 'h2'];

    await session.loadWorldMap(new XRWorldMap(new Uint8Array([7, 8]).buffer));

    expect(native.messages('loadWorldMap')[0]!.data).toBe(bufferToBase64(new Uint8Array([7, 8])));
    expect(anchor.deleted).toBe(true);
    expect(session.persistentAnchors).toEqual(['h1', 'h2']);
    expect(resets).toHaveLength(1);
  });

  it('accepts raw buffers and typed arrays', async () => {
    const session = await start();

    await session.loadWorldMap(new Uint8Array([1, 2, 3]).subarray(1));

    expect(native.messages('loadWorldMap')[0]!.data).toBe(bufferToBase64(new Uint8Array([2, 3])));
  });

  it('rejects world map calls without the feature', async () => {
    const session = await start(['anchors']);

    await expect(session.getWorldMap()).rejects.toMatchObject({ name: 'NotSupportedError' });
    await expect(session.restorePersistentAnchor('h1')).rejects.toMatchObject({ name: 'NotSupportedError' });
  });
});

describe('persistent anchors', () => {
  it('returns a handle and lists it', async () => {
    const session = await start();
    const anchor = await anchorIn(session);

    const handle = await anchor.requestPersistentHandle();

    expect(handle).toBe('handle-for-anchor-1');
    expect(native.messages('persistAnchor')[0]!.anchorId).toBe('anchor-1');
    expect(session.persistentAnchors).toEqual([handle]);
  });

  it('restores an anchor that is tracked in later frames', async () => {
    const session = await start();
    native.persistentHandles = ['h1'];
    await session.loadWorldMap(new ArrayBuffer(1));

    const anchor = await session.restorePersistentAnchor('h1');

    let tracked = false;
    session.requestAnimationFrame((_time, frame) => {
      tracked = frame.trackedAnchors!.has(anchor);
    });
    native.frame({ anchors: [{ id: 'anchor-1', transform: translation(0, 0, -1) }] });
    expect(tracked).toBe(true);
  });

  it('deletes a persistent anchor', async () => {
    const session = await start();
    native.persistentHandles = ['h1'];
    await session.loadWorldMap(new ArrayBuffer(1));

    await session.deletePersistentAnchor('h1');

    expect(native.messages('deletePersistentAnchor')[0]!.handle).toBe('h1');
    expect(session.persistentAnchors).toEqual([]);
  });
});

describe('base64 helpers', () => {
  it('round-trips bytes', () => {
    const bytes = new Uint8Array(70000).map((_v, i) => i % 256);
    expect(new Uint8Array(base64ToBuffer(bufferToBase64(bytes)))).toEqual(bytes);
  });
});
