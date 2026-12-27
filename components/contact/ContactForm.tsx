import { getProfile } from '@/lib/content';
import ContactFormClient from './ContactFormClient';

/**
 * The contact form (renders only the <form>; the section and its
 * `[data-thread="envelope"]` wrapper belong to the page).
 *
 * Deliberately not a client module itself: it reads the fallback email address on
 * the server and hands just that string to the interactive form, so the profile
 * and project content never ship in the client bundle.
 */
export default function ContactForm() {
  return <ContactFormClient email={getProfile().email} />;
}
