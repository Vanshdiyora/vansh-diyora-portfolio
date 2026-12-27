/**
 * Soft navigation to any other route while a case-study modal is open: parallel
 * slots keep their last active state on client navigations, so match every other
 * path to an empty page to close the modal (Next.js parallel-routes modal pattern).
 */
export default function ModalCatchAll() {
  return null;
}
