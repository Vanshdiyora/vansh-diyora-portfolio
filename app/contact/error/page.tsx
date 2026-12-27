import type { Metadata } from 'next';
import ContactOutcome from '@/components/contact/ContactOutcome';
import { getProfile } from '@/lib/content';

export const metadata: Metadata = {
  title: 'Message not sent',
  description: 'Your message could not be sent.',
  robots: { index: false, follow: true },
};

/**
 * Where a no-JavaScript contact form post lands when it could not be sent. The
 * redirect carries `?reason=…`, but this page stays static and gives one message
 * that covers every case, plus a direct-email fallback.
 */
export default function ContactErrorPage() {
  const { email } = getProfile();

  return (
    <ContactOutcome
      eyebrow="Message not sent"
      title="Your message didn’t go through."
      mailto={{ href: `mailto:${email}?subject=${encodeURIComponent('Portfolio message')}`, label: `Email ${email}` }}
    >
      <p>
        A field may have been missing or too short, several messages may have been sent in a short time, or the
        form may be unavailable right now.
      </p>
      <p>
        Use your browser’s back button to return to the form with what you wrote, check it and try again — or
        email me directly at{' '}
        <a
          href={`mailto:${email}`}
          className="text-accent underline decoration-1 underline-offset-4 hover:decoration-2"
        >
          {email}
        </a>
        .
      </p>
    </ContactOutcome>
  );
}
