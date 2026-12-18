import { vi } from 'vitest';
import { FakeNative, translation } from './fakeNative';
import type { XRSession } from '../src/core/XRSession';
import type { XRFrame } from '../src/core/XRFrame';
import { IMAGE_TRACKING_FEATURE, MAX_TRACKED_IMAGE_SIZE } from '../src/modules/image-tracking';

let native: FakeNative;
let drawn: { width: number; height: number }[];

beforeEach(() => {
  native = new FakeNative();
  drawn = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    const canvas = this;
    return {
      drawImage: () => drawn.push({ width: canvas.width, height: canvas.height }),
      putImageData: () => drawn.push({ width: canvas.width, height: canvas.height }),
    } as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,UE5H');
});

afterEach(() => {
  vi.restoreAllMocks();
  FakeNative.reset();
});

function image(width = 400, height = 300): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function start(init: Record<string, unknown> = {}): Promise<XRSession> {
  return native.system.requestSession('immersive-ar', {
    requiredFeatures: [IMAGE_TRACKING_FEATURE],
    trackedImages: [{ image: image(), widthInMeters: 0.2 }],
    ...init,
  } as Parameters<typeof native.system.requestSession>[1]);
}

function inFrame<T>(session: XRSession, read: (frame: XRFrame) => T, options: Parameters<FakeNative['frame']>[0] = {}): T {
  let result: T | undefined;
  session.requestAnimationFrame((_time, frame) => {
    result = read(frame);
  });
  native.frame(options);
  return result as T;
}

describe('image tracking', () => {
  it('sends each image as PNG with its width', async () => {
    await start({
      trackedImages: [
        { image: image(), widthInMeters: 0.2 },
        { image: image(100, 100), widthInMeters: 0.05 },
      ],
    });

    const request = native.messages('requestSession')[0]!;
    expect(request.trackedImages).toEqual([
      { image: 'UE5H', widthInMeters: 0.2 },
      { image: 'UE5H', widthInMeters: 0.05 },
    ]);
  });

  it('scales large images down before sending them', async () => {
    await start({ trackedImages: [{ image: image(4000, 2000), widthInMeters: 1 }] });

    expect(drawn[0]).toEqual({ width: MAX_TRACKED_IMAGE_SIZE, height: MAX_TRACKED_IMAGE_SIZE / 2 });
  });

  it('rejects a missing or bad width', async () => {
    await expect(start({ trackedImages: [{ image: image(), widthInMeters: 0 }] })).rejects.toThrow(TypeError);
    await expect(start({ trackedImages: [{ widthInMeters: 1 }] })).rejects.toThrow(TypeError);
  });

  it('needs trackedImages when required, and drops the feature when optional', async () => {
    await expect(start({ trackedImages: [] })).rejects.toMatchObject({ name: 'NotSupportedError' });

    const session = await native.system.requestSession('immersive-ar', { optionalFeatures: [IMAGE_TRACKING_FEATURE] });
    expect(session.enabledFeatures).not.toContain(IMAGE_TRACKING_FEATURE);
    expect(native.messages('requestSession').at(-1)!.trackedImages).toBeUndefined();
  });

  it('reports scores from native', async () => {
    native.trackedImageScores = ['trackable'];
    const session = await start();

    await expect(session.getTrackedImageScores()).resolves.toEqual(['trackable']);
  });

  it('gives results with an image space, state and measured width', async () => {
    const session = await start();
    const space = await session.requestReferenceSpace('local');

    const [results, pose] = inFrame(
      session,
      (frame) => {
        const found = frame.getImageTrackingResults();
        return [found, frame.getPose(found[0]!.imageSpace, space)] as const;
      },
      {
        images: [
          { index: 1, transform: translation(0, 0, -1), tracked: false, measuredWidth: 0.05 },
          { index: 0, transform: translation(0.5, 0, -1), tracked: true, measuredWidth: 0.21 },
        ],
      },
    );

    expect(results.map((result) => [result.index, result.trackingState, result.measuredWidthInMeters])).toEqual([
      [0, 'tracked', 0.21],
      [1, 'emulated', 0.05],
    ]);
    expect(pose!.transform.position.x).toBeCloseTo(0.5);
    expect(pose!.transform.position.z).toBeCloseTo(-1);
  });

  it('keeps the same image space across frames', async () => {
    const session = await start();
    const images = [{ index: 0, transform: translation(0, 0, -1), tracked: true, measuredWidth: 0.2 }];

    const first = inFrame(session, (frame) => frame.getImageTrackingResults()[0]!.imageSpace, { images });
    const second = inFrame(session, (frame) => frame.getImageTrackingResults()[0]!.imageSpace, { images });

    expect(second).toBe(first);
  });

  it('is unavailable without the feature', async () => {
    const session = await native.system.requestSession('immersive-ar');

    await expect(session.getTrackedImageScores()).rejects.toMatchObject({ name: 'NotSupportedError' });
    const error = inFrame(session, (frame) => {
      try {
        frame.getImageTrackingResults();
        return null;
      } catch (thrown) {
        return thrown as DOMException;
      }
    });
    expect(error?.name).toBe('NotSupportedError');
  });
});
