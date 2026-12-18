/**
 * Shows an immersive session's canvas, and its DOM overlay if any, full screen over the camera view: the rest of the
 * page is hidden, its background made transparent and its browser gestures turned off while the session runs.
 */
export const SESSION_CLASS = 'webxr-ios-session';
export const VISIBLE_CLASS = 'webxr-ios-visible';
const LAYER_Z = '2147483646';
const EDITABLE = 'input, textarea, [contenteditable], [contenteditable] *';
const OVERLAY_Z = '2147483647';

// Pinch and double-tap zoom, text selection and long-press callouts are off for the session; the overlay can
// still pan its own scrolling content.
const STYLE = `
html.${SESSION_CLASS}, html.${SESSION_CLASS} body {
  background: transparent !important;
  touch-action: pan-x pan-y !important;
  overscroll-behavior: none !important;
}
html.${SESSION_CLASS} body, html.${SESSION_CLASS} body *:not(${EDITABLE}) {
  -webkit-user-select: none !important;
  user-select: none !important;
  -webkit-touch-callout: none !important;
}
html.${SESSION_CLASS} body *:not(.${VISIBLE_CLASS}, .${VISIBLE_CLASS} *) { visibility: hidden !important; }
html.${SESSION_CLASS} .${VISIBLE_CLASS} { visibility: visible !important; }
`;

/** Text selection and the long-press menu would cover the AR view; form fields in the overlay keep them. */
function blockUnlessEditable(event: Event): void {
  const target = event.target;
  if (target instanceof Element && target.closest(EDITABLE)) return;
  event.preventDefault();
}

interface SavedElement {
  element: HTMLElement;
  style: string | null;
  /** Added to the page for the session because the page never put it there. */
  attached: boolean;
}

export class Presentation {
  private styleElement: HTMLStyleElement | null = null;
  private canvas: SavedElement | null = null;
  private overlay: SavedElement | null = null;

  constructor(private readonly doc: Document = document) {}

  begin(): void {
    if (this.styleElement) return;
    this.styleElement = this.doc.createElement('style');
    this.styleElement.textContent = STYLE;
    (this.doc.head ?? this.doc.documentElement).appendChild(this.styleElement);
    this.doc.documentElement.classList.add(SESSION_CLASS);
    this.doc.addEventListener('selectstart', blockUnlessEditable, true);
    this.doc.addEventListener('contextmenu', blockUnlessEditable, true);
    this.doc.getSelection()?.removeAllRanges();
  }

  /** Makes `canvas` cover the viewport; null restores the previous one. */
  showCanvas(canvas: HTMLCanvasElement | null): void {
    if (this.canvas?.element === canvas) return;
    this.restore(this.canvas);
    this.canvas = canvas ? this.cover(canvas, LAYER_Z) : null;
  }

  showOverlay(root: HTMLElement | null): void {
    if (this.overlay?.element === root) return;
    this.restore(this.overlay);
    this.overlay = root ? this.cover(root, OVERLAY_Z) : null;
  }

  end(): void {
    this.showCanvas(null);
    this.showOverlay(null);
    this.doc.documentElement.classList.remove(SESSION_CLASS);
    this.doc.removeEventListener('selectstart', blockUnlessEditable, true);
    this.doc.removeEventListener('contextmenu', blockUnlessEditable, true);
    this.styleElement?.remove();
    this.styleElement = null;
  }

  private cover(element: HTMLElement, zIndex: string): SavedElement {
    const saved = { element, style: element.getAttribute('style'), attached: !element.isConnected };
    if (saved.attached) (this.doc.body ?? this.doc.documentElement).appendChild(element);
    const style = element.style;
    style.setProperty('position', 'fixed', 'important');
    style.setProperty('inset', '0', 'important');
    style.setProperty('width', '100%', 'important');
    style.setProperty('height', '100%', 'important');
    style.setProperty('margin', '0', 'important');
    style.setProperty('z-index', zIndex, 'important');
    element.classList.add(VISIBLE_CLASS);
    return saved;
  }

  private restore(saved: SavedElement | null): void {
    if (!saved) return;
    saved.element.classList.remove(VISIBLE_CLASS);
    if (saved.attached) saved.element.remove();
    if (saved.style === null) {
      saved.element.removeAttribute('style');
    } else {
      saved.element.setAttribute('style', saved.style);
    }
  }
}
