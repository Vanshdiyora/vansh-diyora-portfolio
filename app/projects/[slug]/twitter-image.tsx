import ProjectOpengraphImage, {
  alt as ogAlt,
  generateStaticParams as ogStaticParams,
} from './opengraph-image';

/* Same card as Open Graph (summary_large_image), so shares on X show the project. */
export const alt = ogAlt;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';
export const dynamicParams = false;

export function generateStaticParams(): { slug: string }[] {
  return ogStaticParams();
}

export default ProjectOpengraphImage;
