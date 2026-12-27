import ContactForm from '@/components/contact/ContactForm';
import ThreadStation from '@/components/thread/ThreadStation';
import { SECTIONS } from '@/components/layout/nav';
import { getProfile } from '@/lib/content';
import { Container } from '@/components/ui/Container';
import { ExternalLink } from '@/components/ui/ExternalLink';
import { Icon } from '@/components/ui/Icon';
import { SectionHeading } from '@/components/ui/SectionHeading';

const profileLink =
  'group inline-flex min-h-11 items-center gap-2.5 text-base text-fg hover:text-accent';

/** Direct contact details beside the form the thread folds into an envelope. */
export function Contact() {
  const profile = getProfile();
  const { github, linkedin } = profile.links;

  return (
    <section id="contact" data-station="contact" aria-labelledby="contact-title" className="section-y relative">
      <ThreadStation kind="contact" />
      <Container>
        <div className="grid gap-16 lg:grid-cols-12 lg:gap-12">
          <div className="lg:col-span-5">
            <SectionHeading
              index={SECTIONS.contact.index}
              label={SECTIONS.contact.label}
              titleId="contact-title"
              title={
                <>
                  Let’s <em className="text-accent">talk</em>.
                </>
              }
              intro="Questions about backend services, enterprise search or agentic AI — or simply want to say hello? Send a message with the form, or write to me directly."
            />

            <dl data-reveal className="mt-12 space-y-8 md:mt-16">
              <div>
                <dt className="eyebrow text-muted">Email</dt>
                <dd className="mt-0.5">
                  <a
                    href={`mailto:${profile.email}`}
                    className="break-anywhere inline-block py-2.5 font-display text-[clamp(1.375rem,2.6vw,2rem)] leading-tight tracking-[-0.01em] text-fg"
                  >
                    <span className="link-line">{profile.email}</span>
                  </a>
                </dd>
              </div>

              {github || linkedin ? (
                <div>
                  <dt className="eyebrow text-muted">Elsewhere</dt>
                  <dd className="mt-1">
                    <ul className="flex flex-wrap gap-x-8">
                      {linkedin ? (
                        <li>
                          <ExternalLink me href={linkedin} aria-label="LinkedIn" className={profileLink}>
                            <Icon name="linkedin" className="size-4" />
                            LinkedIn
                            <Icon
                              name="arrow-up-right"
                              className="size-3.5 text-muted transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                            />
                          </ExternalLink>
                        </li>
                      ) : null}
                      {github ? (
                        <li>
                          <ExternalLink me href={github} aria-label="GitHub" className={profileLink}>
                            <Icon name="github" className="size-4" />
                            GitHub
                            <Icon
                              name="arrow-up-right"
                              className="size-3.5 text-muted transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                            />
                          </ExternalLink>
                        </li>
                      ) : null}
                    </ul>
                  </dd>
                </div>
              ) : null}

              <div>
                <dt className="eyebrow text-muted">Based in</dt>
                <dd className="mt-2 text-base text-fg">{profile.location}</dd>
              </div>
            </dl>
          </div>

          <div className="lg:col-span-7 lg:pt-4">
            {/* The thread draws an envelope ~12px outside this box — keep the padding generous. */}
            <div data-thread="envelope" className="p-5 sm:p-10 lg:p-12">
              <ContactForm />
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
