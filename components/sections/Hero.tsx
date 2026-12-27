import { Fragment } from 'react';
import ThreadStation from '@/components/thread/ThreadStation';
import { getProfile } from '@/lib/content';
import { ButtonLink } from '@/components/ui/ButtonLink';
import { Container } from '@/components/ui/Container';
import { ExternalLink } from '@/components/ui/ExternalLink';
import { Icon } from '@/components/ui/Icon';

const socialLink =
  'group inline-flex min-h-11 items-center gap-2 text-[0.9375rem] text-fg hover:text-accent';

/** Opening spread: the name the thread draws, role, focus areas, tagline and calls to action. */
export function Hero() {
  const profile = getProfile();
  const { github, linkedin } = profile.links;
  const words = profile.name.split(/\s+/).filter(Boolean);

  return (
    <section id="hero" data-station="hero" aria-labelledby="hero-title" className="relative">
      <ThreadStation kind="hero" />
      <Container className="flex min-h-[calc(100svh-var(--header-total))] flex-col justify-between gap-10 pt-6 pb-10 md:gap-14 md:pt-10 md:pb-14">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
          <p className="eyebrow text-muted">
            <span className="sr-only">Based in </span>
            {profile.location}
          </p>
          {github || linkedin ? (
            <ul className="flex items-center gap-5" aria-label="Profiles">
              {github ? (
                <li>
                  <ExternalLink me href={github} aria-label="GitHub" className={socialLink}>
                    <Icon name="github" className="size-4" />
                    <span>GitHub</span>
                  </ExternalLink>
                </li>
              ) : null}
              {linkedin ? (
                <li>
                  <ExternalLink me href={linkedin} aria-label="LinkedIn" className={socialLink}>
                    <Icon name="linkedin" className="size-4" />
                    <span>LinkedIn</span>
                  </ExternalLink>
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>

        {/* Generous clearance: the thread traces this name's outline. */}
        <h1
          id="hero-title"
          data-thread="name"
          className="-ml-[0.04em] py-[0.18em] font-display text-[clamp(3.25rem,13vw,11.5rem)] leading-[0.9] font-normal tracking-[-0.03em] text-fg"
        >
          {words.map((word, i) => (
            <Fragment key={`${word}-${i}`}>
              {i > 0 ? ' ' : null}
              <span data-word className="inline-block">
                {word}
              </span>
            </Fragment>
          ))}
        </h1>

        <div className="grid gap-10 border-t border-line pt-8 md:grid-cols-12 md:gap-8 md:pt-10">
          <div className="md:col-span-5 lg:col-span-4">
            <p className="font-display text-[clamp(1.5rem,2.6vw,2rem)] leading-[1.1] tracking-[-0.01em] italic">
              {profile.role}
            </p>
            {profile.focus.length > 0 ? (
              <ul aria-label="Focus areas" className="mt-5 flex flex-wrap gap-x-3 gap-y-1.5 text-[0.9375rem] text-muted">
                {profile.focus.map((area, i) => (
                  <li key={area} className="flex items-center gap-3">
                    {i > 0 ? <span aria-hidden="true" className="size-1 rounded-full bg-accent" /> : null}
                    {area}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="md:col-span-7 lg:col-span-7 lg:col-start-6 xl:col-span-6 xl:col-start-7">
            <p className="max-w-[36rem] text-lg leading-[1.55] text-fg md:text-xl">{profile.tagline}</p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <ButtonLink href="#projects" icon="arrow-right">
                View projects
              </ButtonLink>
              {profile.resume ? (
                <ButtonLink
                  href={profile.resume.href}
                  download={profile.resume.fileName}
                  variant="secondary"
                  icon="download"
                  aria-label="Download résumé (PDF)"
                >
                  Download résumé
                </ButtonLink>
              ) : null}
              <ButtonLink href="#contact" variant="quiet" className="sm:ml-2">
                Get in touch
              </ButtonLink>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
