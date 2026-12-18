import type { CameraImageData } from '../bridge/protocol';
import type { XRFrame } from '../core/XRFrame';
import { XRSession } from '../core/XRSession';

type GLContext = WebGLRenderingContext | WebGL2RenderingContext;

/** A decoded camera image, ready to upload. */
export interface CameraImage {
  width: number;
  height: number;
  bitmap: ImageBitmap;
}

/** Decodes the JPEG native sends with a frame. Null when the browser cannot decode it. */
export async function decodeCameraImage(win: Window, image: CameraImageData): Promise<CameraImage | null> {
  if (typeof win.createImageBitmap !== 'function') return null;
  const binary = win.atob(image.data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const bitmap = await win.createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  return { width: image.width, height: image.height, bitmap };
}

/** The camera behind a view, present when the session enabled `camera-access`. */
export class XRCamera {
  readonly width: number;
  readonly height: number;
  /** @internal */
  readonly frame: XRFrame;
  /** @internal */
  readonly image: CameraImage;

  /** @internal */
  constructor(frame: XRFrame, image: CameraImage) {
    this.frame = frame;
    this.image = image;
    this.width = image.width;
    this.height = image.height;
  }
}

/**
 * Gives WebGL access to the camera image. The texture lines up with the view: sampling it at
 * `gl_FragCoord.xy / viewportSize` gives the camera pixel behind each fragment.
 */
export class XRWebGLBinding {
  /** @internal */
  readonly session: XRSession;
  private readonly context: GLContext;
  private texture: WebGLTexture | null = null;
  private uploaded: CameraImage | null = null;

  constructor(session: XRSession, context: GLContext) {
    if (!(session instanceof XRSession)) throw new TypeError('session must be an XRSession');
    if (session.ended) throw new DOMException('The session has ended', 'InvalidStateError');
    if (!context || typeof context.getContextAttributes !== 'function') throw new TypeError('Expected a WebGL context');
    if (context.isContextLost()) throw new DOMException('The WebGL context is lost', 'InvalidStateError');
    this.session = session;
    this.context = context;
  }

  getCameraImage(camera: XRCamera): WebGLTexture | null {
    if (!(camera instanceof XRCamera)) throw new TypeError('Expected an XRCamera');
    if (!camera.frame.active || !camera.frame.animationFrame) {
      throw new DOMException("The camera's frame is not an active animation frame", 'InvalidStateError');
    }
    if (camera.frame.session !== this.session) throw new DOMException('The camera belongs to another session', 'InvalidStateError');
    if (this.uploaded !== camera.image) this.upload(camera.image);
    return this.texture;
  }

  private upload(image: CameraImage): void {
    const gl = this.context;
    const isWebGL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const previousTexture = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    const restore = this.resetUnpackState(gl, isWebGL2);
    const isNew = !this.texture;
    this.texture ??= gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    if (isNew) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image.bitmap);
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    restore();
    this.uploaded = image;
  }

  /** Puts pixel-unpack settings that would alter an image upload back to their defaults; returns a function that restores them. */
  private resetUnpackState(gl: GLContext, isWebGL2: boolean): () => void {
    const settings: [number, number | boolean][] = [
      [gl.UNPACK_FLIP_Y_WEBGL, false],
      [gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false],
      [gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.BROWSER_DEFAULT_WEBGL],
    ];
    const gl2 = gl as WebGL2RenderingContext;
    if (isWebGL2) {
      settings.push([gl2.UNPACK_ROW_LENGTH, 0], [gl2.UNPACK_SKIP_ROWS, 0], [gl2.UNPACK_SKIP_PIXELS, 0]);
    }
    const saved = settings.map(([name]) => [name, gl.getParameter(name)] as [number, number | boolean]);
    for (const [name, value] of settings) gl.pixelStorei(name, value as number);
    const unpackBuffer = isWebGL2 ? (gl2.getParameter(gl2.PIXEL_UNPACK_BUFFER_BINDING) as WebGLBuffer | null) : null;
    if (unpackBuffer) gl2.bindBuffer(gl2.PIXEL_UNPACK_BUFFER, null);
    return () => {
      for (const [name, value] of saved) gl.pixelStorei(name, value as number);
      if (unpackBuffer) gl2.bindBuffer(gl2.PIXEL_UNPACK_BUFFER, unpackBuffer);
    };
  }
}
