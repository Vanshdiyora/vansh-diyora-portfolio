import Link from 'next/link';
import ThreadStation from '@/components/thread/ThreadStation';
import { getProfile } from '@/lib/content';
import { Container } from '@/components/ui/Container';
import { ExternalLink } from '@/components/ui/ExternalLink';
import { Icon } from '@/components/ui/Icon';
import { CopyrightYear } from './CopyrightYear';
import { ALL_SECTIONS } from './nav';

/** Evaluated once per build/server start (the page is static); the client updates it. */
const BUILD_YEAR = new Date().getFullYear();

const linkRow = 'inline-flex min-h-11 items-center gap-2.5 text-[0.9375rem] hover:text-accent';

/** Site footer — also the thread's final station, where it signs off. */
export function SiteFooter() {
  const profile = getProfile();
  const { github, linkedin } = profile.links;

  return (
    <footer data-station="footer" data-intro-hide className="border-t border-line">
      <ThreadStation kind="footer" />
      <Container className="pt-16 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:pt-24">
        <div className="grid gap-12 md:grid-cols-12 md:gap-8">
          <div className="md:col-span-6 lg:col-span-5">
            <span data-thread="signature" aria-hidden="true" className="block h-14 w-44" />
            <p className="mt-8 font-display text-[clamp(1.875rem,4vw,2.75rem)] leading-none tracking-[-0.02em]">
              {profile.name}
            </p>
            <p className="mt-3 text-muted">
              {profile.role} · {profile.location}
            </p>
          </div>

          <nav id="footer-nav" aria-label="Sections" className="md:col-span-3 lg:col-start-7">
            <p className="eyebrow text-muted">Sections</p>
            <ul className="mt-3 grid grid-cols-2 gap-x-6 md:grid-cols-1">
              {ALL_SECTIONS.map((section) => (
                <li key={section.id}>
                  <Link href={section.href} className={linkRow}>
                    <span className="w-5 text-xs text-muted tabular-nums">{section.index}</span>
                    {section.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <div className="md:col-span-3">
            <p className="eyebrow text-muted">Contact</p>
            <ul className="mt-3">
              <li>
                <a href={`mailto:${profile.email}`} className={`${linkRow} break-anywhere`}>
                  <Icon name="mail" className="size-4 text-muted" />
                  {profile.email}
                </a>
              </li>
              {github ? (
                <li>
                  <ExternalLink me href={github} aria-label="GitHub" className={linkRow}>
                    <Icon name="github" className="size-4 text-muted" />
                    GitHub
                  </ExternalLink>
                </li>
              ) : null}
              {linkedin ? (
                <li>
                  <ExternalLink me href={linkedin} aria-label="LinkedIn" className={linkRow}>
                    <Icon name="linkedin" className="size-4 text-muted" />
                    LinkedIn
                  </ExternalLink>
                </li>
              ) : null}
              {profile.resume ? (
                <li>
                  <a
                    href={profile.resume.href}
                    download={profile.resume.fileName}
                    aria-label="Résumé (PDF download)"
                    className={linkRow}
                  >
                    <Icon name="download" className="size-4 text-muted" />
                    Résumé
                  </a>
                </li>
              ) : null}
            </ul>
          </div>
        </div>

        <div className="mt-16 flex flex-wrap items-center justify-between gap-x-8 gap-y-2 border-t border-line pt-4 md:mt-24">
          <p className="eyebrow text-muted">
            © <CopyrightYear buildYear={BUILD_YEAR} /> {profile.name}
          </p>
          <a href="#main" className="group inline-flex min-h-11 items-center gap-2 text-sm font-medium">
            Back to top
            <Icon name="arrow-up" className="size-4 transition-transform duration-300 group-hover:-translate-y-0.5" />
          </a>
        </div>
      </Container>
    </footer>
  );
}
