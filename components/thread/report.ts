/** Dev-only diagnostics; production stays silent (the thread is decorative). */
export function reportThreadError(message: string, error?: unknown): void {
  if (process.env.NODE_ENV !== 'production') {
    console.error(`[thread] ${message}`, error);
  }
}
