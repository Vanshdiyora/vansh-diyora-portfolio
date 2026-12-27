/**
 * Dot on the shared timeline rail (experience + education). The thread station reads
 * `[data-thread="marker"]` positions, so every marker sits at the same x (`--rail-x`).
 *
 * `align` picks the first line the dot lines up with: a display heading (default; switches
 * to label alignment from md up, where the label column comes first) or a small label.
 */
export function RailMarker({ current = false, align = 'heading' }: { current?: boolean; align?: 'heading' | 'label' }) {
  return (
    <span
      data-thread="marker"
      aria-hidden="true"
      data-current={current ? 'true' : undefined}
      data-align={align}
      className="rail-marker"
    />
  );
}
