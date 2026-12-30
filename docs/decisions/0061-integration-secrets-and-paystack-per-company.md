# 0061 · Integration secrets are sealed in their own domain; Paystack connects per company

- **Date:** 2026-12-23
- **Status:** accepted (owner, 23 Dec 2026: approved the [Finance spec](../specs/finance.md), owner questions 12, 13 and 18, as recommended). Amends 0041 for integration secrets only; builds on 0009, 0024, 0044 and 0046. Built in Finance slice 11 (30 Dec 2026).
- **Amended by [0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md)** (bank account first; Paystack connections of kind `own` or `vento`).
- **Refined by [0087](0087-a-paystack-connection-is-tested-before-approval-and-a-key-change-keeps-its-account.md)** (statuses, one gateway per Paystack account, the webhook key).

## Context
Each company connects its own Paystack account. Its secret key has to be read in plain text on every webhook (for the HMAC check) and on every Paystack API call. Decision 0041 seals ID numbers under the organization's data key, and its rule is that they are never decrypted at runtime: `module-boundaries.test.ts` refuses any opener outside `pii/`. The approval payload must never hold a secret (0024). The paystack skill used to read one key from the environment, which can't work for many companies. Paystack money also arrives in a Paystack balance, not a bank account, while every receipt must name an account.

## Decision
- **An integration-secrets store,** separate from ID numbers. It reuses 0041's envelope crypto: the KEKs from `PII_KEKS`, the organization's DEK and AES-256-GCM. Values are sealed with their own additional data, `vento:secret:v1|<organization_id>|<connection_id>|<field>`, so a ciphertext can't be opened as an ID number, a share token (`vento:sealed:v1`, 0044) or another connection's key. It has one opener, `openIntegrationSecret`. Only the Paystack client and the webhook verifier may call it, and `module-boundaries.test.ts` enforces that.
- **0041 is amended only for this domain:** integration secrets are opened at runtime. ID numbers are still never returned or revealed, and their openers stay inside `pii/`.
- **Redaction.** `redact()` drops keys matching `/secret|api_?key|private_?key/i` and any value starting `sk_test_`, `sk_live_`, `pk_test_` or `pk_live_`. A test plants a key and searches audit rows, captured logs, error bodies and procedure outputs for it. Screens show only "key ••••a91c" (`secret_key_last4`). Test or live mode is read from the key's prefix.
- **Rotation.** `pnpm pii rewrap` and `rotate-data-key` re-seal integration secrets with everything else under the DEK. A customer changing keys raises a new approval.
- **Connections wait while pending.** `paystack_connections` is entity-owned, with status `pending | live | replaced | disconnected`; a partial unique index allows one `live` connection per company. Connect seals the keys onto a pending row. The *Connect Paystack* approval (`finance.paystack.connect`: Owner, refuses with no rule, `sole_owner`) carries only the row's id, the mode and the settlement account. `execute` checks the row is still pending, makes it live and marks the old row `replaced`. Disconnect stops new virtual accounts and links, but webhooks keep being verified and recorded.
- **Gateway accounts.** `collection_accounts.kind` (`bank | gateway`, default `bank`) is a safe add. `account_number` is nullable for gateways only, and the NUBAN, foreign-number and live-number checks are rewritten per kind. Checks require a gateway to be NGN, never *Show on letters*, and linked to exactly one connection (unique). Gateways are left out of Record receipt's *Into account* list and the refund and bill payment *From account* lists. Only Paystack writes to them.
- **The webhook route.** `POST /api/webhooks/paystack/:connectionId` is a Hono route outside oRPC, following the pattern of `/p/` and `/apply/`. The handler reads the raw body before parsing, applies `bodyLimit` and the public rate limiter, takes the organization from the connection (never from the body), and checks the HMAC-SHA512 with a timing-safe compare. A bad signature gets 401 and nothing is stored. The route is never gated by a flag. Devops routes `/api/webhooks/*` in production, alongside 0009's `/rpc` and `/api/auth`.
- **No BVN, ever.** Where Paystack requires BVN validation for a company's category, Vento assigns no virtual accounts and offers payment links only. The privacy notice names Paystack as a processor of the buyer's name, email and phone.

## Consequences
- Losing the KEK loses every Paystack connection as well as ID numbers. Companies reconnect, which RUNBOOK §12 covers.
- A database leak plus the KEK exposes the keys. That is the same bar ID numbers meet, and it is higher than `.env` on a host.
- The paystack skill already says per-company keys (owner, 23 Dec 2026). Its "decision record 6" reference should point here.
- Any later integration (WhatsApp, Mono, an SMS provider) uses this store with its own field names, not a new mechanism.

## Alternatives considered
- One key in the environment: the deployment would serve one Paystack account, and customers' money would mix.
- Seal the keys as ID numbers under 0041's opener: breaks "never decrypted at runtime" for real IDs and widens the opener.
- A cloud KMS or vault: a new dependency and a network call on every webhook. The keyring is still the seam for adding one.
- Keys in the approval payload: secrets in an append-only table that approvers can read.
- Store keys in plain text: a database read or a backup would hand out every customer's Paystack account.
