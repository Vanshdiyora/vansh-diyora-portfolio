'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { THEME_STORAGE_KEY } from '@/lib/boot-script';
import { emit } from '@/lib/events';
import { cn } from './cn';
import { Icon } from './Icon';

type Theme = 'light' | 'dark';

function readTheme(): Theme | null {
  const value = document.documentElement.getAttribute('data-theme');
  return value === 'light' || value === 'dark' ? value : null;
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/** Unknown on the server: the boot script decides the theme before first paint. */
const getServerSnapshot = (): Theme | null => null;

function readSavedTheme(): Theme | null {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' || saved === 'dark' ? saved : null;
  } catch {
    return null;
  }
}

function applyTheme(theme: Theme, persist: boolean): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Storage unavailable (private mode, blocked cookies): the choice lasts for this page view.
    }
  }
  emit('theme:change', { theme });
}

/**
 * Light / dark switch. The icon is driven purely by CSS from <html data-theme>, and the
 * label reads the theme from the DOM after hydration — so server and client markup match.
 */
export default function ThemeToggle({ className }: { className?: string }) {
  const theme = useSyncExternalStore(subscribe, readTheme, getServerSnapshot);
  const label = theme === null ? 'Toggle colour theme' : `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`;

  // Follow OS changes until the visitor makes an explicit choice.
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => {
      if (readSavedTheme()) return;
      const next: Theme = query.matches ? 'light' : 'dark';
      if (readTheme() !== next) applyTheme(next, false);
    };
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  const toggle = () => {
    applyTheme(readTheme() === 'light' ? 'dark' : 'light', true);
  };

  return (
    <button
      type="button"
      data-js-only
      onClick={toggle}
      aria-label={label}
      title={label}
      className={cn(
        'theme-toggle grid size-11 shrink-0 place-items-center text-fg transition-opacity hover:opacity-70',
        className,
      )}
    >
      <Icon name="sun" className="theme-icon theme-icon-sun size-5" />
      <Icon name="moon" className="theme-icon theme-icon-moon size-5" />
    </button>
  );
}
