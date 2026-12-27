import { on } from '@/lib/events';
import type { ThreadColors } from '@/lib/thread/types';

/**
 * Thread colours come from CSS custom properties on <html> (globals.css switches them
 * per theme). These are only fallbacks for a stylesheet that has not defined them; they
 * mirror the design tokens.
 */
const DARK_FALLBACK: Readonly<ThreadColors> = Object.freeze({
  core: '#FF6B3D',
  glow: '#FF5A1F',
  glowStrength: 1,
  additive: true,
});

const LIGHT_FALLBACK: Readonly<ThreadColors> = Object.freeze({
  core: '#E04812',
  glow: '#FF6B3D',
  glowStrength: 0.55,
  additive: false,
});

function fallbackFor(root: HTMLElement): Readonly<ThreadColors> {
  return root.getAttribute('data-theme') === 'light' ? LIGHT_FALLBACK : DARK_FALLBACK;
}

function readNumber(raw: string, fallback: number): number {
  const value = Number.parseFloat(raw);
  if (!Number.isFinite(value)) return fallback;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function readFlag(raw: string, fallback: boolean): boolean {
  const value = raw.trim().toLowerCase();
  if (value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false' || value === 'none') return false;
  const numeric = Number.parseFloat(value);
  return Number.isFinite(numeric) ? numeric !== 0 : fallback;
}

/** Read the current thread colours from `--thread-*` custom properties on `root`. */
export function readThreadColors(root: HTMLElement = document.documentElement): ThreadColors {
  const fallback = fallbackFor(root);
  const style = getComputedStyle(root);
  const core = style.getPropertyValue('--thread-core').trim();
  const glow = style.getPropertyValue('--thread-glow').trim();
  return {
    core: core || fallback.core,
    glow: glow || core || fallback.glow,
    glowStrength: readNumber(style.getPropertyValue('--thread-glow-strength'), fallback.glowStrength),
    additive: readFlag(style.getPropertyValue('--thread-additive'), fallback.additive),
  };
}

export function sameThreadColors(a: ThreadColors, b: ThreadColors): boolean {
  return (
    a.core === b.core &&
    a.glow === b.glow &&
    Math.abs(a.glowStrength - b.glowStrength) < 1e-3 &&
    a.additive === b.additive
  );
}

/**
 * Calls `onChange` whenever the thread colours change: on `<html data-theme>` mutations
 * and on `theme:change` events. Reads are deferred to the next frame so the new theme's
 * custom properties have been applied. Returns a disposer.
 */
export function watchThreadColors(
  onChange: (colors: ThreadColors) => void,
  root: HTMLElement = document.documentElement,
): () => void {
  let last = readThreadColors(root);
  let frame = 0;
  let disposed = false;

  const check = () => {
    frame = 0;
    if (disposed) return;
    const next = readThreadColors(root);
    if (sameThreadColors(last, next)) return;
    last = next;
    onChange(next);
  };

  const schedule = () => {
    if (disposed || frame) return;
    frame = requestAnimationFrame(check);
  };

  const observer = new MutationObserver(schedule);
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
  const offTheme = on('theme:change', schedule);

  return () => {
    disposed = true;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    observer.disconnect();
    offTheme();
  };
}
