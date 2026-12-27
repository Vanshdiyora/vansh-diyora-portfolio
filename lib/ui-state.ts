/**
 * Small client-side handoff store: the project card remembers its on-screen rect
 * right before navigating, so the case-study modal can expand from it (FLIP) and
 * collapse back into it.
 */
const cardRects = new Map<string, DOMRect>();

export function rememberCardRect(slug: string, rect: DOMRect): void {
  cardRects.set(slug, rect);
}

export function getCardRect(slug: string): DOMRect | undefined {
  return cardRects.get(slug);
}

/** Live lookup of a card currently in the DOM (for closing back into it). */
export function findCardElement(slug: string): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector<HTMLElement>(`[data-project-card][data-slug="${CSS.escape(slug)}"]`);
}
