'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/components/ui/cn';
import { Icon } from '@/components/ui/Icon';
import type { SectionLink } from './nav';

interface MobileNavProps {
  items: readonly SectionLink[];
  email: string;
  resume: { href: string; fileName: string } | null;
}

const DESKTOP_QUERY = '(min-width: 64rem)';
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Lock page scroll and hide the content behind the panel from assistive tech. */
function setPageLocked(locked: boolean): void {
  const root = document.documentElement;
  if (locked) root.setAttribute('data-nav-open', '');
  else root.removeAttribute('data-nav-open');
  for (const el of document.querySelectorAll<HTMLElement>('#main, footer[data-station="footer"]')) {
    el.inert = locked;
  }
}

/** Move focus to the section a menu link points at (after the router has scrolled to it). */
function focusHashTarget(href: string): void {
  const id = href.split('#')[1];
  if (!id) return;
  window.setTimeout(() => {
    const target = document.getElementById(id);
    if (!target) return;
    if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }, 0);
}

/**
 * Full-screen navigation for < 1024px. Esc closes, focus is trapped between the toggle and
 * the panel and returned to the toggle, page scroll is locked while open. Animates with
 * opacity/transform only. Without JS, a plain link to the footer index replaces the toggle.
 */
export default function MobileNav({ items, email, resume }: MobileNavProps) {
  const pathname = usePathname();
  // Remember which route the menu was opened on: navigating elsewhere closes it implicitly.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  if (openedOn !== null && openedOn !== pathname) {
    // Route changed while open (e.g. browser back): forget it so returning doesn't reopen it.
    setOpenedOn(null);
  }
  const open = openedOn !== null && openedOn === pathname;

  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const close = useCallback((returnFocus: boolean) => {
    setOpenedOn(null);
    // Unlock synchronously so a hash navigation in the same click can scroll the page.
    setPageLocked(false);
    if (returnFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    setPageLocked(true);
    panel?.querySelector<HTMLElement>(FOCUSABLE)?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(true);
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const focusables: HTMLElement[] = [];
      if (buttonRef.current) focusables.push(buttonRef.current);
      focusables.push(...panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = active !== null && focusables.includes(active);
      if (event.shiftKey && (!inside || active === first)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    };

    const desktop = window.matchMedia(DESKTOP_QUERY);
    const onViewportChange = () => {
      if (desktop.matches) close(false);
    };

    document.addEventListener('keydown', onKeyDown);
    desktop.addEventListener('change', onViewportChange);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      desktop.removeEventListener('change', onViewportChange);
      setPageLocked(false);
    };
  }, [open, close]);

  const onNavigate = (href: string) => {
    close(false);
    focusHashTarget(href);
  };

  return (
    <>
      <a
        href="#footer-nav"
        data-no-js-only
        className="inline-flex min-h-11 items-center px-3 text-[0.9375rem] font-medium lg:hidden"
      >
        Menu
      </a>
      <button
        ref={buttonRef}
        type="button"
        data-js-only
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => (open ? close(false) : setOpenedOn(pathname))}
        className="group/menu inline-flex min-h-11 min-w-11 items-center justify-end gap-3 pl-3 text-[0.9375rem] font-medium lg:hidden"
      >
        <span>{open ? 'Close' : 'Menu'}</span>
        <span aria-hidden="true" className="relative block h-2.5 w-5">
          <span className="absolute top-0 left-0 h-[1.5px] w-full bg-current transition-transform duration-500 ease-[cubic-bezier(.2,.7,.2,1)] group-aria-expanded/menu:translate-y-[4.25px] group-aria-expanded/menu:rotate-45" />
          <span className="absolute bottom-0 left-0 h-[1.5px] w-full bg-current transition-transform duration-500 ease-[cubic-bezier(.2,.7,.2,1)] group-aria-expanded/menu:-translate-y-[4.25px] group-aria-expanded/menu:-rotate-45" />
        </span>
      </button>

      <div
        id={panelId}
        ref={panelRef}
        className={cn(
          'fixed inset-x-0 top-[var(--header-total)] bottom-0 overflow-y-auto overscroll-contain bg-bg lg:hidden',
          open
            ? 'visible opacity-100 [transition:opacity_.35s_ease,visibility_0s]'
            : 'invisible opacity-0 [transition:opacity_.3s_ease,visibility_0s_linear_.3s]',
        )}
      >
        <div className="page-x flex min-h-full flex-col justify-between gap-12 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
          <nav aria-label="Main">
            <ol>
              {items.map((item, i) => (
                <li
                  key={item.id}
                  style={{ transitionDelay: open ? `${80 + i * 45}ms` : '0ms' }}
                  className={cn(
                    'border-b border-line transition-[opacity,transform] duration-500 ease-[cubic-bezier(.2,.7,.2,1)]',
                    open ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0',
                  )}
                >
                  <Link
                    href={item.href}
                    onClick={() => onNavigate(item.href)}
                    className="group flex min-h-16 items-baseline gap-5 py-3"
                  >
                    <span className="eyebrow w-6 text-accent tabular-nums">{item.index}</span>
                    <span className="font-display text-[clamp(2.25rem,10vw,3.75rem)] leading-none tracking-[-0.02em] transition-transform duration-500 group-hover:translate-x-1.5">
                      {item.label}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          </nav>

          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-10">
            {resume ? (
              <a
                href={resume.href}
                download={resume.fileName}
                aria-label="Résumé (PDF download)"
                className="inline-flex min-h-11 items-center gap-2 text-[0.9375rem] font-medium"
              >
                Résumé
                <Icon name="download" className="size-4" />
              </a>
            ) : null}
            <a
              href={`mailto:${email}`}
              className="break-anywhere inline-flex min-h-11 items-center text-[0.9375rem] text-muted hover:text-fg"
            >
              {email}
            </a>
          </div>
        </div>
      </div>
    </>
  );
}
