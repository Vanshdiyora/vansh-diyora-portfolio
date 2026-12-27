/** First focusable element on every page: jumps past the header to <main id="main">. */
export function SkipLink() {
  return (
    <a
      href="#main"
      className="fixed top-[max(1rem,env(safe-area-inset-top))] left-[max(1rem,env(safe-area-inset-left))] z-60 inline-flex min-h-11 -translate-y-[calc(100%+5rem)] items-center bg-accent px-5 text-sm font-medium text-bg transition-transform duration-200 focus:translate-y-0"
    >
      Skip to content
    </a>
  );
}
