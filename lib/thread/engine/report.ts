/**
 * Surface an error from user-supplied code (a ShapeFn, an event listener) without
 * breaking the animation loop — and only once per offending function, so a shape that
 * throws every frame does not flood the console.
 */
const reported = new WeakSet<object>();

export function reportOnce(source: object, error: unknown): void {
  if (reported.has(source)) return;
  reported.add(source);
  if (typeof reportError === 'function') {
    reportError(error);
  } else {
    setTimeout(() => {
      throw error;
    }, 0);
  }
}
