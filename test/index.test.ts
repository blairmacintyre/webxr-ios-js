import { FakeNative } from './fakeNative';
import { install } from '../src/index';

describe('install', () => {
  afterEach(() => FakeNative.reset());

  it('does nothing without the native bridge', () => {
    expect(install(window)).toBeNull();
    expect('xr' in navigator).toBe(false);
  });

  it('installs navigator.xr and the WebXR classes', () => {
    const native = new FakeNative();

    expect(navigator.xr).toBe(native.system);
    for (const name of ['XRSession', 'XRFrame', 'XRWebGLLayer', 'XRRigidTransform', 'XRInputSourceEvent']) {
      expect(typeof (window as unknown as Record<string, unknown>)[name]).toBe('function');
    }
  });
});
