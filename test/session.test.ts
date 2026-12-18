import { FakeNative, fakeContext, touch, translation } from './fakeNative';
import { ESTIMATED_FLOOR_DEPTH, type XRSession } from '../src/core/XRSession';
import type { XRFrame } from '../src/core/XRFrame';
import type { XRPose } from '../src/core/views';
import { XRRigidTransform } from '../src/core/XRRigidTransform';
import { transformPoint } from '../src/math/mat4';
import { XRWebGLLayer } from '../src/layers/XRWebGLLayer';
import { SESSION_CLASS, VISIBLE_CLASS } from '../src/layers/presentation';
import type { XRInputSourceEvent, XRReferenceSpaceEvent } from '../src/core/events';

let native: FakeNative;

beforeEach(() => {
  native = new FakeNative();
});

afterEach(() => FakeNative.reset());

async function startSession(init: Parameters<typeof native.system.requestSession>[1] = {}): Promise<XRSession> {
  return native.system.requestSession('immersive-ar', init);
}

/** Runs one native frame with a callback and returns what the callback saw. */
function nextFrame<T>(session: XRSession, read: (frame: XRFrame) => T, frameOptions: Parameters<FakeNative['frame']>[0] = {}): T {
  let result: T | undefined;
  session.requestAnimationFrame((_time, frame) => {
    result = read(frame);
  });
  native.frame(frameOptions);
  return result as T;
}

describe('XRSystem', () => {
  it('supports immersive-ar and inline, not immersive-vr', async () => {
    expect(await native.system.isSessionSupported('immersive-ar')).toBe(true);
    expect(await native.system.isSessionSupported('inline')).toBe(true);
    expect(await native.system.isSessionSupported('immersive-vr')).toBe(false);
  });

  it('asks native for the session with viewer and local always required', async () => {
    const session = await startSession({ requiredFeatures: ['local-floor'], optionalFeatures: ['hit-test'] });

    const request = native.messages('requestSession')[0]!;
    expect(request.requiredFeatures).toEqual(['viewer', 'local', 'local-floor']);
    expect(request.optionalFeatures).toEqual(['hit-test']);
    expect(session.enabledFeatures).toContain('local-floor');
    expect(session.environmentBlendMode).toBe('alpha-blend');
  });

  it('allows one immersive session at a time', async () => {
    const session = await startSession();
    await expect(startSession()).rejects.toMatchObject({ name: 'InvalidStateError' });

    await session.end();
    await expect(startSession()).resolves.toBeDefined();
  });

  it('passes on a refusal from native', async () => {
    native.denySession = { name: 'NotAllowedError', message: 'The user declined' };

    await expect(startSession()).rejects.toMatchObject({ name: 'NotAllowedError' });
  });

  it('drops dom-overlay without a root', async () => {
    await startSession({ optionalFeatures: ['dom-overlay'] });

    expect(native.messages('requestSession')[0]!.optionalFeatures).toEqual([]);
  });
});

describe('XRSession frames', () => {
  it('runs animation frame callbacks for each native frame and acknowledges it', async () => {
    const session = await startSession();
    const callback = vi.fn();
    session.requestAnimationFrame(callback);

    native.frame({ timestamp: 1234 });

    expect(callback).toHaveBeenCalledTimes(1);
    expect(native.messages('frameDone')).toEqual([{ v: 2, type: 'frameDone', timestamp: 1234 }]);
  });

  it('acknowledges frames even with no callbacks queued', async () => {
    await startSession();

    native.frame({ timestamp: 5 });

    expect(native.messages('frameDone')).toHaveLength(1);
  });

  it('does not run a cancelled callback', async () => {
    const session = await startSession();
    const callback = vi.fn();
    session.cancelAnimationFrame(session.requestAnimationFrame(callback));

    native.frame();

    expect(callback).not.toHaveBeenCalled();
  });

  it('gives the viewer pose and a projection with the page depth range', async () => {
    const session = await startSession();
    const local = await session.requestReferenceSpace('local');
    session.updateRenderState({ depthNear: 0.5, depthFar: 10 });

    const pose = nextFrame(session, (frame) => frame.getViewerPose(local), { viewer: translation(1, 2, 3) })!;

    expect([pose.transform.position.x, pose.transform.position.y, pose.transform.position.z]).toEqual([1, 2, 3]);
    expect(pose.views).toHaveLength(1);
    const projection = pose.views[0]!.projectionMatrix;
    // A point at the near plane maps to depth -1.
    expect((projection[10]! * -0.5 + projection[14]!) / 0.5).toBeCloseTo(-1);
  });

  it('places local-floor below the first viewer position until native finds the floor', async () => {
    const session = await startSession({ requiredFeatures: ['local-floor'] });
    const floor = await session.requestReferenceSpace('local-floor');

    const estimated = nextFrame(session, (frame) => frame.getViewerPose(floor), { viewer: translation(0, 1, 0) })!;
    expect(estimated.transform.position.y).toBeCloseTo(ESTIMATED_FLOOR_DEPTH);

    const reset = vi.fn();
    floor.addEventListener('reset', reset);
    const measured = nextFrame(session, (frame) => frame.getViewerPose(floor), { viewer: translation(0, 1, 0), floor: -0.8 })!;
    expect(measured.transform.position.y).toBeCloseTo(1.8);
    expect(reset).toHaveBeenCalledTimes(1);
    expect((reset.mock.calls[0]![0] as XRReferenceSpaceEvent).transform!.position.y).toBeCloseTo(0.3);
  });

  it('rejects reference spaces that were not enabled', async () => {
    const session = await startSession();

    await expect(session.requestReferenceSpace('local-floor')).rejects.toMatchObject({ name: 'NotSupportedError' });
    await expect(session.requestReferenceSpace('viewer')).resolves.toBeDefined();
  });

  it('locates offset reference spaces', async () => {
    const session = await startSession();
    const local = await session.requestReferenceSpace('local');
    const offset = local.getOffsetReferenceSpace(new XRRigidTransform({ x: 1 }));

    const pose = nextFrame(session, (frame) => frame.getPose(local, offset), { viewer: translation(0, 0, 0) })!;

    expect(pose.transform.position.x).toBeCloseTo(-1);
  });

  it('throws when a frame is used outside its callback', async () => {
    const session = await startSession();
    const local = await session.requestReferenceSpace('local');
    const frame = nextFrame(session, (f) => f);

    expect(() => frame.getViewerPose(local)).toThrow(/not active/);
  });
});

describe('XRWebGLLayer', () => {
  it('covers the screen with its canvas and hides the rest of the page', async () => {
    const session = await startSession();
    const canvas = document.createElement('canvas');
    canvas.setAttribute('style', 'width: 10px');
    document.body.append(canvas);
    const layer = new XRWebGLLayer(session, fakeContext(canvas));

    session.updateRenderState({ baseLayer: layer });
    native.frame({ width: 400, height: 800 });

    expect(session.renderState.baseLayer).toBe(layer);
    expect(document.documentElement.classList.contains(SESSION_CLASS)).toBe(true);
    expect(canvas.classList.contains(VISIBLE_CLASS)).toBe(true);
    expect(canvas.style.position).toBe('fixed');
    expect([layer.framebufferWidth, layer.framebufferHeight]).toEqual([1200, 2400]);

    await session.end();
    expect(canvas.getAttribute('style')).toBe('width: 10px');
    expect(document.documentElement.classList.contains(SESSION_CLASS)).toBe(false);
  });

  it('shows a canvas the page never added, and takes it away again', async () => {
    const session = await startSession();
    const canvas = document.createElement('canvas');
    session.updateRenderState({ baseLayer: new XRWebGLLayer(session, fakeContext(canvas)) });
    native.frame();

    expect(canvas.parentElement).toBe(document.body);
    expect(canvas.classList.contains(VISIBLE_CLASS)).toBe(true);

    await session.end();
    expect(canvas.isConnected).toBe(false);
  });

  it('blocks text selection and the long-press menu except in form fields', async () => {
    const session = await startSession();
    const text = document.createElement('p');
    const field = document.createElement('input');
    document.body.append(text, field);
    const select = (target: Element) => target.dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true }));

    expect(select(text)).toBe(false);
    expect(select(field)).toBe(true);
    expect(text.dispatchEvent(new Event('contextmenu', { bubbles: true, cancelable: true }))).toBe(false);

    await session.end();
    expect(select(text)).toBe(true);
  });

  it('gives a viewport covering the framebuffer', async () => {
    const session = await startSession();
    const local = await session.requestReferenceSpace('local');
    const layer = new XRWebGLLayer(session, fakeContext(), { framebufferScaleFactor: 0.5 });
    session.updateRenderState({ baseLayer: layer });

    const viewport = nextFrame(session, (frame) => layer.getViewport(frame.getViewerPose(local)!.views[0]!), { width: 400, height: 800 })!;

    expect([viewport.x, viewport.y, viewport.width, viewport.height]).toEqual([0, 0, 600, 1200]);
  });

  it('rejects a layer from another session', async () => {
    const first = await startSession();
    const layer = new XRWebGLLayer(first, fakeContext());
    const inline = await native.system.requestSession('inline');

    expect(() => inline.updateRenderState({ baseLayer: layer })).toThrow(/baseLayer/);
  });
});

describe('touch input', () => {
  async function sessionWithTouches(init = {}) {
    const session = await startSession(init);
    const events: string[] = [];
    for (const type of ['inputsourceschange', 'selectstart', 'select', 'selectend']) {
      session.addEventListener(type, () => events.push(type));
    }
    return { session, events };
  }

  it('turns a tap into a transient screen input source with select events', async () => {
    const { session, events } = await sessionWithTouches();
    touch('touchstart', document.body, 1, 200, 400);
    touch('touchend', document.body, 1, 200, 400);

    native.frame();

    expect(events).toEqual(['inputsourceschange', 'selectstart']);
    expect(session.inputSources).toHaveLength(1);

    native.frame();

    expect(events).toEqual(['inputsourceschange', 'selectstart', 'select', 'selectend', 'inputsourceschange']);
    expect(session.inputSources).toHaveLength(0);
  });

  it('keeps the input source while the finger is down, with a ray from the touch point', async () => {
    const { session } = await sessionWithTouches();
    const local = await session.requestReferenceSpace('local');
    let ray: XRPose | null = null;
    session.addEventListener('selectstart', (event) => {
      const { frame, inputSource } = event as XRInputSourceEvent;
      ray = frame.getPose(inputSource.targetRaySpace, local);
      expect(inputSource.targetRayMode).toBe('screen');
      expect(inputSource.profiles).toContain('generic-touchscreen');
    });
    touch('touchstart', document.body, 1, window.innerWidth / 2, window.innerHeight / 2);

    native.frame({ viewer: translation(0, 1, 0) });

    expect(session.inputSources).toHaveLength(1);
    const transform = ray!.transform;
    const ahead = transformPoint(transform.matrix, [0, 0, -1]);
    expect(ahead[0] - transform.position.x).toBeCloseTo(0);
    expect(ahead[1] - transform.position.y).toBeCloseTo(0);
    expect(ahead[2] - transform.position.z).toBeCloseTo(-1);
    expect(transform.position.y).toBeCloseTo(1, 2);
  });

  it('lets the DOM overlay keep a touch out of WebXR with beforexrselect', async () => {
    const root = document.createElement('div');
    const button = document.createElement('button');
    root.append(button);
    document.body.append(root);
    button.addEventListener('beforexrselect', (event) => event.preventDefault());
    const { session, events } = await sessionWithTouches({ optionalFeatures: ['dom-overlay'], domOverlay: { root } });

    touch('touchstart', button, 1, 10, 10);
    native.frame();

    expect(events).toEqual([]);
    expect(session.domOverlayState).toEqual({ type: 'screen' });
    expect(root.classList.contains(VISIBLE_CLASS)).toBe(true);
  });
});

describe('ending', () => {
  it('tells native and fires end when the page ends the session', async () => {
    const session = await startSession();
    const ended = vi.fn();
    session.onend = ended;

    await session.end();

    expect(native.messages('endSession')).toHaveLength(1);
    expect(ended).toHaveBeenCalledTimes(1);
    await expect(session.end()).rejects.toMatchObject({ name: 'InvalidStateError' });
  });

  it('ends without telling native when native ended it', async () => {
    const session = await startSession();
    const ended = vi.fn();
    session.addEventListener('end', ended);

    native.push({ type: 'sessionEnded', reason: 'user' });
    native.frame();

    expect(ended).toHaveBeenCalledTimes(1);
    expect(native.messages('endSession')).toHaveLength(0);
    expect(native.messages('frameDone')).toHaveLength(0);
  });

  it('reports visibility changes', async () => {
    const session = await startSession();
    const changed = vi.fn();
    session.addEventListener('visibilitychange', changed);

    native.push({ type: 'visibility', state: 'hidden' });

    expect(session.visibilityState).toBe('hidden');
    expect(changed).toHaveBeenCalledTimes(1);
  });
});

describe('inline sessions', () => {
  it('runs frames from the page animation loop with the viewer at the origin', async () => {
    const session = await native.system.requestSession('inline');
    const viewer = await session.requestReferenceSpace('viewer');

    const pose = await new Promise<{ x: number; views: number }>((resolve) => {
      session.requestAnimationFrame((_time, frame) => {
        const p = frame.getViewerPose(viewer)!;
        resolve({ x: p.transform.position.x, views: p.views.length });
      });
    });

    expect(pose).toEqual({ x: 0, views: 1 });
    expect(native.messages('frameDone')).toHaveLength(0);
  });

  it('pauses while an immersive session runs and resumes after it ends', async () => {
    const inline = await native.system.requestSession('inline');
    const immersive = await startSession();
    const callback = vi.fn();
    inline.requestAnimationFrame(callback);

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(callback).not.toHaveBeenCalled();

    await immersive.end();
    await vi.waitFor(() => expect(callback).toHaveBeenCalledTimes(1));
  });
});
