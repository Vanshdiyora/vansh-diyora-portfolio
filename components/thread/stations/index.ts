import type { StationFactory, StationKind } from '@/lib/thread/types';
import { heroStation } from './hero';
import { aboutStation } from './about';
import { skillsStation } from './skills';
import { projectsStation } from './projects';
import { experienceStation } from './experience';
import { educationStation } from './education';
import { contactStation } from './contact';
import { footerStation } from './footer';
import { snappedStation } from './snapped';
import { caseStudyStation } from './case-study';

export const STATION_FACTORIES: Record<StationKind, StationFactory> = {
  hero: heroStation,
  about: aboutStation,
  skills: skillsStation,
  projects: projectsStation,
  experience: experienceStation,
  education: educationStation,
  contact: contactStation,
  footer: footerStation,
  snapped: snappedStation,
  'case-study': caseStudyStation,
};
