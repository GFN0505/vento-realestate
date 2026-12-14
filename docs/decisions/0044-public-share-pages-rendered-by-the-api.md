# 0044 · Public share pages: hashed and sealed tokens, rendered by the API without JavaScript

- **Date:** 2026-12-08
- **Status:** accepted (owner, 8 Dec 2026; Sales slice 3 plan, question 3); built in Sales slice 3 PR 2 (`apps/api/src/public/`)
- **Amended by:** [0046](0046-the-application-form-is-an-api-page-improved-by-one-script.md) for the application form only (it takes input, so one small script improves it).

## Context
The availability and price sheet (Sales slice 3) is the first page anyone can open without
signing in; the buyer application form (slice 4) is the second. The spec asks for a revocable,
unguessable link, `noindex`, no cookies, no analytics, no caching, nothing personal, rate limits
checked before the database, under 100 KB of JavaScript on 3G, and the organization resolved only
from the token. The web app is an SPA with a session cookie and a Home budget of 199.8 KB; every
oRPC procedure except a short public list runs behind the organization guard (0013). Staff must be
able to copy the link again later, and the PDF prints it as a QR code.

## Decision
- **Served by the API, not the SPA**, under `/p/<token>` (HTML), `/p/<token>/pdf` and
  `/p/<token>/logo`, mounted before the session middleware. Same origin (0009): the reverse proxy
  and Vite route `/p/*` to the API.
- **Plain server-rendered HTML with no JavaScript:** Hono's escaping `html` template, inline CSS
  under a nonce CSP, system fonts, light only. Headers on every response: `X-Robots-Tag: noindex,
  nofollow`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, strict CSP,
  `X-Content-Type-Options: nosniff`; no cookies.
- **Tokens:** 128 random bits, base64url. Looked up by SHA-256 hash (unique index), with no
  organization filter until the row is found; the organization then comes from the row. For
  links staff must see again (the price sheet), the token is also **sealed** with the
  organization's data key (0041), bound by additional data to the link's id; single-use links
  (slice 4) store the hash only.
- **Order of checks:** token shape → rate limits per IP and per token hash (in memory, product
  configuration) → one indexed read → live checks (link on, project and company live, feature
  available) → render. Every failure is the same 404 page.
- **Only a read model's whitelisted fields reach the page**, and a test searches the output for
  seeded personal data. Request logs redact the token.
- **Expensive renders (PDFs) are capped** per instance by a semaphore.

## Consequences
- Zero JavaScript and no SPA code on the public surface; Home's budget is untouched.
- A second rendering of the same content (HTML) beside the PDF; both read one model, and the staff
  preview is that HTML in a sandboxed iframe, so there are two renderers, not three.
- The reverse proxy gains a route; the rate limiter must move to shared storage before a second
  API instance.
- Losing the KEK (0041) makes sealed tokens unreadable: the links still work (hash lookup), but
  staff must create a new one to copy it.

## Alternatives considered
- A public route in the SPA with a public oRPC procedure: loads the app's JavaScript and shell
  on 3G and widens the public procedure list.
- Store the token in plain text: simplest, but a database read or backup yields every live link.
- HMAC-derived tokens from a server secret: no ciphertext, but one more secret to rotate, and
  rotating it kills every link at once.
- Signed, expiring URLs: the spec wants a stable, revocable link per project.
