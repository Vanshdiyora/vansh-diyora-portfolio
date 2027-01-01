# Vansh Diyora — The Living Thread

This is the personal portfolio of Vansh Diyora, Software Engineer.

**The Living Thread** is the main visual feature. It is one continuous, glowing thread drawn on a
single Canvas 2D layer behind the page, with verlet/spring physics. On the first visit it draws itself
in as the real assets load, gets plucked like a guitar string, and then forms the outline of the name
in the hero. As you scroll it keeps changing shape: a Lissajous symbol in *About*, a chain of knots in
*Skills*, a rail the project cards hang from, timelines with cinching markers, an envelope around the
contact form that folds and flies off when a message is sent, and a signature in the footer. Visitors
can push, grab and pluck it. It never covers text and never blocks clicks or scrolling.

## Stack

| | Version |
|---|---|
| Next.js (App Router, Turbopack) | 16.5.3 |
| React / React DOM | 19.3.1 |
| TypeScript (strict) | 5.9.3 |
| Tailwind CSS (CSS-first `@theme`, `@tailwindcss/postcss`) | 4.3.5 |
| GSAP + ScrollTrigger / `@gsap/react` | 3.15.1 / 2.1.2 |
| Resend (contact email) | 6.51.2 |
| zod | 4.6.7 |
| ESLint / `eslint-config-next` | ^9.39 / 16.5.3 |
| Playwright (`@playwright/test`) | 1.66.1 |
| Node.js | `>= 20.9.0` (`engines` in `package.json`) |

The site has no 3D library, no smooth-scroll library and no UI kit. The thread is hand-written
Canvas 2D. Fonts (Fraunces and Instrument Sans, both variable and OFL-licensed) are self-hosted from
`app/fonts/` with `next/font/local`.

---

## 1. Local setup

```bash
# Node 20.9 or newer
npm install
cp .env.example .env.local   # optional for local work; see "Environment variables"
npm run dev                  # http://localhost:3000
```

| Script | What it does |
|---|---|
| `npm run dev` | `next dev` (Turbopack) |
| `npm run build` | `next build`: production build (static pages, OG images, sitemap) |
| `npm run start` | `next start`: serves the production build |
| `npm run lint` | `eslint .` (Next 16 removed `next lint`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run test:e2e` | `playwright test`. **The repo has no `playwright.config.ts` and no test files yet**, so add them before you rely on this script. Run `npx playwright install` once to get the browsers. |

Next 16 notes: `params` and `searchParams` are Promises (`const { slug } = await params`). The docs
that match the installed version live in `node_modules/next/dist/docs/`.

## 2. Environment variables

Copy `.env.example` to `.env.local` for development. In production, set the same variables in the
hosting dashboard.

| Variable | Required | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Recommended in production | Absolute public URL, with no trailing slash (e.g. `https://example.com`). Used for `metadataBase`, canonical URLs, `sitemap.xml`, `robots.txt`, JSON-LD and Open Graph URLs, and the site host named in contact emails. If it is not set, `lib/site.ts` tries `VERCEL_PROJECT_PRODUCTION_URL`, then `VERCEL_URL`, then `http://localhost:3000`. Because it is a `NEXT_PUBLIC_` variable, its value is fixed when you build, so **redeploy after changing it**. A production build without any of these prints a warning; set `REQUIRE_SITE_URL=1` in your deploy pipeline to make it fail instead. |
| `RESEND_API_KEY` | **Yes, in production** | API key for [Resend](https://resend.com), used by `POST /api/contact`. If it is missing in **development**, the form reports success and the server prints a one-line notice (the message content is never logged). If it is missing in **production**, the form shows an error state with a `mailto:` fallback, so no message is lost silently. |
| `CONTACT_TO_EMAIL` | No | Where messages are delivered. Defaults to `profile.email` in `content/profile.ts`. |
| `CONTACT_FROM_EMAIL` | Yes, in practice, in production | The sender, e.g. `Portfolio <hello@your-domain.com>`. It **must be an address on a domain you have verified in Resend** (Resend → Domains → add the domain, then add the DNS records it gives you: SPF/DKIM, plus DMARC if you want it). Without it, the default is Resend's shared test sender `onboarding@resend.dev`, and Resend only delivers mail from that sender to the address that owns the Resend account. |

How the contact pipeline works (`app/api/contact/route.ts`, `lib/contact/*`):
1. Same-origin check.
2. Flood limit: 30 requests per 10 minutes per IP, checked before the body is read.
3. 16 KB body cap, then the payload shape is checked with **zod** (`lib/contact/schema.ts`, server
   only): unknown keys are dropped and every field is coerced to a string.
4. Spam checks: a honeypot field, plus any submission sent less than 3 s after render. JSON requests
   (the enhanced form) must carry that render time; a JSON post without it is treated as a bot.
   All of these get a fake success response and nothing is sent. No-JS form posts cannot carry a
   timestamp (the home page is static), so they rely on the honeypot, validation and rate limits.
5. Validation: name 2–80 chars, message 20–4000 chars, at most 3 links. These rules live in the
   dependency-free `lib/contact/validate.ts`, which the client form shares.
6. Rate limit: 5 accepted submissions per 10 minutes per IP, counted only after validation passes
   (so fixing a few invalid no-JS posts never locks a visitor out). Both limits live in memory, so
   they are best-effort on serverless. If you need a hard limit, swap in Redis/Upstash behind the
   same `check()` interface. The client IP comes from `x-vercel-forwarded-for`, then `x-real-ip`,
   then the **right-most** `X-Forwarded-For` hop (the left-most one is whatever the client wrote).
   On a self-hosted server put a reverse proxy in front that sets `x-real-ip`.
7. A **plain-text** email is sent with `Reply-To` set to the visitor's address.

The form also works without JavaScript: it posts normally and redirects to `/contact/sent` or
`/contact/error`.

## 3. Deploy to Vercel

1. Push the repository to GitHub, GitLab or Bitbucket.
2. In Vercel, choose **Add New… → Project → Import** for the repo. The framework preset is detected
   as **Next.js**. Keep the defaults: build `next build`, install `npm install`, output `.next`.
3. Under **Settings → General → Node.js Version**, pick 20.x or newer (22.x is fine).
4. Under **Settings → Environment Variables**, add these for the *Production* environment (and
   *Preview* if you like):
   - `RESEND_API_KEY`
   - `CONTACT_FROM_EMAIL`: an address on your Resend-verified domain
   - `CONTACT_TO_EMAIL`: optional
   - `NEXT_PUBLIC_SITE_URL`: your final URL, e.g. `https://your-domain.com`
5. Deploy.
6. **Custom domain:** go to **Settings → Domains → Add**, enter your domain, and create the DNS
   records Vercel shows (an `A` record for the apex domain, a `CNAME` for `www`). Choose one domain as
   the primary and redirect the other to it.
7. Set `NEXT_PUBLIC_SITE_URL` to exactly that primary domain, with `https://` and no trailing slash,
   then **redeploy** so canonical URLs, the sitemap and Open Graph URLs use it.
8. In Resend, verify the same domain (or a subdomain such as `mail.your-domain.com`) and use an
   address on it for `CONTACT_FROM_EMAIL`.
9. Check the live site: `/sitemap.xml`, `/robots.txt`, a project page, and a real contact-form
   submission.

`next.config.ts` already sets security headers (`nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`,
`Permissions-Policy`), turns off `X-Powered-By`, serves AVIF/WebP images, and caches `/resume/*` for
one day.

---

## 4. How to add a project

All project data lives in **`content/projects.ts`**, typed by `Project` in `content/types.ts`. Optional
fields are *hidden* by the UI when they are missing, so leave a field out rather than writing a
placeholder.

### Steps

1. Pick a **slug**: lowercase, hyphenated and unique. It becomes `/projects/<slug>`.
2. *(Optional)* Put images in `content/images/<slug>/`. Create the folder; it does not exist yet.
   Import them **statically** at the top of `content/projects.ts`.
3. Add an object to the `projects` array. The array ends with `satisfies Project[]`, so TypeScript
   reports missing or misspelled fields.
4. Run `npm run typecheck`, then `npm run dev`, and look at the card, the modal and `/projects/<slug>`.

### Complete example

```ts
// content/projects.ts
import type { Project } from './types';
import myCover from './images/my-project/cover.png';     // static import: width/height + blur are automatic
import myShot1 from './images/my-project/screen-1.png';

export const projects = [
  // …existing projects…
  {
    // ── required ───────────────────────────────────────────────
    slug: 'my-project',                 // → /projects/my-project
    title: 'My Project',
    year: 2026,                         // sorting: featured first, then newest year, then title
    summary: 'One line used on the card, in meta descriptions and in the Open Graph image.',
    built: [                            // "What I built", one bullet per item
      'First thing you built.',
      'Second thing you built.',
    ],
    tech: ['Python', 'FastAPI', 'PostgreSQL'], // drives the filter chips automatically
    featured: false,                    // true = listed before non-featured projects

    // ── optional: each one is hidden when you leave it out ────
    problem: 'The problem this project addresses.',            // "The problem"
    result: 'The measured outcome / impact.',                  // "The result"
    role: 'Solo developer',                                    // "Role" fact in the case-study header
    details: [                                                 // structured breakdowns
      // A heading that contains stage/step/phase/workflow/pipeline/sequence
      // is drawn as a numbered sequence; other headings are drawn as a list.
      { heading: 'Pipeline stages', items: ['Ingest', 'Enrich', 'Index'] },
      { heading: 'Capabilities', items: ['Hybrid retrieval', 'Reranking'] },
    ],
    cover: { src: myCover, alt: 'Dashboard showing …' },       // card + case-study hero image
    gallery: [
      { src: myShot1, alt: 'Search results page with …' },
      // A /public path also works, but then width and height are REQUIRED
      // (and blurDataURL is optional):
      // { src: '/projects/my-project/diagram.png', alt: '…', width: 1600, height: 900 },
    ],
    video: {                                                   // e.g. an MP4 placed in /public
      src: '/projects/my-project/demo.mp4',
      poster: '/projects/my-project/demo-poster.jpg',
      caption: 'Short description of what the video shows.',
    },
    links: {
      live: 'https://…',               // "Live site"
      github: 'https://github.com/…',  // "Source on GitHub"
    },
  },
] satisfies Project[];
```

### Images and blur placeholders

- **Static imports (recommended)**, e.g. `import cover from './images/<slug>/cover.png'`. At build time
  Next.js reads the image's width and height and creates a tiny `blurDataURL`. The card and the case
  study pass it to `next/image` as `placeholder="blur"` without any extra work from you. This works
  for PNG, JPEG, WebP and AVIF. (It does not work for SVG or animated GIF; those fall back to
  `placeholder="empty"`.)
- **String paths** (files in `public/`) must include `width` and `height`. If they are missing, the
  case study skips that image. You can add your own `blurDataURL` (a tiny base64 image). Without one,
  no blur is shown.
- Always write a meaningful `alt` that describes what the screenshot shows.
- Use a wide cover image of at least 1600 px. The card crops it with `object-cover`.

### What is generated automatically

When you add an entry, all of these appear without further work:
- A **card** in the Projects section, hung from the thread rail. Cards swing gently as you scroll.
- **Filter chips**: the union of every project's `tech`, ordered by how often each appears. The chips
  only show when there is more than one technology, and only with JavaScript.
- A **case-study page** at `/projects/<slug>`, statically generated through `generateStaticParams`
  with `dynamicParams = false`.
- An **in-page modal**: clicking a card on the home page opens the case study in an intercepted
  route (`app/@modal/(.)projects/[slug]`). The URL is still shareable.
- **Previous / next links** between case studies.
- A **sitemap entry** (`app/sitemap.ts`), which includes the cover and gallery image URLs.
- **Open Graph and Twitter images** (`app/projects/[slug]/opengraph-image.tsx`, `twitter-image.tsx`),
  rendered from the title. They do not use the cover image.
- **Metadata and JSON-LD** for the page (`lib/seo.ts`).

## 5. Editing profile content

Everything personal is in **`content/profile.ts`**, typed by `Profile` in `content/types.ts`. Every
section reads from it through `lib/content.ts`, so you never edit copy inside components. Empty arrays
and `null` / missing optional fields hide the related UI. For example, the whole *Education* section
disappears if education, certifications and competitive profiles are all empty.

| Field | Where it shows |
|---|---|
| `name`, `initials`, `role`, `focus`, `tagline` | Hero, `<title>`, metadata, OG images, header monogram and web-manifest `short_name` (`initials`; the favicon `app/icon.svg` is a hand-drawn static "VD", so edit it separately if initials change) |
| `about[]` | About section; each array item is one paragraph, and the first is styled as the lede |
| `location`, `email`, `links.github`, `links.linkedin` | Hero, About facts, Contact, Footer, JSON-LD |
| `links.other[]` | Only JSON-LD `sameAs` at the moment; nothing visible |
| `skills[]` | Skills section: one knot tile per group |
| `experience[]` | Experience timeline (`start`/`end` as `'YYYY-MM'`; `end: null` shows "Present") |
| `education[]`, `certifications[]`, `competitive[]` | Education section. `url` on a certification or competitive profile turns it into a link |

### Swap the resume PDF

1. Put the new PDF at `public/resume/<File-Name>.pdf`. To keep the URL, replace
   `public/resume/Vansh-Diyora-Resume.pdf` instead.
2. If the name changed, update `resume.href` (`'/resume/<File-Name>.pdf'`) and `resume.fileName`
   (the name the browser saves it as) in `content/profile.ts`.
3. Set `resume: null` to hide every resume link (hero, mobile nav, footer).

`/resume/*` is cached for 24 h (`next.config.ts`). If you replace a file at the same URL, visitors may
keep seeing the old one for up to a day, so rename the file when you need the change to show at once.

### Add a photo

```ts
// content/profile.ts
import portrait from './images/profile/portrait.jpg';
// …
photo: { src: portrait, alt: 'Portrait of Vansh Diyora' },
```

> **Heads-up:** right now `profile.photo` is only used as the `image` of the Person JSON-LD (structured
> data for search engines). **No component shows it on the page.** The square slot in *About* is where
> the thread draws its Lissajous symbol. A visible portrait would need a small change to
> `components/sections/About.tsx`, for example beside the facts list, kept away from the
> `[data-thread="about-symbol"]` slot.

---

## 6. Thread architecture

```
lib/thread/types.ts            contract: Path, ShapeFn, FrameContext, Station, StationFactory, ThreadEngineAPI
lib/thread/geometry.ts         rectOf (document-space rect), resample, lerpPaths, clamp, easings…
lib/thread/engine.ts           createThreadEngine(): rAF loop, sleep/wake, morphs, overrides, draw range, events
lib/thread/engine/physics.ts   verlet integration (1/120 s substeps), springs to targets, neighbour constraints, DEFAULT_PHYSICS
lib/thread/engine/targets.ts   scene/override ShapeFns + timed morphs between them
lib/thread/engine/render.ts    Canvas 2D glow + core passes, DPR cap per quality level, draw range, break gap
lib/thread/engine/input.ts     mouse repel, grab & pluck, touch flick (passive listeners only)
lib/thread/engine/vibration.ts decaying standing-wave "pluck"
lib/thread/engine/perf.ts      adaptive quality (0 full · 1 DPR≤1.5 · 2 DPR 1 + fewer constraint iterations)
lib/thread/shapes/*.ts         pure document-space shape builders: textOutline, lissajous, knotChain,
                               hangingRail, timeline, envelope, signature, snapped, line/wave/rectBorder
components/thread/ThreadRoot.tsx       mounts the thread layer + canvas, creates engine + director, colours from CSS vars
components/thread/director.ts          orders stations by document position; one scrubbed ScrollTrigger per neighbour pair blends shapes + physics
components/thread/IntroController.tsx  first-visit loader → pluck → flow into the hero name (5 s fail-safe)
components/thread/RevealController.tsx `[data-reveal]` fade/rise-in on scroll
components/thread/ThreadStation.tsx    <ThreadStation kind="…"/> dispatcher: registers the factory for its [data-station] ancestor
components/thread/stations/<kind>.ts   one factory per section (below)
components/thread/colors.ts            reads --thread-core / --thread-glow / --thread-glow-strength / --thread-additive
```

The stations are in `components/thread/stations/`:

| Station | Shape |
|---|---|
| `hero.ts` | Outline of the `<h1 data-thread="name">` letters. Crisp and elastic, so it can be plucked. |
| `about.ts` | Lissajous figure in `[data-thread="about-symbol"]`. The `via` shape "unravels" the name into a loose wave first. |
| `skills.ts` | Knot chain through each `[data-thread="knot"]`. A knot loosens or tightens on the `skills:knot` event. |
| `projects.ts` | Hanging rail through the card pivots (vertical or horizontal). Cards swing on scroll velocity. Rebuilds on `layout:change`. |
| `experience.ts` / `education.ts` | Timeline down the left rail. Each `[data-thread="marker"]` cinches as it enters view (`timeline-common.ts`). |
| `contact.ts` | Envelope around the form. The flap opens on entry. On `contact:sent` it folds, flies off, and becomes the footer signature. |
| `footer.ts` | Signature in `[data-thread="signature"]` (`signature-common.ts`). |
| `snapped.ts` | The 404 page: a thread snapped in two, swaying (`engine.setBreak`). |
| `case-study.ts` | A frame around `[data-thread="case-frame"]`, then down the left gutter of the article. |

Rules that apply to every station:
- All geometry is in **document space** (CSS px plus scroll).
- `build(n)` reads the DOM and caches `resample()`d `Float32Array`s.
- `shape(ctx, out)` runs every frame and must not allocate.
- GSAP comes only from `@/lib/gsap`.
- `dispose()` kills every tween, trigger and listener.
- Call `engine.wake()` whenever internal state changes.

### Tuning the physics

`PhysicsParams` (all values 0..1):
- `stiffness`: the pull towards the target. Higher is snappier.
- `damping`: how much velocity is kept. Lower is calmer.
- `tension`: how strongly each point is held to its neighbours.

- Global defaults are `{ stiffness: 0.12, damping: 0.86, tension: 0.5 }`. They are defined in
  `lib/thread/engine/physics.ts` (`DEFAULT_PHYSICS`) **and** mirrored in `components/thread/director.ts`,
  so change both.
- Per-station values are set in each station's `physics` field. The director blends them along with
  the shapes during scroll transitions:

  | Station | Values |
  |---|---|
  | hero | `0.14 / 0.85` |
  | skills | `0.15 / 0.85` |
  | projects | `0.10 / 0.88` |
  | contact | `0.14 / 0.84` |
  | snapped | `0.10 / 0.87 / 0.5` |

- Other settings:
  - **Interaction:** `GRAB_RADIUS` and the touch constants in `engine/input.ts`.
  - **Sleep threshold:** `SETTLE_*` in `engine.ts`.
  - **Point count:** `defaultPointCount()` uses 320 points below 1280 px and 480 otherwise. Fewer
    points make the tight shapes (skills knots, hero letters) visibly lumpy.
  - **Transition window:** `TRANSITION_*_VH` in `director.ts`.
- **Colours** come from the CSS variables in `app/globals.css`, set separately for dark and light.

### Adding a new station

1. Add the kind to the `StationKind` union in `lib/thread/types.ts`.
2. Create `components/thread/stations/<kind>.ts` that exports
   `export const <camelKind>Station: StationFactory = (el, { engine, invalidate }) => ({ id, build, shape, via?, physics?, dispose? })`.
   Build the geometry from `@/lib/thread/shapes`, or add a new pure builder there.
3. Register it in `components/thread/stations/index.ts` (`STATION_FACTORIES`).
4. In the section's markup, use `<section id="…" data-station="<kind>" aria-labelledby="…">`, with
   `<ThreadStation kind="<kind>" />` as a **direct child**. Add `aria-hidden="true"` anchor elements
   (`data-thread="…"`) for any geometry the station reads.
5. If the station changes the DOM layout, emit `layout:change` (from `@/lib/events`) or call
   `invalidate()` so every station rebuilds.

## 7. Accessibility, reduced motion and performance

**Accessibility**
- All content is semantic, server-rendered HTML and readable without JavaScript.
- The canvas is `aria-hidden` and `pointer-events: none`, drawn **behind** text. It sits in a
  clipped, document-tall layer and scrolls with the page (the engine moves it with a transform to
  cover the viewport on each drawn frame), so the thread never lags the text during fast scrolling.
  The thread can only be grabbed when the press starts on empty space: links, buttons, form fields,
  cards and dialogs never grab it.
- There is a skip link, a visible `:focus-visible` outline, full keyboard support, focus-trapped
  modal and mobile nav, and touch targets of at least 44 px.
- The name in the `<h1>` is real text, so screen readers read it normally.
- Dark and light themes default to the OS setting. The choice is saved in `localStorage.theme` and
  applied before paint.

**`prefers-reduced-motion: reduce`**
- The thread is static: positions equal the targets, with no physics, morphs, vibration or pointer
  interaction. Frames are rendered only on demand.
- Stations jump to their end states. Knots, markers and the envelope flap don't tween, and the
  project cards don't swing.
- There is no intro loader; the content is visible immediately.
- `[data-reveal]` is limited to simple opacity fades.

**Performance**
- There is one canvas, with the device pixel ratio capped at 2. Adaptive quality lowers the DPR and
  the number of render passes on slow frames.
- The engine **sleeps when the thread has settled** and pauses while the tab is hidden.
- `shape()` functions don't allocate. Their geometry is cached in `build()` and rebuilt (debounced)
  on resize, font load and `layout:change` only. Mobile browser-bar height changes do not trigger a
  rebuild.
- HTML animation uses only `transform` and `opacity`. Scrolling is native, with no scroll-jacking and
  no `preventDefault` on wheel/touch.
- Fonts are self-hosted, and only the upright display face and the sans are preloaded. Images go
  through `next/image` (AVIF/WebP) with blur placeholders. Project pages and OG images are generated
  statically.

---

## 8. Missing details to fill in

The site never invents facts. Each item below is currently **hidden** on the site and appears once you
add it to the content files.

- [ ] **Photo**: `profile.photo` is `null`. Even after you set it, it is only used in JSON-LD until a
      component renders it (see *Add a photo*).
- [ ] **Project links**: neither project has `links.live` or `links.github`, so there are no
      "Live site" or "Source on GitHub" links.
- [ ] **Project images**: there is no `cover`, `gallery` or `video`. Cards are typographic only and
      case studies have no hero image.
- [ ] **Project `role`, `problem` and `result`**: missing for both projects, so the "Role" fact,
      "The problem" and "The result" are hidden.
- [ ] **`RESEND_API_KEY` and a verified sender** (`CONTACT_FROM_EMAIL` on a Resend-verified domain):
      without these the production contact form shows the email fallback instead of sending.
- [ ] **Production domain**: set `NEXT_PUBLIC_SITE_URL`; `.env.example` still holds the placeholder
      `https://your-domain.com`.
- [ ] **Certification verification links**: no certification has a `url`, so AZ-204, DP-700 and
      DP-600 are not linked to their Microsoft Learn credentials.
- [ ] **Competitive-programming profile links**: LeetCode and Codeforces have no `url`.
- [ ] **LeetCode rank title**: the optional `title` is not set; Codeforces shows "Pupil".
- [ ] **`links.other`**: not set. Even when set, it only feeds JSON-LD `sameAs` and is not shown on
      the page.
- [ ] **End-to-end tests**: `npm run test:e2e` exists, but the repo has no Playwright config or tests.
- [ ] **Rate limiting** is in-memory (best-effort on serverless). Consider Upstash/Redis if the form
      attracts abuse.
