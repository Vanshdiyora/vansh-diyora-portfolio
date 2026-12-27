import type { ReactNode } from 'react';
import ThreadStation from '@/components/thread/ThreadStation';
import { SECTIONS } from '@/components/layout/nav';
import { getProfile } from '@/lib/content';
import { Container } from '@/components/ui/Container';
import { SectionHeading } from '@/components/ui/SectionHeading';

interface Fact {
  term: string;
  value: string;
  detail?: string;
}

/** Quick facts, built only from profile data — anything missing is simply left out. */
function buildFacts(): Fact[] {
  const profile = getProfile();
  const facts: Fact[] = [];

  if (profile.location) facts.push({ term: 'Based in', value: profile.location });

  const current = profile.experience.find((role) => role.end === null);
  if (current) facts.push({ term: 'Currently', value: current.role, detail: current.company });

  const education = profile.education[0];
  if (education) facts.push({ term: 'Studied', value: education.institution, detail: education.degree });

  if (profile.certifications.length > 0) {
    const issuers = [...new Set(profile.certifications.map((c) => c.issuer))];
    facts.push({
      term: 'Certified',
      value: profile.certifications.map((c) => c.code).join(' · '),
      detail: issuers.join(', '),
    });
  }

  return facts;
}

/** Renders a content headline; *word* becomes the accent italic. */
function renderHeadline(text: string): ReactNode {
  return text.split(/\*([^*]+)\*/).map((part, i) =>
    i % 2 === 1 ? (
      <em key={i} className="text-accent">
        {part}
      </em>
    ) : (
      part
    ),
  );
}

/** Who Vansh is: bio, the thread's symbol, quick facts. */
export function About() {
  const profile = getProfile();
  const [lede, ...rest] = profile.about;
  const facts = buildFacts();

  return (
    <section id="about" data-station="about" aria-labelledby="about-title" className="section-y relative">
      <ThreadStation kind="about" />
      <Container>
        <SectionHeading
          index={SECTIONS.about.index}
          label={SECTIONS.about.label}
          titleId="about-title"
          title={
            profile.aboutHeadline ? (
              renderHeadline(profile.aboutHeadline)
            ) : (
              // Neutral fallback: every claim on the page comes from content/profile.ts.
              <>
                About <em className="text-accent">me</em>.
              </>
            )
          }
        />

        <div className="mt-14 grid gap-14 md:mt-20 lg:grid-cols-12 lg:gap-12">
          <div className="lg:col-span-7">
            {lede ? (
              <p
                data-reveal
                className="font-display text-[clamp(1.375rem,2.4vw,1.875rem)] leading-[1.35] tracking-[-0.01em] text-fg"
              >
                {lede}
              </p>
            ) : null}
            {rest.length > 0 ? (
              <div className="mt-8 max-w-[40rem] space-y-5 text-base leading-[1.7] text-muted md:text-lg">
                {rest.map((paragraph) => (
                  <p key={paragraph} data-reveal>
                    {paragraph}
                  </p>
                ))}
              </div>
            ) : null}
          </div>

          <div className="order-first flex justify-center lg:order-none lg:col-span-5 lg:items-start lg:justify-end">
            <div
              data-thread="about-symbol"
              aria-hidden="true"
              className="aspect-square w-[min(14rem,64vw)] sm:w-60 lg:w-[clamp(16rem,26vw,22rem)]"
            />
          </div>
        </div>

        {facts.length > 0 ? (
          <dl className="mt-16 grid gap-x-8 gap-y-10 sm:grid-cols-2 md:mt-24 lg:grid-cols-4">
            {facts.map((fact) => (
              <div key={fact.term} data-reveal className="border-t border-line pt-5">
                <dt className="eyebrow text-muted">{fact.term}</dt>
                <dd className="mt-3">
                  <span className="block font-display text-[1.375rem] leading-tight tracking-[-0.01em] text-fg">
                    {fact.value}
                  </span>
                  {fact.detail ? (
                    <span className="mt-1.5 block text-[0.9375rem] leading-snug text-muted">{fact.detail}</span>
                  ) : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </Container>
    </section>
  );
}
