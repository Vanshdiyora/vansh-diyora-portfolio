import type { Project } from '@/content/types';
import { buildPersonJsonLd, buildProjectJsonLd, serializeJsonLd, type JsonLdNode } from '@/lib/seo';

/** Inline structured data. Server component — renders static HTML, no client JS. */
function JsonLdScript({ data }: { data: JsonLdNode }) {
  return (
    <script
      type="application/ld+json"
      // Serialised with `<`, `>` and `&` escaped, so content can never break out of the element.
      dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }}
    />
  );
}

/** Person structured data for the home page. */
export function PersonJsonLd() {
  return <JsonLdScript data={buildPersonJsonLd()} />;
}

/** Structured data for a project case-study page. */
export function ProjectJsonLd({ project }: { project: Project }) {
  return <JsonLdScript data={buildProjectJsonLd(project)} />;
}
