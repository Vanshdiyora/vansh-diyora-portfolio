import type { AnchorHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn';
import { Icon, type IconName } from './Icon';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet';

interface ButtonLinkProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  href: string;
  variant?: ButtonVariant;
  icon?: IconName;
  children: ReactNode;
}

const BASE =
  'group/btn relative isolate inline-flex min-h-12 items-center justify-center gap-3 text-[0.9375rem] font-medium leading-none tracking-[0.01em] whitespace-nowrap';

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-accent px-6 text-bg before:absolute before:inset-0 before:-z-10 before:bg-fg before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-15',
  secondary: 'border border-fg/35 px-6 text-fg hover:border-fg',
  quiet: 'px-1 text-fg underline decoration-line decoration-1 underline-offset-[0.4em] hover:decoration-accent',
};

/** Icon motion on hover follows the arrow's direction (transform only). */
const ICON_MOTION: Partial<Record<IconName, string>> = {
  'arrow-right': 'group-hover/btn:translate-x-1',
  'arrow-up-right': 'group-hover/btn:translate-x-0.5 group-hover/btn:-translate-y-0.5',
  'arrow-up': 'group-hover/btn:-translate-y-0.5',
  download: 'group-hover/btn:translate-y-0.5',
};

/**
 * Anchor styled as a button: in-page anchors, downloads and external URLs.
 * (Route navigation uses next/link directly.)
 */
export function ButtonLink({ href, variant = 'primary', icon, className, children, ...rest }: ButtonLinkProps) {
  return (
    <a href={href} className={cn(BASE, VARIANTS[variant], className)} {...rest}>
      <span>{children}</span>
      {icon ? (
        <Icon
          name={icon}
          className={cn('size-[1.05em] transition-transform duration-300 ease-out', ICON_MOTION[icon])}
        />
      ) : null}
    </a>
  );
}
