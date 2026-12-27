import type { StationFactory } from '@/lib/thread/types';
import { createTimelineStation } from './timeline-common';

/**
 * EDUCATION — same rail as experience (same marker column): the thread coils around the
 * degree, certifications and competitive-programming markers and cinches each in turn.
 */
export const educationStation: StationFactory = createTimelineStation('education');
