import { XRViewport } from '../core/views';
import type { XRView } from '../core/views';
import { XRSession } from '../core/XRSession';

type GLContext = WebGLRenderingContext | WebGL2RenderingContext;

/** A WebGL layer that draws into the context's default framebuffer: its canvas is the session's display. */
export class XRWebGLLayer extends EventTarget {
  readonly antialias: boolean;
  readonly ignoreDepthValues = true;
  readonly framebuffer: WebGLFramebuffer | null = null;
  /** @internal */
  readonly session: XRSession;
  /** @internal */
  readonly context: GLContext;
  /** @internal */
  readonly scaleFactor: number;

  constructor(session: XRSession, context: GLContext, init: XRWebGLLayerInit = {}) {
    super();
    if (!(session instanceof XRSession)) throw new TypeError('session must be an XRSession');
    if (session.ended) throw new DOMException('The session has ended', 'InvalidStateError');
    if (!context || typeof context.getContextAttributes !== 'function') throw new TypeError('Expected a WebGL context');
    if (context.isContextLost()) throw new DOMException('The WebGL context is lost', 'InvalidStateError');
    if (typeof HTMLCanvasElement !== 'undefined' && !(context.canvas instanceof HTMLCanvasElement)) {
      throw new DOMException('Only canvas-backed WebGL contexts are supported', 'NotSupportedError');
    }
    this.session = session;
    this.context = context;
    this.antialias = context.getContextAttributes()?.antialias ?? false;
    this.scaleFactor = Math.min(Math.max(init.framebufferScaleFactor ?? 1, 0.2), 1);
  }

  get framebufferWidth(): number {
    return this.context.drawingBufferWidth;
  }

  get framebufferHeight(): number {
    return this.context.drawingBufferHeight;
  }

  getViewport(view: XRView): XRViewport | null {
    if (view.session !== this.session) throw new DOMException('The view belongs to another session', 'InvalidStateError');
    return new XRViewport(0, 0, this.framebufferWidth, this.framebufferHeight);
  }

  static getNativeFramebufferScaleFactor(session: XRSession): number {
    if (!(session instanceof XRSession)) throw new TypeError('session must be an XRSession');
    return 1;
  }

  /** @internal The canvas element the layer draws into. */
  get canvas(): HTMLCanvasElement {
    return this.context.canvas as HTMLCanvasElement;
  }

  /** @internal Sizes the drawing buffer for a viewport given in device pixels. */
  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width * this.scaleFactor));
    const h = Math.max(1, Math.round(height * this.scaleFactor));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }
}
