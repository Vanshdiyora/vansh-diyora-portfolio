import Link from 'next/link';
import { getProfile } from '@/lib/content';
import { Container } from '@/components/ui/Container';
import { Icon } from '@/components/ui/Icon';
import ThemeToggle from '@/components/ui/ThemeToggle';
import MobileNav from './MobileNav';
import { PRIMARY_NAV } from './nav';

/** Sticky site header: name, primary navigation, theme switch, résumé download. */
export function SiteHeader() {
  const profile = getProfile();

  return (
    <header data-intro-hide className="sticky top-0 z-30 bg-bg pt-[env(safe-area-inset-top)]">
      <div className="h-[var(--header-h)] border-b border-line">
        <Container className="flex h-full items-center justify-between gap-4">
          <Link
            href="/"
            className="group inline-flex min-h-11 shrink-0 items-center gap-3"
          >
            <span
              aria-hidden="true"
              className="font-display text-[1.375rem] leading-none text-accent italic transition-transform duration-500 group-hover:-rotate-6"
            >
              {profile.initials}
            </span>
            <span aria-hidden="true" className="h-5 w-px bg-line" />
            <span className="font-display text-[1.0625rem] leading-none tracking-[-0.01em] sm:text-lg">
              {profile.name}
            </span>
            {/* Name from content (not aria-label) so the visible monogram never mismatches it (WCAG 2.5.3). */}
            <span className="sr-only"> — home</span>
          </Link>

          <div className="flex items-center gap-1 lg:gap-3">
            <nav aria-label="Main" className="hidden lg:block">
              <ul className="flex items-center">
                {PRIMARY_NAV.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={item.href}
                      className="inline-flex min-h-11 items-center px-3 text-[0.9375rem] text-muted hover:text-fg xl:px-4"
                    >
                      <span className="link-line">{item.label}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            <ThemeToggle />

            {profile.resume ? (
              <a
                href={profile.resume.href}
                download={profile.resume.fileName}
                aria-label="Résumé (PDF download)"
                className="group/resume hidden min-h-11 items-center gap-2 border border-line px-4 text-sm font-medium hover:border-fg lg:inline-flex"
              >
                Résumé
                <Icon
                  name="download"
                  className="size-4 transition-transform duration-300 group-hover/resume:translate-y-0.5"
                />
              </a>
            ) : null}

            <MobileNav items={PRIMARY_NAV} email={profile.email} resume={profile.resume} />
          </div>
        </Container>
      </div>
    </header>
  );
}
