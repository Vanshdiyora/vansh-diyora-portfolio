import ThreadStation from '@/components/thread/ThreadStation';
import { SECTIONS } from '@/components/layout/nav';
import { getProfile } from '@/lib/content';
import { Container } from '@/components/ui/Container';
import { SectionHeading } from '@/components/ui/SectionHeading';
import SkillsKnots from './SkillsKnots';

/** Skill groups as knots on the thread — loosen one to read what's tied inside. */
export function Skills() {
  const { skills } = getProfile();
  if (skills.length === 0) return null;

  return (
    <section id="skills" data-station="skills" aria-labelledby="skills-title" className="section-y relative">
      <ThreadStation kind="skills" />
      <Container>
        <SectionHeading
          index={SECTIONS.skills.index}
          label={SECTIONS.skills.label}
          titleId="skills-title"
          title="Tools I work with"
        />
        <SkillsKnots groups={skills} />
      </Container>
    </section>
  );
}
