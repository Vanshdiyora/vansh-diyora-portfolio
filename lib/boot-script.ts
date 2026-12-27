/**
 * Inline <head> script that runs before first paint:
 *  - adds `js` to <html> (progressive-enhancement CSS hooks; without JS the site is fully static & readable)
 *  - applies the saved / preferred theme (no flash)
 *  - decides whether the intro (loader → name) plays: only on the home page, once per
 *    session, not with reduced motion, not when arriving at a #hash, and not on a slow
 *    connection (Save-Data, 2g/3g, or this HTML itself arriving > 800 ms after the
 *    navigation started) — there the content is shown at first paint instead of being
 *    held back behind a loader.
 * When `intro` is set, CSS hides [data-intro-hide] until the IntroController reveals it
 * (with a CSS fail-safe in case JS never runs).
 */
export const BOOT_SCRIPT = `(function(){try{var d=document.documentElement;d.classList.add('js');var s=null;try{s=localStorage.getItem('theme')}catch(e){}var t=(s==='light'||s==='dark')?s:(window.matchMedia&&matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');d.setAttribute('data-theme',t);d.style.colorScheme=t;var rm=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;var seen=false;try{seen=sessionStorage.getItem('thread-intro')==='1'}catch(e){}var slow=false;try{var c=navigator.connection;slow=!!(c&&(c.saveData||/2g|3g/.test(c.effectiveType||'')))||(window.performance&&performance.now()>800)}catch(e){}if(!rm&&!seen&&!slow&&location.pathname==='/'&&!location.hash){d.classList.add('intro')}}catch(e){}})();`;

export const THEME_STORAGE_KEY = 'theme';
export const INTRO_SESSION_KEY = 'thread-intro';
