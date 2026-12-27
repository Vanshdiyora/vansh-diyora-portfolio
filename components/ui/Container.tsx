import type { HTMLAttributes } from 'react';
import { cn } from './cn';

/** Centred page column with notch-safe horizontal padding. */
export function Container({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('page-x mx-auto w-full max-w-[90rem]', className)} {...rest}>
      {children}
    </div>
  );
}
