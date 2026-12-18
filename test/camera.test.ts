import { FakeNative, fakeContext } from './fakeNative';
import type { XRSession } from '../src/core/XRSession';
import type { XRFrame } from '../src/core/XRFrame';
import { XRCamera, XRWebGLBinding } from '../src/modules/camera';
import { XRWebGLLayer } from '../src/layers/XRWebGLLayer';

let native: FakeNative;
let bitmaps: { closed: boolean; close(): void }[];
let decodes: ((value: unknown) => void)[];
let deferDecodes: boolean;

const image = { width: 400, height: 800, data: btoa('jpeg bytes') };

beforeEach(() => {
  native = new FakeNative();
  bitmaps = [];
  decodes = [];
  deferDecodes = false;
  (window as unknown as { createImageBitmap: unknown }).createImageBitmap = () => {
    const bitmap = { closed: false, close: () => (bitmap.closed = true) };
    bitmaps.push(bitmap);
    if (!deferDecodes) return Promise.resolve(bitmap);
    return new Promise((resolve) => decodes.push(() => resolve(bitmap)));
  };
});

afterEach(() => {
  delete (window as unknown as { createImageBitmap?: unknown }).createImageBitmap;
  FakeNative.reset();
});

/** A WebGL stand-in that records texture uploads and unpack settings. */
function recordingContext() {
  const parameters = new Map<number, unknown>([
    [0x8069, 'page texture'],
    [0x9240, true],
    [0x9241, false],
    [0x9243, 0x9244],
  ]);
  const uploads: unknown[] = [];
  const pixelStoreDuringUpload: unknown[] = [];
  const gl = Object.assign(fakeContext(), {
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 0x9243,
    BROWSER_DEFAULT_WEBGL: 0x9244,
    getParameter: (name: number) => parameters.get(name) ?? null,
    pixelStorei: (name: number, value: unknown) => parameters.set(name, value),
    createTexture: () => 'camera texture',
    bindTexture: (_target: number, texture: unknown) => parameters.set(0x8069, texture),
    texParameteri: () => {},
    texImage2D: (...args: unknown[]) => {
      uploads.push(args.at(-1));
      pixelStoreDuringUpload.push(parameters.get(0x9240));
    },
  });
  return { gl: gl as unknown as WebGLRenderingContext, parameters, uploads, pixelStoreDuringUpload };
}

async function start(features: string[]): Promise<XRSession> {
  const session = await native.system.requestSession('immersive-ar', { requiredFeatures: features });
  session.updateRenderState({ baseLayer: new XRWebGLLayer(session, fakeContext()) });
  return session;
}

async function nextFrame(session: XRSession, read: (frame: XRFrame) => void): Promise<void> {
  const ran = new Promise<void>((resolve) => {
    session.requestAnimationFrame((_time, frame) => {
      read(frame);
      resolve();
    });
  });
  native.frame({ camera: image });
  await ran;
}

describe('camera access', () => {
  it('gives views no camera without camera-access', async () => {
    const session = await start([]);
    const space = await session.requestReferenceSpace('local');
    let camera: unknown = 'unset';
    session.requestAnimationFrame((_time, frame) => (camera = frame.getViewerPose(space)!.views[0]!.camera));
    native.frame({ camera: image });
    expect(camera).toBeNull();
    expect(bitmaps).toHaveLength(0);
  });

  it('decodes the image before the frame, then uploads it once per frame and restores GL state', async () => {
    const session = await start(['camera-access']);
    const space = await session.requestReferenceSpace('local');
    const { gl, parameters, uploads, pixelStoreDuringUpload } = recordingContext();
    const binding = new XRWebGLBinding(session, gl);
    let textures: unknown[] = [];
    let camera: XRCamera | null = null;
    await nextFrame(session, (frame) => {
      camera = frame.getViewerPose(space)!.views[0]!.camera;
      expect(frame.getViewerPose(space)!.views[0]!.camera).toBe(camera);
      textures = [binding.getCameraImage(camera!), binding.getCameraImage(camera!)];
    });
    expect(camera).toBeInstanceOf(XRCamera);
    expect([camera!.width, camera!.height]).toEqual([400, 800]);
    expect(textures).toEqual(['camera texture', 'camera texture']);
    expect(uploads).toEqual([bitmaps[0]]);
    expect(pixelStoreDuringUpload).toEqual([false]);
    expect(parameters.get(0x8069)).toBe('page texture');
    expect(parameters.get(0x9240)).toBe(true);
    expect(bitmaps[0]!.closed).toBe(true);
    expect(native.messages('frameDone')).toHaveLength(1);
    expect(() => binding.getCameraImage(camera!)).toThrow(expect.objectContaining({ name: 'InvalidStateError' }));
  });

  it('drops a frame whose image finishes decoding after a newer frame arrived', async () => {
    const session = await start(['camera-access']);
    const times: number[] = [];
    session.requestAnimationFrame(function onFrame(time, frame) {
      times.push(frame.predictedDisplayTime);
      session.requestAnimationFrame(onFrame);
    });
    deferDecodes = true;
    native.frame({ camera: image, timestamp: 1 });
    native.frame({ camera: image, timestamp: 2 });
    decodes[1]!(undefined);
    decodes[0]!(undefined);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(times).toHaveLength(1);
    expect(native.messages('frameDone').map((message) => message.timestamp)).toEqual([2]);
    expect(bitmaps.every((bitmap) => bitmap.closed)).toBe(true);
  });

  it('rejects a binding for an ended session', async () => {
    const session = await start(['camera-access']);
    await session.end();
    expect(() => new XRWebGLBinding(session, fakeContext())).toThrow(expect.objectContaining({ name: 'InvalidStateError' }));
  });
});
