import { FakeNative, translation } from './fakeNative';
import type { XRSession } from '../src/core/XRSession';
import type { XRFrame } from '../src/core/XRFrame';
import { XRView } from '../src/core/views';
import type { DepthData } from '../src/bridge/protocol';
import { chooseDepthConfiguration } from '../src/modules/depth';
import { kelvinToRGB, XRLightProbe } from '../src/modules/lighting';

let native: FakeNative;

beforeEach(() => {
  native = new FakeNative();
});

afterEach(() => FakeNative.reset());

function start(init: Parameters<FakeNative['system']['requestSession']>[1]): Promise<XRSession> {
  return native.system.requestSession('immersive-ar', init);
}

function inFrame<T>(session: XRSession, read: (frame: XRFrame) => T, options: Parameters<FakeNative['frame']>[0] = {}): T {
  let result: T | undefined;
  session.requestAnimationFrame((_time, frame) => {
    result = read(frame);
  });
  native.frame(options);
  return result as T;
}

const floorPlane = {
  id: 'p1',
  transform: translation(0, -1, -2),
  polygon: [-1, -1, 1, -1, 1, 1, -1, 1],
  orientation: 'horizontal' as const,
  label: 'floor',
};

describe('plane detection', () => {
  it('reports planes with their outline, pose and label, keeping each plane object', async () => {
    const session = await start({ requiredFeatures: ['plane-detection'] });
    const local = await session.requestReferenceSpace('local');

    const first = inFrame(session, (frame) => {
      const [plane] = [...frame.detectedPlanes!];
      return { plane: plane!, pose: frame.getPose(plane!.planeSpace, local)!.transform.position };
    }, { planes: { updated: [floorPlane] } });

    expect(first.plane.orientation).toBe('horizontal');
    expect(first.plane.semanticLabel).toBe('floor');
    expect(first.plane.polygon.map((p) => [p.x, p.y, p.z])).toEqual([[-1, 0, -1], [1, 0, -1], [1, 0, 1], [-1, 0, 1]]);
    expect([first.pose.x, first.pose.y, first.pose.z]).toEqual([0, -1, -2]);
    const changed = first.plane.lastChangedTime;

    const second = inFrame(session, (frame) => [...frame.detectedPlanes!]);
    expect(second).toEqual([first.plane]);
    expect(first.plane.lastChangedTime).toBe(changed);

    const removed = inFrame(session, (frame) => frame.detectedPlanes!.size, { planes: { removed: ['p1'] } });
    expect(removed).toBe(0);
  });

  it('has no detectedPlanes when plane detection is off', async () => {
    const session = await start({});

    expect(inFrame(session, (frame) => frame.detectedPlanes, { planes: { updated: [floorPlane] } })).toBeUndefined();
  });
});

describe('light estimation', () => {
  it('gives estimates from the ambient light once the feature is enabled', async () => {
    const session = await start({ optionalFeatures: ['light-estimation'] });
    const probe = await session.requestLightProbe();

    expect(probe).toBeInstanceOf(XRLightProbe);
    expect(inFrame(session, (frame) => frame.getLightEstimate(probe))).toBeNull();
    const estimate = inFrame(session, (frame) => frame.getLightEstimate(probe), { light: { intensity: 2000, temperature: 6500 } })!;

    expect(estimate.sphericalHarmonicsCoefficients).toHaveLength(27);
    expect(estimate.sphericalHarmonicsCoefficients[0]).toBeGreaterThan(0);
    expect(estimate.sphericalHarmonicsCoefficients[3]).toBe(0);
    expect(estimate.primaryLightIntensity.x).toBeCloseTo(2);
    expect(estimate.primaryLightDirection.y).toBe(1);
  });

  it('refuses a light probe when the feature is off', async () => {
    const session = await start({});

    await expect(session.requestLightProbe()).rejects.toMatchObject({ name: 'NotSupportedError' });
  });

  it('makes low colour temperatures warm and high ones cool', () => {
    const [warmR, , warmB] = kelvinToRGB(2700);
    const [coolR, , coolB] = kelvinToRGB(10000);

    expect(warmR).toBeGreaterThan(warmB);
    expect(coolB).toBeGreaterThan(coolR);
    expect(kelvinToRGB(6500).map((c) => +c.toFixed(3))).toEqual([1, 1, 1]);
  });
});

describe('depth sensing', () => {
  /** A 2×2 depth map (1, 2, 3, 4 m) with view coordinates mapped straight onto it. */
  function depthMap(): DepthData {
    const bytes = new Uint8Array(new Uint16Array([1000, 2000, 3000, 4000]).buffer);
    return {
      width: 2,
      height: 2,
      data: btoa(String.fromCharCode(...bytes)),
      normDepthBufferFromNormView: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
    };
  }

  const cpuDepth = { usagePreference: ['cpu-optimized' as const], dataFormatPreference: ['luminance-alpha' as const] };

  it('chooses CPU depth and the first supported format', () => {
    expect(chooseDepthConfiguration({ usagePreference: ['gpu-optimized'] })).toBeNull();
    expect(chooseDepthConfiguration({ dataFormatPreference: ['float32', 'luminance-alpha'] })).toEqual({ usage: 'cpu-optimized', format: 'float32' });
    expect(chooseDepthConfiguration(undefined)).toEqual({ usage: 'cpu-optimized', format: 'luminance-alpha' });
  });

  it('refuses a required depth feature it cannot provide, and drops an optional one', async () => {
    await expect(start({ requiredFeatures: ['depth-sensing'], depthSensing: { usagePreference: ['gpu-optimized'] } })).rejects.toMatchObject({ name: 'NotSupportedError' });
    const session = await start({ optionalFeatures: ['depth-sensing'], depthSensing: { usagePreference: ['gpu-optimized'] } });

    expect(session.enabledFeatures).not.toContain('depth-sensing');
    expect(() => session.depthUsage).toThrow(/not enabled/);
  });

  it('asks native for depth while the page reads it, then gives depth in metres', async () => {
    const session = await start({ requiredFeatures: ['depth-sensing'], depthSensing: cpuDepth });
    const local = await session.requestReferenceSpace('local');
    const read = (frame: XRFrame) => frame.getDepthInformation(frame.getViewerPose(local)!.views[0]!);

    expect([session.depthUsage, session.depthDataFormat]).toEqual(['cpu-optimized', 'luminance-alpha']);
    expect(inFrame(session, read)).toBeNull();
    expect(native.messages('setFeatureOptions').at(-1)).toMatchObject({ depth: true });

    const info = inFrame(session, read, { depth: depthMap() })!;
    expect([info.width, info.height, info.rawValueToMeters]).toEqual([2, 2, 0.001]);
    expect(info.data.byteLength).toBe(8);
    expect(info.getDepthInMeters(0.25, 0.25)).toBe(1);
    expect(info.getDepthInMeters(0.75, 0.75)).toBe(4);
    expect(() => info.getDepthInMeters(1.5, 0)).toThrow(RangeError);

    for (let i = 0; i < 30; i++) native.frame();
    expect(native.messages('setFeatureOptions').at(-1)).toMatchObject({ depth: false });
  });

  it('converts to float32 metres when asked', async () => {
    const session = await start({ requiredFeatures: ['depth-sensing'], depthSensing: { dataFormatPreference: ['float32'] } });
    const local = await session.requestReferenceSpace('local');

    const info = inFrame(session, (frame) => frame.getDepthInformation(frame.getViewerPose(local)!.views[0]!), { depth: depthMap() })!;

    expect(info.rawValueToMeters).toBe(1);
    expect(Array.from(new Float32Array(info.data))).toEqual([1, 2, 3, 4]);
    expect(info.getDepthInMeters(0.75, 0.25)).toBe(2);
  });

  it('keeps a scaling depth mapping exact', async () => {
    const session = await start({ requiredFeatures: ['depth-sensing'], depthSensing: cpuDepth });
    const local = await session.requestReferenceSpace('local');
    const depth = { ...depthMap(), normDepthBufferFromNormView: [0.5, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 1, 0, 0.5, 0.5, 0, 1] };

    const info = inFrame(session, (frame) => frame.getDepthInformation(frame.getViewerPose(local)!.views[0]!), { depth })!;

    expect(info.normDepthBufferFromNormView.matrix[0]).toBe(0.5);
    expect(info.getDepthInMeters(0.9, 0.9)).toBe(4);
    expect(info.getDepthInMeters(0, 0)).toBe(4);
  });

  it('needs an animation frame', async () => {
    const session = await start({ requiredFeatures: ['depth-sensing'], depthSensing: cpuDepth });
    let saved: XRFrame | null = null;
    inFrame(session, (frame) => (saved = frame));

    expect(() => saved!.getDepthInformation({} as XRView)).toThrow(/active animation frame/);
  });
});
