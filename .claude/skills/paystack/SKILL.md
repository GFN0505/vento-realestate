---
name: paystack
description: How this project integrates Paystack — dedicated virtual accounts per buyer, instalment checkout, card checkout, webhooks, verification, kobo conversion, reconciliation queue, refunds, and testing. Use for any code that talks to Paystack or records online receipts.
---

# Paystack integration

Always confirm endpoints and payloads against the current docs at https://paystack.com/docs before writing code. This file describes *our* rules; Paystack's docs are the source of truth for *their* API.

## Architecture (as built, Finance slice 11)
```
apps/api/src/integrations/paystack/
  gateway.ts       the PaystackGateway interface: checkKey, providers, fetchDedicatedAccount, fetchCustomer,
                   createCustomer, createDedicatedAccount, listDedicatedAccounts. Each returns
                   { ok: true, data } or { ok: false, kind: rejected | not_found | limited | refused | unavailable,
                   status, message (cut to 200), retryAfter? }. Slice 12 adds verifyTransaction.
  transport.ts     createPaystack(env): `http` or `fake` from PAYSTACK_TRANSPORT; the app's deps carry it
  http.ts          native fetch to https://api.paystack.co, 8 s timeout, no retries inside a call (rows retry),
                   each response parsed with zod keeping only the fields used, Paystack's message never logged
  fake.ts          deterministic stand-in (local, CI, e2e): words in the key script it (rejected, novas, slow,
                   limit3, other); numbers "99" + 8 digits, "Test Bank", "VENTO/<FIRST LAST>"
  scripted.ts      tests only: queued results per method, and the calls made
  client.ts        paystackFor(db, connection, deps): opens the sealed key and binds a gateway; the key never
                   leaves this file
  names.ts         paystackCustomerOf(contact): first name = up to the last space, last name = the rest,
                   email lower-cased, phone `+` and international digits; else missing_email | missing_phone |
                   name_incomplete
  webhook.ts       Hono route POST /api/webhooks/paystack/:accountRef: verify and store (below)
apps/api/src/modules/finance/paystack/
  prepare.ts       Test connection (key format, live-keys switch, GET /balance and available_providers in
                   parallel, the same-account probe), then the pending row with the sealed key
  request.ts, connect-approval.ts   the *Connect or change Paystack* approval (finance.paystack.connect)
  gateway-account.ts, disconnect.ts, discard.ts, read.ts, paystack.router.ts
  virtual-accounts/  needed.ts (who needs one), runner.ts (one company's run), outcome.ts, retry.ts, list.ts,
                   printable.ts (whether a document may print one)
```
`openIntegrationSecret` is allowed only in `client.ts` and `webhook.ts` (`module-boundaries.test.ts`). The CLI's `finance paystack-sweep` (`platform/cli/finance.ts`) is the per-minute backstop.

## One Paystack account per company
Each company (entity) connects its own Paystack account ([finance spec](../../../docs/specs/finance.md), slices 11–13, Q12; decisions [0061](../../../docs/decisions/0061-integration-secrets-and-paystack-per-company.md) and [0087](../../../docs/decisions/0087-a-paystack-connection-is-tested-before-approval-and-a-key-change-keeps-its-account.md)).
- **Secret key only** (owner Q2): `sk_test_` or `sk_live_` plus letters and digits. The prefix sets the mode. `sk_live_` is refused with no call unless `PAYSTACK_LIVE_KEYS=on` (production only).
- **Tested before stored** (0087): Test connection calls `GET /balance` and `GET /dedicated_account/available_providers` (8 s each); a 401 stores nothing. Only then is the key sealed onto a **pending** `paystack_connections` row in the integration-secrets store (envelope encryption under the organization's data key, additional data `vento:secret:v1|<org>|<connection>|<field>`, covered by `redact()`, re-sealed by `pii rotate-data-key`), with its last 4 and a keyed hash.
- **Approval:** `finance.paystack.connect` (*Connect or change Paystack*): refuses with no rule, default Owner, neither the asker nor whoever tested the key may approve, a sole owner may connect at once (`sole_owner`). The approver confirms the processor notice (owner Q1; `confirmOnApprove`, kept in the audit). `execute` makes it live with no call to Paystack. The key never sits in an approval payload, a log, an audit event or `.env`.
- **Statuses:** pending → live | cancelled (key wiped); live → replaced | disconnected. Unsent pending rows are cancelled after 24 hours by the sweep.
- **One gateway per Paystack account** (0087, refining 0061's "one per connection"): a new key on the same Paystack account (found by reading one of the old connection's virtual accounts or customers with the new key) keeps the gateway bank account (*Paystack · <company>*), the `account_ref` (and so the webhook address) and the buyers' virtual accounts. A different account, or another mode, gets a new gateway and retires the buyers' accounts. One key, one company: a key used by another company's connection is refused (`key_in_use`).
- **Settles to** is what Finance says (a live NGN bank account of the company): Paystack has no endpoint to read it (*unverified*). Changing it is the same approval.
- **Disconnect** (Finance edit, no approval) stops one company: no new virtual accounts, and its buyers' accounts come off new documents; webhooks keep being verified and stored. Turning `finance.paystack` off does the same for the whole organization.

## Money conversion
- Paystack amounts are **integer kobo**. `₦2,500,000.00` ⇄ `250000000`.
- Convert with the decimal library only: `toKobo(d) = d.times(100).toFixed(0)` and assert it's an integer. Never `Math.round(x * 100)` on a float.

## Flows
1. **Dedicated virtual account (main path for bank transfers):** one per buyer **per company**, assigned once that company's connection is live. *As built (slice 11, decision 0088):* `needed.ts` seeds a `pending` row for each contact with an `offered` or `active` NGN sale; the runner (one per company, an advisory lock, about 5 calls a second, 100 rows or 45 s a run) calls `POST /customer` and writes the customer code **before** `POST /dedicated_account { customer, preferred_bank }` (not `/dedicated_account/assign`, which is asynchronous). After a timeout or unknown result the next try lists the customer's accounts (`GET /dedicated_account?customer=<id>&active=true`, the numeric id) and adopts one. 429 waits for `Retry-After` or 30 s doubling to 10 minutes; 5xx and timeouts back off for 8 tries, then `provider_error`; a 401 flags the connection `key_rejected`; five identical refusals flag `refusing`; Paystack's account limit fails the row as `account_limit`. Two contacts with one email get one Paystack customer, so the second fails as `shared_customer`. Paystack is sent first name, last name, email, phone and `metadata.vento_contact`, never a BVN, ID number or address. Documents print the account only while it can receive money (`printable.ts`: active, the company's live connection on the same `account_ref`, live mode where live keys are on); a new buyer's first letter of offer shows the company's accounts (owner Q3). Slice 12 receipts the money; until then it is only stored as events. Every `charge.success` with that DVA is matched to the buyer and allocated across the buyer's live subscriptions in that company, oldest due first, as **one receipt per subscription reached** sharing the reference; anything beyond every balance stays as credit on the last one. Where Paystack requires BVN validation, assign no DVAs: use payment links only. A BVN never enters Vento Real Estate.
2. **Card / checkout link:** initialize a transaction with our own `reference` (`inst_<instalmentId>_<nonce>`) and `metadata` (`organizationId`, `entityId`, `subscriptionId`, `instalmentIds`). Send the authorization URL by email, WhatsApp or the buyer portal.
3. **Verification:** never trust the redirect or the webhook alone. Call Verify Transaction and check `status === 'success'`, amount, currency `NGN` and reference before you record the receipt.

## Webhooks
- *As built:* `POST /api/webhooks/paystack/:accountRef`, where `accountRef` is the Paystack account's lineage (the id of its first connection), so a key change on the same account keeps the address. Mounted before Better Auth and the cross-site check; customer host only; no session, no cookie, never behind the flag.
- Verify `x-paystack-signature` = HMAC-SHA512 of the **raw body** (read first, 256 KB limit) with each of the lineage's `live`, `replaced` and `disconnected` keys (newest first, up to 5), timing-safe. None match: 401, nothing stored, a warning with the lineage id only. Matched only by a key still `pending`: 503, nothing stored, so Paystack retries once it is live. Unknown or cancelled lineage: 404. The organization comes from the connection, never from the body.
- Limits per API instance: 300 failed requests a minute per IP, 1,200 a minute per lineage.
- Optionally allow-list Paystack's webhook IPs.
- Store every event (`provider_events`: event, reference (`data.reference`, else `data.id`, else the body's SHA-256), mode from the key that matched, payload with NUL characters removed, status `received`). Unique on `(org, entity, provider, account_ref, mode, event, reference)`, so duplicates are no-ops and test and live events never dedupe each other. Slice 11 stores only; slice 12 processes them, oldest first. Handle events arriving out of order. The payload holds buyers' names and emails: never log it.
- Respond 200 within a second, and do the work in a background job with retries.

## Reconciliation
- Anything that can't be matched with certainty (unknown DVA, currency not NGN, amount mismatch, missing metadata, a subscription that no longer takes receipts, a date in a locked month or on or before the company's ledger start date) goes to **Unmatched money in**, the one queue shared with bank statement lines. Never guess.
- Each verified transaction writes a typed `paystack_transactions` row (reference, amount, fee, paid at, settlement). The fee posts to the ledger once per transaction (Finance slice 13, decision 0092): the company's part, `fees − (charged − credited)`, Dr 6410 / Cr the gateway's 1180 child, VAT included, in settleReference's transaction when Verify gave it, else when the settlement fills it. Never from a fee table. Paystack's unsettled balance at the books' start is typed in opening balances on the gateway's own 1180 child (owner, slice 13 Q1).
- A daily pull (`finance paystack-settlements`, hourly cron reading each account once a day from 06:00 Lagos and again after a backoff; `settlements/pull.ts`; never for test-mode accounts where live keys are on) lists `GET /settlement?status=success&subaccount=none` from the last stored settlement less 7 days, reads every page of each new one's `GET /settlement/:id/transactions` (reference and amounts only), places a reference Vento Real Estate never saw through `settleReference` first, then stores the settlement once with every reference it listed (`store.ts`; a payment confirmed later is linked to it as `settle.ts` writes it), checks it (`check.ts`: `not_naira`, `unknown`, `differs`, `deducted`, `agrees`) and posts exactly what Paystack paid, Dr the Settles-to bank / Cr 1180. A difference is flagged on the card and on the close checklist's *Paystack clearing*, never plugged. A foreign-currency settlement is stored and not posted (no rate). The fake pays each Lagos day's verified payments; key words `short2000`, `deducted` and `unknownref` script the flags.
- Paystack covers NGN only here. Foreign-currency diaspora receipts (domiciliary account transfers) are recorded manually with currency, FX rate, rate source and date; see `docs/DOMAIN.md` open questions for the provider decision.

## Refunds and reversals
Recorded as new reversing entries linked to the original receipt and its allocations, with reason and user. Never edit or delete the original. A cancellation refund (amount received less contractual deductions) is one refund linked to the cancelled subscription; instalment statuses are recomputed after any reversal.

## Testing
- **No test calls Paystack.** `src/test/setup-env.ts` replaces `fetch` with one that throws on any host but localhost. Service tests use `scriptedGateway()`; `http.test.ts` passes a stubbed `fetch`; the API under e2e runs `PAYSTACK_TRANSPORT=fake` (playwright.config); CI has no Paystack key.
- e2e: the `paystack` fixture world (`apps/api/src/test/e2e-paystack.ts`) and `paystack-state <org> …` (flag, crowd, no-rule, new-sale, sweep for one organization, documents); specs `e2e/finance/paystack-connect.spec.ts` (J-FIN-02 step 1) and `paystack-click.spec.ts` (every control). Build fake keys at run time (`['sk', 'test', '…'].join('_')`): GitHub push protection blocks key-shaped literals.
- Unit-test kobo conversion, signature verification (valid, invalid, tampered body), duplicate and out-of-order events, and amount mismatches. Webhook tests post fixture bodies signed with the test secret.
- **Staging** runs `http` against Paystack's test API with Vento Real Estate's own test business: keys typed on a staging connection, `test-bank` DVAs, and Paystack's demo bank app for transfers. Locally, a developer who wants the real test API sets `PAYSTACK_TRANSPORT=http` and types their own test key into the app.
- **Unverified** (Paystack's docs are silent, and slice 11 hasn't yet been tried against the real test API; confirm on staging and record here): the error a business gets when DVAs aren't enabled or need BVN validation (handled as *unavailable*); whether `POST /customer` with an existing email returns that customer; rate limits (we pace at 5 a second); non-Nigerian phone numbers; company buyers' names as first and last name; `GET /balance` for a business without transfers (a refused balance counts as accepted only when the providers call answered 2xx with the same key); the maximum key length; reading the settlement bank. Settlements (slice 13, also unconfirmed against the test API): that settlement amounts are kobo like transactions (the docs' sample is ambiguous), what `deductions` holds and whether `effective_amount` is `total_amount − deductions`, that `subaccount=none` keeps the main account's payouts only, the largest `perPage` (we ask 100), that test mode settles at all, the time zone of `settlement_date` (read as an instant and dated in Lagos), whether a DVA transfer's settlement line carries the same `reference` Verify gave, and whether settlements are listed newest first. Wrong guesses fail safe: Paystack's words are shown and a company stops after five identical refusals.

## Keys and environment
No Paystack keys in the environment: they belong to each company's connection (above). `PAYSTACK_TRANSPORT` (`http` | `fake`; default `fake` outside production, `http` in production, which refuses `fake`) and `PAYSTACK_LIVE_KEYS` (`on` | `off`, default `off`; `on` in production only) are the only settings. The webhook address shown to paste into Paystack is `${WEB_ORIGIN}/api/webhooks/paystack/<accountRef>`; on localhost the card says Paystack can't reach it. In production, devops routes `/api/webhooks/*` to the API (`docs/RUNBOOK.md` §17). Losing every KEK loses every company's key: they reconnect.

## Feature availability
Webhooks are public and never feature-gated: money arriving for an organization that has lost `finance.paystack` (rollback, downgrade, trial end) is still verified and recorded. Availability hides features; it never drops inbound money or data. `finance.paystack` gates the procedures, the sweep's assignment work, the checklist item and the virtual account on documents: turned off, an organization's new letters, statements, reminders and emails show its bank accounts only (`printableVirtualAccounts` reads availability once a call). Stopping one company is **Disconnect**. The flag stays `internal` until slice 12 turns webhooks into receipts.
