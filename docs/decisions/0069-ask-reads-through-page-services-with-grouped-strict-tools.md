# 0069 · Ask reads through the pages' own services, with at most 16 grouped strict tools

- **Date:** 2026-12-24
- **Status:** accepted (owner, 24 Dec 2026, with `docs/specs/ask-vento.md`). Numbered 0069 because 0068 is proposed in the Finance slice 3 docs PR (#113).

## Context
Ask answers owners' and managers' questions about their business with Claude. It must never change data, never show a figure the person couldn't see on a page, never send customers' personal details to the model, and cost little enough to sell as an add-on. The API rejects requests with many strict tools ("compiled grammar is too large"); in our testing 16 was the most it accepted. The `ai-features` skill planned Sonnet first for Ask and a monthly naira budget for all AI features; neither the AI gateway, the budget nor Settings → AI exists yet.

## Decision
- **Tools call the page services.** Every tool is read-only and calls the same service function as the page it links to, with the person's auth context (organization, company and project limits, feature and permission checks). No SQL from the model and no Ask-only query paths. Tool inputs can only narrow a read.
- **At most 16 strict tools, grouped by parts.** `MAX_STRICT_TOOLS = 16`, enforced by a test. Related lookups share a tool through `withParts`; each part declares its feature and permission and answers "Not available to you" on its own. The tool list is identical for everyone so the cached prefix (system prompt and tools) is shared across the organization's questions; per-person context comes after it.
- **The server owns the conversation.** History is rebuilt from stored questions and answers; the client sends only the new question and a page pointer the server re-checks. Earlier tool results aren't resent.
- **Links from a fixed list.** The model names entries of `ASK_LINKS`; the server builds the URLs and drops any the person can't open. A test checks every entry against the router.
- **Privacy by construction.** Tool outputs carry counts, amounts, statuses and codes, never customer personal details or individual salaries; a test scans every part's output over a messy seed.
- **Model and provider.** `claude-haiku-5-5` by default (`ASK_VENTO_MODEL`), through an `AskModel` interface with an Anthropic SDK implementation and a scripted mock. Tests and e2e strip `ANTHROPIC_API_KEY` and use the mock. This replaces the skill's "Sonnet first" for Ask; the eval in `ai/evals/` decides whether Haiku passes.
- **Cost control for Ask is a daily question limit** per organization (plan limit `ask_questions_per_day`, default 40), with every question's tokens metered in `ask_questions`. The monthly naira budget of decision 0007 applies to Ask once the shared AI gateway and budget ship; until then the daily limit is the cap. Availability is the `ai.ask` feature (Vento switches it on) plus the new **AI → Ask** permission; there is no owner switch in Settings → AI yet.

## Consequences
- An Ask figure can't drift from its page, and a permission bug in a page is a bug in Ask too (one place to fix).
- Adding a subject means adding a part to an existing tool, or one of the remaining tool slots; growing past 16 needs a new decision.
- Brick work in later modules must expose read functions Ask can call, with counts and amounts rather than names.
- The question text is personal-ish data: it's never shown to the Vento team and is erased after 90 days (owner, 24 Dec 2026).
- When the shared AI gateway lands, Ask moves onto it without changing its tools.

## Alternatives considered
- Text-to-SQL or a read-only database role: fastest to cover everything, but bypasses page rules and company limits, and leaks personal columns.
- One tool per lookup: simplest tools, but hits the 16 strict-tool ceiling within two modules.
- Non-strict tools: no ceiling, but malformed inputs and retries on every module's lookups.
- Client-held conversation: less storage, but lets a client forge earlier turns or tool results.
- Sonnet 5.5 by default: higher ceiling at ~20× Haiku's price; kept as the fallback if the eval fails.
