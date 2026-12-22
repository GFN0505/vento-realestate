# 0046 · The application form is an API page that works without JavaScript, improved by one small script

- **Date:** 2026-12-14
- **Status:** accepted (owner, 14 Dec 2026, Sales slice 4 plan question 1); amends 0044 for this page only. **Built** (slice 4 PR 2, 14 Dec 2026): `apps/api/src/public/application.routes.ts`, `application-html.ts`, `apps/web/src/apply/` built by `vite.apply.config.ts` (9.6 KB gzipped, checked by `pnpm bundle:check`).

## Context
The buyer application form (Sales slice 4) is the second public page. Unlike the price sheet it
takes input: seven steps, an ID number, and a photo of the ID that must lose its camera metadata
before it is stored. It must work on a phone at 375 px over 3G, keep nothing in the browser, set
no cookies, and never be indexed. 0044 serves public pages from the API as HTML with no
JavaScript; re-encoding a photo on the phone and validating as people type need a script. Many
Nigerian phones still browse with Opera Mini, which runs little or no page JavaScript.

## Decision
- The form is served by the API under `/apply/<token>` with 0044's rules (hash lookup, limits
  before the database, the same headers, no cookies, identical dead-link pages), mounted before
  Better Auth.
- It is a real HTML form that works with no JavaScript: one page of sections, submitted as
  `multipart/form-data` to the same address; the server validates with the shared schema and
  re-renders errors, keeping everything but the ID number and the files.
- One script, `/apply.js`, is built by the web app (`vite.apply.config.ts`, like `sw.js`) from
  plain TypeScript: steps, validation on blur with the same pure functions as the server,
  re-encoding photos with the existing `prepare-photo.ts`, upload progress and retry. At most
  12 KB gzip; no React, no zod; allowed by `script-src 'self'` only.
- The server never trusts the script: it sniffs every file, strips JPEG metadata itself, and
  validates every field again.
- Personal prefill (name, phone) is fetched by the script and never placed in the HTML, so link
  previews (WhatsApp, Facebook) never receive it.

## Consequences
- The form works for everyone; the script only makes it nicer. Home's budget is untouched.
- A second public renderer beside the price sheet; both share `public/page-frame.ts`.
- File bytes travel through the API in the submit (up to 2 × 10 MB), not straight to the bucket
  as 0025 does for members: a body limit, a 4-submit semaphore and the rate limits bound memory.
- The reverse proxy routes `/apply/*` to the API and serves `/apply.js` from the web host.
- Any future public form (the buyer portal's forms excepted) follows this pattern.

## Alternatives considered
- A public route in the SPA with public oRPC procedures (as invitations): loads ~190 KB and the
  service worker on 3G, puts the session-aware app in front of strangers, and widens the public
  procedure list.
- Zero JavaScript (0044 as is): no on-phone photo re-encoding, no validation until submit, and a
  10-step round trip per error.
- Direct multipart uploads to the bucket from the public page: needs token-gated signing
  procedures and still needs JavaScript; the files are small once re-encoded.
