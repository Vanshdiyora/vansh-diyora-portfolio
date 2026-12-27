import type { Metadata } from 'next';
import ContactOutcome from '@/components/contact/ContactOutcome';

export const metadata: Metadata = {
  title: 'Message sent',
  description: 'Your message has been sent.',
  robots: { index: false, follow: true },
};

/** Where a no-JavaScript contact form post lands after a successful submission. */
export default function ContactSentPage() {
  return (
    <ContactOutcome eyebrow="Message sent" title="Thank you — your message is on its way.">
      <p>Your message is on its way to my inbox. Thanks for taking the time to write.</p>
    </ContactOutcome>
  );
}
