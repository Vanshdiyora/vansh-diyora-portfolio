'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import type { SkillGroup } from '@/content/types';
import { emit } from '@/lib/events';
import { Icon } from '@/components/ui/Icon';

/** Hover previews only where hovering is a real, precise interaction. */
const FINE_HOVER = '(hover: hover) and (pointer: fine)';

/** false in the server HTML (and without JS), true once hydrated — never a mismatch. */
const subscribeNever = () => () => {};
const getHydrated = () => true;
const getServerHydrated = () => false;

/**
 * Skill groups as tiles, each tied in a knot of thread. A knot loosens (opens) while hovered
 * with a mouse, and stays loose when pinned with a click / tap / Enter / Space. Tiles have a
 * fixed height: the panel always occupies its space and is revealed with opacity, transform
 * and visibility only, so toggling never moves the layout (or the knots).
 *
 * DOM contract (read by the skills station): [data-skill-group][data-index][data-open]
 * containing [data-thread="knot"] inside the toggle button. Every change emits `skills:knot`.
 */
export default function SkillsKnots({ groups }: { groups: SkillGroup[] }) {
  const uid = useId();
  const [pinned, setPinned] = useState<boolean[]>(() => groups.map(() => false));
  const [hovered, setHovered] = useState<number | null>(null);
  const canHover = useRef(false);
  // Without JS every panel is visible, so the static HTML must not claim the knots are closed.
  const hydrated = useSyncExternalStore(subscribeNever, getHydrated, getServerHydrated);

  useEffect(() => {
    const query = window.matchMedia(FINE_HOVER);
    canHover.current = query.matches;
    const onChange = () => {
      canHover.current = query.matches;
      if (!query.matches) setHovered(null);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const open = groups.map((_, i) => pinned[i] === true || hovered === i);
  const allOpen = open.length > 0 && open.every(Boolean);
  const openKey = open.map((isOpen) => (isOpen ? '1' : '0')).join('');

  // Announce every knot that changed state since the last commit.
  const emittedKey = useRef(openKey);
  useEffect(() => {
    const previous = emittedKey.current;
    if (previous === openKey) return;
    emittedKey.current = openKey;
    for (let i = 0; i < openKey.length; i++) {
      if (previous[i] !== openKey[i]) emit('skills:knot', { index: i, open: openKey[i] === '1' });
    }
  }, [openKey]);

  const togglePin = (index: number) => {
    const wasPinned = pinned[index] === true;
    setPinned((current) => current.map((value, i) => (i === index ? !value : value)));
    // Un-pinning ties the knot again even though the pointer is still resting on it.
    if (wasPinned) setHovered((current) => (current === index ? null : current));
  };

  const setAll = (value: boolean) => {
    setPinned(groups.map(() => value));
    if (!value) setHovered(null);
  };

  const onPointerEnter = (event: PointerEvent<HTMLDivElement>, index: number) => {
    if (event.pointerType !== 'mouse' || !canHover.current) return;
    setHovered(index);
  };

  const onPointerLeave = (event: PointerEvent<HTMLDivElement>, index: number) => {
    if (event.pointerType !== 'mouse') return;
    setHovered((current) => (current === index ? null : current));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>, index: number) => {
    if (event.key !== 'Escape' || !open[index]) return;
    setPinned((current) => current.map((value, i) => (i === index ? false : value)));
    setHovered((current) => (current === index ? null : current));
  };

  const panelIds = groups.map((_, i) => `${uid}-panel-${i}`);

  return (
    <div className="mt-12 md:mt-16">
      <div data-js-only className="mb-6 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <p className="text-[0.9375rem] text-muted">Hover or tap a knot to loosen it.</p>
        <button
          type="button"
          onClick={() => setAll(!allOpen)}
          aria-controls={panelIds.join(' ')}
          className="inline-flex min-h-11 items-center text-[0.9375rem] font-medium text-fg"
        >
          <span className="link-line">{allOpen ? 'Tie all' : 'Loosen all'}</span>
        </button>
      </div>

      <div className="grid gap-x-8 sm:auto-rows-fr sm:grid-cols-2 lg:grid-cols-3 lg:gap-x-12">
        {groups.map((group, i) => {
          const isOpen = open[i];
          const buttonId = `${uid}-knot-${i}`;
          const count = group.skills.length;
          return (
            <div
              key={group.name}
              data-skill-group
              data-index={i}
              data-open={isOpen ? 'true' : 'false'}
              data-pinned={pinned[i] ? 'true' : 'false'}
              onPointerEnter={(event) => onPointerEnter(event, i)}
              onPointerLeave={(event) => onPointerLeave(event, i)}
              onKeyDown={(event) => onKeyDown(event, i)}
              className="group/tile flex flex-col border-t border-line"
            >
              <h3>
                <button
                  id={buttonId}
                  type="button"
                  aria-expanded={hydrated ? isOpen : undefined}
                  aria-controls={panelIds[i]}
                  onClick={() => togglePin(i)}
                  className="flex min-h-11 w-full items-center gap-4 py-5 text-left"
                >
                  <span data-thread="knot" aria-hidden="true" className="block size-14 shrink-0" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-display text-[1.5rem] leading-[1.1] tracking-[-0.01em] text-fg md:text-[1.625rem]">
                      {group.name}
                    </span>
                    <span className="eyebrow mt-1.5 block text-muted">
                      {count} {count === 1 ? 'skill' : 'skills'}
                    </span>
                  </span>
                  <span
                    aria-hidden="true"
                    className="grid size-8 shrink-0 place-items-center text-muted group-hover/tile:text-fg group-data-[pinned=true]/tile:text-accent"
                  >
                    <Icon
                      name="plus"
                      className="size-4 transition-transform duration-500 ease-[cubic-bezier(.2,.7,.2,1)] group-data-[open=true]/tile:rotate-45"
                    />
                  </span>
                </button>
              </h3>

              <div className="grid flex-1 pb-8">
                {/* Decorative watermark: drawn as generated content (not a text node), so
                    it is not read out and is not judged as text by contrast audits. */}
                <span
                  aria-hidden="true"
                  data-numeral={String(i + 1).padStart(2, '0')}
                  className="skill-numeral self-end justify-self-end font-display text-[3.25rem] leading-none text-fg/10 tabular-nums italic [grid-area:1/1] before:content-[attr(data-numeral)]"
                />
                <ul
                  id={panelIds[i]}
                  data-skill-panel
                  aria-labelledby={buttonId}
                  className="flex flex-wrap content-start gap-x-2 gap-y-1 text-[0.9375rem] leading-relaxed text-fg [grid-area:1/1] sm:pl-18"
                >
                  {group.skills.map((skill, j) => (
                    <li key={skill} className="flex items-baseline gap-2">
                      {skill}
                      {j < count - 1 ? (
                        <span aria-hidden="true" className="text-muted">
                          /
                        </span>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
