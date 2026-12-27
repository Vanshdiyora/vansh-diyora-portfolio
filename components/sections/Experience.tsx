import ThreadStation from '@/components/thread/ThreadStation';
import { SECTIONS } from '@/components/layout/nav';
import { formatMonth, getProfile } from '@/lib/content';
import { Container } from '@/components/ui/Container';
import { RailMarker } from '@/components/ui/RailMarker';
import { SectionHeading } from '@/components/ui/SectionHeading';

/** Roles on a timeline rail the thread runs down. */
export function Experience() {
  const { experience } = getProfile();
  if (experience.length === 0) return null;

  return (
    <section id="experience" data-station="experience" aria-labelledby="experience-title" className="section-y relative">
      <ThreadStation kind="experience" />
      <Container>
        <SectionHeading
          index={SECTIONS.experience.index}
          label={SECTIONS.experience.label}
          titleId="experience-title"
          title="Where I’ve worked"
        />

        <ol data-thread="timeline" className="rail mt-14 space-y-16 md:mt-20 md:space-y-24">
          {experience.map((role) => (
            <li key={`${role.company}-${role.start}`} className="rail-item">
              <RailMarker current={role.end === null} />
              <div
                data-reveal
                className="grid gap-5 md:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] md:gap-12 lg:grid-cols-[minmax(0,16rem)_minmax(0,1fr)]"
              >
                <div className="md:col-start-2 md:row-start-1">
                  <h3 className="font-display text-[clamp(1.75rem,3.2vw,2.625rem)] leading-[1.05] font-normal tracking-[-0.02em] text-fg">
                    {role.role}
                  </h3>
                  <p className="mt-2 text-lg text-fg/85">{role.company}</p>
                </div>

                <div className="flex flex-wrap gap-x-4 gap-y-1 md:col-start-1 md:row-start-1 md:flex-col">
                  <p className="eyebrow text-fg">
                    <time dateTime={role.start}>{formatMonth(role.start)}</time>
                    {' – '}
                    {role.end ? <time dateTime={role.end}>{formatMonth(role.end)}</time> : 'Present'}
                  </p>
                  <p className="eyebrow text-muted">{role.location}</p>
                </div>

                {role.highlights.length > 0 ? (
                  <ul className="max-w-[44rem] space-y-3.5 text-base leading-[1.65] text-muted md:col-start-2 md:text-[1.0625rem]">
                    {role.highlights.map((highlight) => (
                      <li key={highlight} className="relative pl-6">
                        <span aria-hidden="true" className="absolute top-[0.8em] left-0 h-px w-3 bg-accent" />
                        {highlight}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      </Container>
    </section>
  );
}
