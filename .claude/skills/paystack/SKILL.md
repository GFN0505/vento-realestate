---
name: paystack
description: How this project integrates Paystack — dedicated virtual accounts per buyer, instalment checkout, card checkout, webhooks, verification, kobo conversion, reconciliation queue, refunds, and testing. Use for any code that talks to Paystack or records online receipts.
---

# Paystack integration

Always confirm endpoints and payloads against the current docs at https://paystack.com/docs before writing code. This file describes *our* rules; Paystack's docs are the source of truth for *their* API.

## Architecture
```
apps/api/src/integrations/paystack/
  client.ts        typed fetch wrapper per connection (the company's secret key from the integration-secrets store, timeouts, retries on 5xx only)
  webhook.ts       Hono route POST /api/webhooks/paystack/:connectionId: verify signature → store raw event → 200 → verify
  jobs.ts          process events idempotently
  mapping.ts       kobo <-> decimal naira, Paystack status -> our status
```
Provider code stays behind a `PaymentProvider` interface so it can be swapped or mocked.

## One Paystack account per company
Each company (entity) connects its own Paystack account ([finance spec](../../../docs/specs/finance.md), slices 11–13, Q12). The secret and public keys are entered in *Settings → Integrations → Paystack*, stored encrypted on a **pending** `paystack_connections` row in the integration-secrets store ([decision 0061](../../../docs/decisions/0061-integration-secrets-and-paystack-per-company.md): envelope encryption under the organization's data key, its own additional-data domain and opener, covered by `redact()`), and go live only when the *Connect Paystack* approval executes. The keys never sit in an approval payload, a log, an audit event or `.env`. Changing keys or the settlement account goes through the same approval. Each connection gets a **gateway** bank account (*Paystack · <company>*) that receipts land in; settlements move money from it to the company's bank account.

## Money conversion
- Paystack amounts are **integer kobo**. `₦2,500,000.00` ⇄ `250000000`.
- Convert with the decimal library only: `toKobo(d) = d.times(100).toFixed(0)` and assert it's an integer. Never `Math.round(x * 100)` on a float.

## Flows
1. **Dedicated virtual account (main path for bank transfers):** one per buyer **per company**, assigned once that company's connection is live. Every `charge.success` with that DVA is matched to the buyer and allocated across the buyer's live subscriptions in that company, oldest due first, as **one receipt per subscription reached** sharing the reference; anything beyond every balance stays as credit on the last one. Where Paystack requires BVN validation, assign no DVAs: use payment links only. A BVN never enters Vento Real Estate.
2. **Card / checkout link:** initialize a transaction with our own `reference` (`inst_<instalmentId>_<nonce>`) and `metadata` (`organizationId`, `entityId`, `subscriptionId`, `instalmentIds`). Send the authorization URL by email, WhatsApp or the buyer portal.
3. **Verification:** never trust the redirect or the webhook alone. Call Verify Transaction and check `status === 'success'`, amount, currency `NGN` and reference before you record the receipt.

## Webhooks
- Verify `x-paystack-signature` = HMAC-SHA512 of the **raw body** with **that connection's** secret key, using a timing-safe compare. Reject with 401 and store nothing otherwise. The organization comes from the connection, never from the body.
- Optionally allow-list Paystack's webhook IPs.
- Store every event (`provider_events`: id, type, reference, raw JSON, received_at, processed_at, error).
- Unique on `(provider, reference, event)` so duplicates are no-ops. Handle events arriving out of order.
- Respond 200 within a second, and do the work in a background job with retries.

## Reconciliation
- Anything that can't be matched with certainty (unknown DVA, currency not NGN, amount mismatch, missing metadata, a subscription that no longer takes receipts, a date in a locked month or on or before the company's ledger start date) goes to **Unmatched money in**, the one queue shared with bank statement lines. Never guess.
- Each verified transaction writes a typed `paystack_transactions` row (reference, amount, fee, paid at, settlement). The fee posts to the ledger once per transaction.
- A daily pull (06:00 Lagos) records each settlement and flags one whose transactions don't add up or that names an unknown transaction.
- Paystack covers NGN only here. Foreign-currency diaspora receipts (domiciliary account transfers) are recorded manually with currency, FX rate, rate source and date; see `docs/DOMAIN.md` open questions for the provider decision.

## Refunds and reversals
Recorded as new reversing entries linked to the original receipt and its allocations, with reason and user. Never edit or delete the original. A cancellation refund (amount received less contractual deductions) is one refund linked to the cancelled subscription; instalment statuses are recomputed after any reversal.

## Testing
- Use test secret keys and Paystack's test cards and test bank accounts only.
- Unit-test kobo conversion, signature verification (valid, invalid, tampered body), duplicate and out-of-order events, and amount mismatches.
- Webhook tests post a recorded fixture body with a signature computed from the test secret.

## Keys and environment
No Paystack keys in the environment: they belong to each company's connection (above). Local development and tests use Paystack **test** keys entered on a connection in the local or test database, never live keys. The webhook address shown to paste into Paystack is built from the app's public origin and the connection id. In production, devops routes `/api/webhooks/*` to the API.

## Feature availability
Webhooks are public and never feature-gated: money arriving for an organization that has lost `finance.paystack` (rollback, downgrade, trial end) is still verified and recorded. Availability hides features; it never drops inbound money or data.
