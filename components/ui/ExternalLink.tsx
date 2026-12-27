import type { AnchorHTMLAttributes, ReactNode } from 'react';

interface ExternalLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'target' | 'rel'> {
  href: string;
  children: ReactNode;
  /** Profile links that represent the site owner (adds rel="me", keeps the referrer). */
  me?: boolean;
}

/**
 * Link to another site, opened in a new tab. Screen readers are told about the new tab
 * (via the aria-label when one is given, otherwise via visually hidden text).
 */
export function ExternalLink({ href, children, me = false, 'aria-label': ariaLabel, ...rest }: ExternalLinkProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel={me ? 'me noopener' : 'noopener noreferrer'}
      aria-label={ariaLabel ? `${ariaLabel} (opens in a new tab)` : undefined}
      {...rest}
    >
      {children}
      {ariaLabel ? null : <span className="sr-only"> (opens in a new tab)</span>}
    </a>
  );
}
