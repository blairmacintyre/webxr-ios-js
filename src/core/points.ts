/** A DOMPointReadOnly, or a frozen stand-in where the DOM has none (tests). */
export function makePoint(x: number, y: number, z: number, w: number): DOMPointReadOnly {
  if (typeof DOMPointReadOnly === 'function') return new DOMPointReadOnly(x, y, z, w);
  return Object.freeze({ x, y, z, w, toJSON: () => ({ x, y, z, w }) }) as unknown as DOMPointReadOnly;
}
