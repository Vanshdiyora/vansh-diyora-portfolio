import type { ReactNode } from 'react';
import ThreadStation from '@/components/thread/ThreadStation';
import { SECTIONS } from '@/components/layout/nav';
import { formatMonth, getProfile } from '@/lib/content';
import { Container } from '@/components/ui/Container';
import { ExternalLink } from '@/components/ui/ExternalLink';
import { Icon } from '@/components/ui/Icon';
import { RailMarker } from '@/components/ui/RailMarker';
import { SectionHeading } from '@/components/ui/SectionHeading';

/** One block on the shared rail: a label column (h3 + meta) and a content column. */
function RailBlock({ title, meta, children }: { title: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div className="rail-item">
      <RailMarker align="label" />
      <div
        data-reveal
        className="grid gap-5 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:gap-12 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]"
      >
        <div>
          <h3 className="eyebrow text-fg">{title}</h3>
          {meta ? <div className="eyebrow mt-1.5 text-muted">{meta}</div> : null}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}

/** Degree, certifications and competitive programming — same rail x as Experience. */
export function Education() {
  const { education, certifications, competitive } = getProfile();
  if (education.length === 0 && certifications.length === 0 && competitive.length === 0) return null;

  return (
    <section id="education" data-station="education" aria-labelledby="education-title" className="section-y relative">
      <ThreadStation kind="education" />
      <Container>
        <SectionHeading
          index={SECTIONS.education.index}
          label={SECTIONS.education.label}
          titleId="education-title"
          title="Education & credentials"
        />

        <div className="rail mt-14 space-y-16 md:mt-20 md:space-y-24">
          {education.map((entry) => (
            <RailBlock
              key={`${entry.institution}-${entry.startYear}`}
              title="Degree"
              meta={
                <>
                  <time dateTime={String(entry.startYear)}>{entry.startYear}</time>
                  {' – '}
                  <time dateTime={String(entry.endYear)}>{entry.endYear}</time>
                </>
              }
            >
              <p className="font-display text-[clamp(1.75rem,3.2vw,2.625rem)] leading-[1.05] tracking-[-0.02em] text-fg">
                {entry.institution}
              </p>
              <p className="mt-3 max-w-[40rem] text-lg leading-snug text-fg/85">{entry.degree}</p>
              <p className="mt-2 text-[0.9375rem] text-muted">{entry.location}</p>
            </RailBlock>
          ))}

          {certifications.length > 0 ? (
            <RailBlock
              title="Certifications"
              meta={`${certifications.length} ${certifications.length === 1 ? 'credential' : 'credentials'}`}
            >
              <ul className="divide-y divide-line border-y border-line">
                {certifications.map((cert) => (
                  <li
                    key={cert.code}
                    className="grid gap-x-6 gap-y-1 py-5 sm:grid-cols-[6.5rem_minmax(0,1fr)_auto] sm:items-baseline"
                  >
                    <span className="font-display text-2xl leading-none tracking-[-0.01em] text-accent tabular-nums">
                      {cert.code}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-base leading-snug text-fg md:text-[1.0625rem]">{cert.name}</span>
                      <span className="mt-1 block text-sm text-muted">
                        {cert.issuer}
                        {cert.url ? (
                          <>
                            {' · '}
                            <ExternalLink
                              href={cert.url}
                              aria-label={`Verify ${cert.code}`}
                              className="inline-flex min-h-11 items-center gap-1 text-fg underline decoration-line underline-offset-4 hover:decoration-accent"
                            >
                              Verify
                              <Icon name="arrow-up-right" className="size-3.5" />
                            </ExternalLink>
                          </>
                        ) : null}
                      </span>
                    </span>
                    <time dateTime={cert.date} className="eyebrow text-muted sm:text-right">
                      {formatMonth(cert.date)}
                    </time>
                  </li>
                ))}
              </ul>
            </RailBlock>
          ) : null}

          {competitive.length > 0 ? (
            <RailBlock title="Competitive programming">
              <div className="grid gap-12 sm:grid-cols-2 sm:gap-8">
                {competitive.map((entry) => (
                  <div key={entry.platform} className="border-t border-line pt-5">
                    <h4 className="font-display text-[1.75rem] leading-none tracking-[-0.01em] text-fg">
                      {entry.url ? (
                        <ExternalLink
                          href={entry.url}
                          aria-label={`${entry.platform} profile`}
                          className="inline-flex items-baseline gap-2 hover:text-accent"
                        >
                          {entry.platform}
                          <Icon name="arrow-up-right" className="size-4 self-center" />
                        </ExternalLink>
                      ) : (
                        entry.platform
                      )}
                    </h4>
                    <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4">
                      <div>
                        <dt className="eyebrow text-muted">Max rating</dt>
                        <dd className="mt-1 font-display text-2xl leading-none text-fg tabular-nums">
                          {entry.maxRating}
                        </dd>
                      </div>
                      <div>
                        <dt className="eyebrow text-muted">Solved</dt>
                        <dd className="mt-1 font-display text-2xl leading-none text-fg tabular-nums">
                          {entry.solved}
                        </dd>
                      </div>
                      {entry.title ? (
                        <div>
                          <dt className="eyebrow text-muted">Title</dt>
                          <dd className="mt-1 font-display text-2xl leading-none text-fg">{entry.title}</dd>
                        </div>
                      ) : null}
                    </dl>
                    {entry.focus.length > 0 ? (
                      <p className="mt-5 text-[0.9375rem] leading-relaxed text-muted">
                        <span className="sr-only">Focus: </span>
                        {entry.focus.join(' · ')}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </RailBlock>
          ) : null}
        </div>
      </Container>
    </section>
  );
}
