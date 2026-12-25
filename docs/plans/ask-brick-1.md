# Plan: Ask, brick 1 (ask about your business)

- **Status:** accepted for build (24 Dec 2026). Inputs approved by the owner 24 Dec: [spec](../specs/ask-vento.md), [decision 0069](../decisions/0069-ask-reads-through-page-services-with-grouped-strict-tools.md), journey J-AI-03 (rewritten here).
- **One PR.** The brick ships as one PR, built in three lanes with no shared files: A backend, B ai, C frontend. A goes first, then B and C side by side, then tests, review and docs.
- **Flag:** `ai.ask` is already in `packages/shared/src/features/catalog.ts` (`ai('Ask')`, add-on `ai`, stage `internal`). No catalog change. Vento switches it on per organization (release override plus feature override or the AI add-on, decision 0016). Internal organizations (the seed) have it.
- **Migrations:** latest on main is `0091_ledger_source_guards`. Take the next three free numbers at build time and renumber if another brick lands first: `N_ai_permission_module` (custom), `N+1_ask` (generated), `N+2_ask_guards` (custom).
- **New decision:** 0070 (accepted 25 Dec 2026): AI is a permission module whose only action is View (§10).
- **Boards:** AskVento, AskVentoDark, AskVentoMobile, AskVentoMobileDark (SCREENS *Ask answers*). Departures in §6.

## Settled at plan time (coordinator, following the approved spec)
1. **Due soon.** The spec's "due in the next 30 days" has no page; Buyers who owe shows this week. Brick 1 answers "due this week" from that page's own read (`owedSummary`), so the figure matches a page; 30 days arrives when a page shows it. Logged in CHANGES.
2. **Unlimited.** The console offers a number for `ask_questions_per_day`, not "unlimited"; internal organizations are unlimited.
3. **Help-miss log** keeps the query with digits, emails and phones stripped, at most 60 characters.
4. **Finance parts.** Cash, You owe and Taxes due next aren't built on Finance overview, so brick 1 has `owed_to_you` and `this_month_vs_last` only; asked about cash, Ask says it isn't in Vento Real Estate yet. Parts are added when `OVERVIEW_TILES` gains them.
5. **Support details** come only from `ASK_VENTO_SUPPORT_*` (empty by default), as the spec says; with none set, "Contact the Vento Real Estate team."
6. **Help article** lives at `docs/help/ai/ask-about-your-business.md`.

## 1. Summary
Olumide (MD), on his phone between meetings, opens ⌘K, types "How much is overdue in Parkview?" and presses **Tab**. The Ask panel shows "Working it out…", then "₦186,400,000 is overdue across 14 sales in Parkview…", the line "Based on 14 sales you have access to." and a link **Overdue buyers · Parkview**.

Brick 1 ships the `ai` permission module, the `ask_questions_per_day` limit, two tables, `ask.ask` and `ask.conversation`, a model interface (Anthropic SDK + scripted mock), 8 strict tools calling the pages' own reads, a help-article index, the panel (⌘K, top bar, phone menu) and a 90-day sweep of question text. Tool calls run inside a **read-only transaction**, so Ask can't write even if a read function ever does.

## 2. Domain model
- **Ask conversation:** one member, one organization, 1–10 questions. The 11th gets "Start a new conversation to keep asking."
- **Ask question:**
```
(reserve, counted) ──model + tools──▶ answered   (kind answered | unclear)                    counts
        │                       └──▶ refused    (kind cannot_change | not_available | no_help)  counts
        ├──error / 429 / 5xx / refusal / 25 s timeout / invalid output──▶ failed   (doesn't count)
        └──no outcome after 5 min (crash)──sweep──▶ failed
day 90: question text + stored answer erased (question_erased_at); outcome, model, tokens, timing stay
```
- **Invariants:** at most `limit` counted questions per organization per Lagos day (answered, refused, or reserved in the last 5 minutes), checked under an advisory lock per organization. Position unique, 1–10. Limit-hit questions aren't stored and never call the model.
- Organization-scoped, not entity-owned; personal to the member; nobody else reads them, Vento staff included. No audit rows (metering, not a change).

## 3. Database (lane A)
`apps/api/src/db/schema/ask.ts`, re-exported from `index.ts`.
- Enums `ask_outcome` (answered, refused, failed), `ask_answer_kind` (answered, cannot_change, unclear, not_available, no_help), `ask_failure` (timeout, rate_limited, api_error, refusal, invalid_output, no_model).
- **`ask_conversations`:** id, organization_id, member_id (composite FK), question_count smallint default 0 check 0–10, last_asked_at, timestamps; unique (organization_id, id); index (organization_id, member_id, last_asked_at desc).
- **`ask_questions`:** id, organization_id, conversation_id and member_id (composite FKs), position smallint check 1–10; question text NULL (≤ 500), question_erased_at, answer jsonb NULL (the stored reply minus hrefs, to rebuild history and the panel), page_key; kind, outcome (null = in progress), failure; model, input/output/cache_read/cache_write tokens (int default 0), rounds, tool_calls, duration_ms, answered_at, timestamps. Unique (conversation_id, position); index (organization_id, created_at); partial index (created_at) where question_erased_at is null. Checks: `outcome = 'failed' ⇔ failure is not null`; `question is not null or question_erased_at is not null`.
- `N_ai_permission_module` copies 0088: `ALTER TYPE permission_module ADD VALUE IF NOT EXISTS 'ai' BEFORE 'settings'`, then COMMIT/BEGIN.
- `N+2_ask_guards` copies 0090's backfill: grants `('ai','view')` to system roles owner, admin, project_manager, finance in every organization, bumps `roles.version`, writes `role.updated` audit rows (actor System, `metadata.migration`). Test `apps/api/src/db/ask-permission.migration.test.ts` (as `ledger-guards.backfill.test.ts`). New organizations get it from `DEFAULT_ROLES`.

## 4. Contract (lane A, `packages/shared/src/ask/`)
- `catalog.ts`: `ASK_MAX_QUESTIONS = 10`, `ASK_QUESTION_MAX = 500`; `ASK_PAGE_KEYS` (home, finance, buyers_who_owe, receipts, sales, units, subscriptions, subscription, overdue, applications, projects, project, land, parcel, approvals, other); answer kinds (the five) plus reply-only `limit_reached`, `conversation_full`, `unavailable`.
- `links.ts`: `ASK_LINKS: Record<AskLinkKey, { label, path, search: readonly string[], feature, permission }>`:

  | Key | Path | Search |
  |---|---|---|
  | finance_overview | /finance | entity |
  | buyers_who_owe | /finance/buyers-who-owe | entity, project |
  | receipts | /finance/receipts | — |
  | overdue_buyers | /sales/overdue | entity, project, bucket, segment |
  | units | /sales/units | project |
  | subscriptions | /sales/subscriptions | project, chip |
  | applications | /sales/applications | — |
  | projects | /projects | — |
  | project | /projects/$projectId | tab |
  | purchase_orders | /purchase-orders | project |
  | land | /land | entity |
  | approvals | /approvals | tab |

  Plus help targets as needed. Exact search names are fixed against each route's `validateSearch`.
- `schema.ts`: `askInput = { question (trim, 1..500), conversationId?, page: { key, recordId?, entityId?, projectId? } }`; `askLink = { key, label, href }`; `askReply = { kind, answer, basis: string|null, suggestions: string[] ≤3, links ≤3 }`; `askTurn = { id, position, askedAt, question|null, reply|null }`; `askOutput = { conversationId, turn, full }`; `conversationInput = { conversationId? }`; `conversationOutput = { conversation: { id, turns, full } | null, examples: string[5] }`.
- `contract.ts`: `forFeature('ai.ask')`; `ask.ask` and `ask.conversation`; registered as `ask` in `packages/shared/src/contract.ts`.
- **Errors:** feature off → NOT_FOUND; no AI View → FORBIDDEN; another member's or organization's conversation → NOT_FOUND; over 12 a minute per user → TOO_MANY_REQUESTS. Limit, full conversation and model failure are replies (`reply.kind`) with the spec's fixed copy, so the panel renders one shape.
- **Limit:** `ask_questions_per_day` in `LIMIT_KEYS` (not count limits), `planLimits` entry, `ASK_DEFAULT_DAILY_QUESTIONS = 40` (product default). Read with `ctx.features.limit('ask_questions_per_day')`: null on a non-internal organization means 40; internal means unlimited. Every `Record<LimitKey, …>` gets an entry (`platform/limit-words.ts` "questions a day", `operations/describe.ts`, console forms).
- **Permission:** `'ai'` before `'settings'` in `PERMISSION_MODULES`, label "AI"; `MODULE_ACTIONS = { ai: ['view'] }` refused elsewhere ("AI only has Ask"); `default-roles.ts`: view for owner, admin, project_manager, finance; none for the rest.

## 5. Permissions
| Procedure | Feature | Permission | Scope |
|---|---|---|---|
| ask.ask | ai.ask | AI view | Own conversations. Each tool part re-checks its own feature and permission; company and project limits apply through each service's scope (decisions 0014, 0030). Inputs only narrow. |
| ask.conversation | ai.ask | AI view | Own member |
| CLI `ask sweep` | — | scheduled or super-admin | Platform-wide; never reads question text out |

## 6. UI (lane C)
- **Panel** (lazy): right sheet ~480 px on desktop, full screen on phones. Header "Ask" + AI marker, **New conversation**, Close. Turns: question → "Working it out…" (`aria-live=polite`) → answer, basis, suggestions, up to 3 links (a link closes the panel on phones). Composer "Ask about your business", Enter sends, Shift+Enter new line, 500 max with a counter from 400. Footer "Ask can be wrong. Check the page before you act." States: empty (spec line + 5 examples, tap sends), limit, full (offers New conversation), unavailable, offline ("You're offline. Ask needs a connection."), query error with retry.
- **Entry points:** ⌘K: with the feature and AI view, **Tab** on a non-empty search opens Ask with the question sent; a last row "Ask “…”" with the AI marker; hint "Tab to ask". Top bar: **Ask** button with the AI marker. Phones: **Ask** in the More sheet. All hidden without feature or permission (server is the guard).
- **Departures (CHANGES.md):** no buyer table, filters, reminders or export (names can't go to the model); no "Helpful?" buttons; a separate panel rather than a ⌘K mode, so the conversation is kept.
- **Reuse:** Sheet, command palette's Dialog pattern, EmptyState, Kbd, Sonner, the `shellUi` overlay store. **New:** `AiMarker` in `@vento/ui` with AI tokens (light and dark).

## 7. Files
**Lane A (backend)**
- shared: `access/permissions.ts`, `access/default-roles.ts` (+test), `access/schema.ts`, `features/catalog.ts` / `schema.ts` / `catalog.test.ts`, `ask/{catalog,links,schema,contract,index}.ts` + `schema.test.ts`, `contract.ts`, `index.ts`.
- api: `db/schema/access.ts` (enum), `db/schema/ask.ts`, `db/schema/index.ts`, `drizzle/N…N+2` + journal, `db/ask-permission.migration.test.ts`, `platform/limit-words.ts`, `platform/operations/describe.ts` (and other LimitKey records), roles validation, `ai/ask/store.ts` (reserveQuestion, finishQuestion, failQuestion, historyOf, latestConversation, lagosDayStart), `ai/ask/ask.router.ts`, `ai/ask/ask.service.ts` (stub returning `unavailable`; lane B owns it after), `router.ts`, `ai/ask/sweep.ts`, `platform/cli/ask.ts` + CLI wiring + `ask` scripts, `test/isolation.test.ts`, `permissions-matrix.test.ts`, `factories.ts`.
- web: `features/shell/nav.test.ts` (exclude `ai` like Accounting) — the only web file A touches.

**Lane B (ai)**
- `apps/api/package.json` `@anthropic-ai/sdk` (server only).
- `env.ts`: `ANTHROPIC_API_KEY` (optional), `ASK_VENTO_MODEL` (default `claude-haiku-5-5`), `ASK_VENTO_SUPPORT_EMAIL/PHONE/WHATSAPP` (empty); `.env.example`, `env.production.test.ts`.
- `test/setup-env.ts`: `ANTHROPIC_API_KEY = ''` (empty, so `loadEnvFile` can't reload it); `apps/web/playwright.config.ts` api env the same.
- API build copies `docs/help` and `CHANGELOG.md` into the build output.
- `ai/ask/model/{model,anthropic,scripted,select}.ts`: `AskModel.run(req, signal)`; SDK: system blocks with the cache breakpoint after the frozen prompt, strict tools in fixed order, `output_config.format` json schema, effort medium (low skipped tool calls in the live check), timeout from the 25 s budget, `maxRetries: 1`, typed errors → failures; scripted mock (regex → tool calls → templated answer; "[mock: fail]" throws); select: SDK when the key is set, mock when absent outside production, `no_model` failure in production.
- `ai/ask/tools/parts.ts` (`withParts`, `MAX_STRICT_TOOLS = 16`, "Not available to you", out-of-scope id → not found), `tools/{land,projects,sales,collections,finance,approvals,help,about}.ts`, `tools/index.ts`, `tools/format.ts` (money via shared decimal formatting, dates "25 Nov 2026" Lagos).
- `ai/ask/prompt.ts` (frozen system prompt; `contextLines`: Lagos date, page pointer re-read server-side, modules on/off by plain name, areas the role can open), `answer.ts` (model answer zod, `buildLinks` re-checks and drops), `history.ts` (from stored answers; tool results not resent), `examples.ts`, `help/{load,catalog,search}.ts`, `about.ts`, `ask.service.ts` (reserve → history + context → loop ≤ 4 rounds, ≤ 6 calls a round, tools in a read-only transaction, one 25 s abort → validate → links → finish; on error fail + try-again copy).
- Seams in their own modules, each with a parity test against its page: `sales/overdue/overdue-read.ts` `overdueBreakdown`, `sales/subscriptions-read.ts` `subscriptionStatusCounts`, `approvals/approvals.service.ts` `countWaitingByAction`.
- `ai/evals/ask/questions.json` (~30) + `run.ts` (by hand, with the key), `ai/evals/RESULTS.md`.

**Lane C (frontend)**
- `packages/ui`: `components/ai-marker.tsx`, AI tokens in `styles/tokens.css`, exports test.
- `apps/web/src/features/ask/`: `ask-entry.ts` (`useCanAsk`, `openAsk`), `ask-button.tsx` (first load, tiny), `ask-panel.tsx` (lazy), `ask-thread.tsx`, `ask-turn.tsx`, `ask-composer.tsx`, `ask-empty.tsx`, `use-ask.ts`, `ask-page.ts`, `ask-copy.ts`, `ask-links.test.ts` (every `ASK_LINKS` path and help-catalog link is a route in `routeTree.gen.ts`).
- `features/shell/shell-ui.ts`, `command-palette.tsx`, `command-results.tsx`, `components/shell/top-bar.tsx`, `more-sheet.tsx`, `app-shell.tsx`; `scripts/bundle-check.mjs` (ask code kept out of first load).
- `e2e/ai/ask-vento.spec.ts` + click spec; `api/src/test/e2e-fixtures.ts` `createAskFixture` (organization with `ai.ask`, members limited to one company and one project).

**The 8 tools** (each part checks its own feature and permission; outputs carry counts, money, statuses, codes, project and company names; never people)

| Tool · part | Feature · permission | Calls | Returns / strips |
|---|---|---|---|
| land_figures.title_stages | land · land view | `landHome` | pipeline counts, titles in progress, stalled, titled. Strip parcel lists and queue |
| land_figures.encumbrances | same | `landHome` | blocked parcels, active count, oldest, by company, units blocked. Strip `active[]` |
| project_figures.progress | projects · view | `listProjects` / `getProject` | name, status, progress vs planned, days behind, handover. Strip people |
| project_figures.budget | projects.costs | `getBudget`; without a project `projectsHome` executive budget | per phase budget, committed, actual, over by; totals |
| project_figures.purchasing | projects.procurement | `listPos`, `listRequests` (pageSize 1, open filters) | totals and counts only. Strip vendors |
| project_figures.site_issues | projects.site_diary | `projectsHome` pm issues | open, by type. Never descriptions |
| sales_figures.units | sales · view | `listUnits(...).counts` | unit counts by status |
| sales_figures.sales | same | `salesHome` + new `subscriptionStatusCounts` | sold this month, offers waiting, booked, per-status count and value. Strip queue |
| sales_figures.applications | sales.applications | `applicationsToReviewCount` | count |
| collection_figures.overdue | finance · sales or finance view | new `overdueBreakdown` | totals per band, project, segment. Never list items |
| collection_figures.due_soon | finance · finance view | `owedSummary(...).due_soon` | due this week |
| collection_figures.received | same | `collectedRows` + `monthFigureOf` | per currency amount, count, held; range ≤ 366 days |
| finance_figures.owed_to_you, .this_month_vs_last | finance · finance view | `financeOverview` | owed and collected tiles |
| approvals_waiting.for_me, .by_type | core | `countWaiting` + new `countWaitingByAction` (never `listApprovals`, which writes and returns makers) | counts, action labels |
| help_articles.search | per article | `help/search.ts` | title, link key, excerpt |
| about_vento_real_estate.whats_new, .support | — | `about.ts` | bullets; contact |

## 8. Tests
- **Shared:** input limits; `MODULE_ACTIONS`; default roles (Owner, Admin, Project manager, Finance have AI View; Sales doesn't); catalog's `ai` exception.
- **API (Vitest, real Postgres):** feature off NOT_FOUND; no AI View FORBIDDEN (matrix); another organization's conversation NOT_FOUND; every part run as organization A over a two-organization world never shows B's figures; members limited to one company / one project get the page's figures for that scope and a basis line that says so; 41st question → `limit_reached` with zero model calls; failed don't count; concurrent 39/40 → one passes; Lagos day boundary 23:00 UTC; 11th → `conversation_full`; history rebuilt from the database; timeout, 429, refusal, invalid output → failed + try-again, not counted; a test-only writing part fails in the read-only transaction; **privacy scan** over a messy seed (names in notes, phones in references, emails in reasons, ID-like numbers, a person vendor) across every part and option; links dropped without feature/permission or with an out-of-scope id; `MAX_STRICT_TOOLS` and strict schemas; every help article catalogued (and every entry exists), broken file skipped, Finance off hides the reschedule article, miss logs `ask_help_miss`; **no console reads question text** (grep guard, as `effective-limits`); sweep at day 90 not 89, keeps metering, fails stale reservations; migration backfill; context lines (HR off sentence; foreign record id ignored); seam parity tests.
- **Web:** panel states; Tab in ⌘K only when the person can ask; `ask-links.test.ts`.
- **E2E (mock, J-AI-03):** desktop and 375 px; ⌘K → Tab → answer → link opens the filtered page; follow-up; New conversation; phone More item; the Parkview-limited member; "Approve the reschedule…" → can't change + Approvals link; "[mock: fail]" → try-again while the app still works.
- **Click-through (tester and ui-designer):** every entry point, each example, Send / Enter / Shift+Enter, New conversation, Close and Esc (focus returns), every link on desktop and 375 px, limit / full / unavailable replies, offline, dark mode, long answer scrolls with composer pinned, screen-reader announcement, the role grid's AI row (only View), Sales role sees no Ask anywhere.

## 9. Build order
1. Lane A: contract, tables, store, router with the stub, permission, limit.
2. Lanes B and C in parallel (C against the stub and mocked replies).
3. C adds e2e + fixture once B's mock answers; tester; reviewer + ui-designer; one fix pass; docs; PR.

## 10. Docs
- Journey J-AI-03 rewritten (`docs/journeys/11-ai-add-on.md`), status `built`, test `e2e/ai/ask-vento.spec.ts`.
- Help article `docs/help/ai/ask-about-your-business.md` with example questions, catalogued.
- DOMAIN.md: **Ask**, **Ask question** (outcomes, counting, 90-day erasure), **Daily question limit**, the **AI** permission module.
- SCREENS (*Ask answers* row, ⌘K row), CHANGES (§6 and "due this week"), DESIGN-NOTES AI tokens, design-system skill `AiMarker`, ARCHITECTURE `ai/ask/`, RUNBOOK (schedule `ask sweep` daily; `ANTHROPIC_API_KEY`; console never shows question text), CHANGELOG, `ai-features` skill note (Ask follows 0069 until the gateway exists), `.env.example`.
- **Decision 0070 (accepted): AI is a permission module whose only action is View.** Add `ai` to `permission_module` (own committed migration, as 0088); only `view`, shown as "Ask"; `MODULE_ACTIONS` makes the role page and server refuse other actions; Owner, Admin, Project manager, Finance by default, existing organizations by a backfill with audit rows. Alternatives: reuse `analytics` view (Finance-only, conflates reports with AI); an `ask` action on every module (empty columns everywhere); feature only (can't keep it from agents).

## 11. Risks
- **Home bundle** (~199.8 / 200 KB): only `ask-entry.ts` and `ask-button.tsx` reach first load; bundle-check enforces it.
- **Silent cache miss** if system prompt + tools fall below Haiku 5.5's 512-token minimum or tool order changes; the live check must show `cache_read_input_tokens > 0` on the second question.
- **25 s across 4 rounds:** Haiku at medium effort answered in 1–3 rounds, 1–5.7 s, in the live check; at high (the owner's choice, 25 Dec) the eval's p95 is 6.8 s.
- `landHome` / `projectsHome` read more than Ask needs; if slow, narrow the read in that module, not in Ask.
- Company names reach the model (organization data; a company could carry a founder's name). Accepted; note in the DPIA.
