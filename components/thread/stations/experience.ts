import type { StationFactory } from '@/lib/thread/types';
import { createTimelineStation } from './timeline-common';

/**
 * EXPERIENCE — the thread runs down the timeline rail and coils around each role's
 * marker; every coil cinches tight (and pinches its dot) as the role scrolls into view.
 */
export const experienceStation: StationFactory = createTimelineStation('experience');
