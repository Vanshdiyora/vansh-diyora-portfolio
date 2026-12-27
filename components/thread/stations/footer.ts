import { rectOf } from '@/lib/thread/geometry';
import type { Path, StationFactory } from '@/lib/thread/types';
import {
  SIGNATURE_SELECTOR,
  buildSignatureInto,
  buildSlackLineInto,
  copyPath,
  pointBuffer,
} from './signature-common';

/**
 * FOOTER — the thread signs off: a small hand-signature flourish inside
 * `[data-thread="signature"]`. Static geometry; shape() is a plain copy.
 *
 * The contact station ends on exactly this shape after a message is sent, so the
 * contact → footer blend is then lerp(signature, signature) — seamless.
 */
export const footerStation: StationFactory = (el) => {
  let buf: Path | null = null;

  return {
    id: 'footer',

    build(n) {
      const next = pointBuffer(buf, n);
      const anchor = el.querySelector(SIGNATURE_SELECTOR);
      if (!buildSignatureInto(anchor, n, next)) {
        // No signature slot: a calm line along the top of the footer.
        const r = rectOf(el);
        buildSlackLineInto(r, r.y + Math.min(48, r.h * 0.25), n, next);
      }
      buf = next;
    },

    shape(_ctx, out) {
      if (buf) copyPath(buf, out);
    },
  };
};
