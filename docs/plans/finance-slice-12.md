# Plan: Finance, slice 12 (Paystack receipts, card payment links and the Unmatched money in queue)

- **Status:** draft, 30 Dec 2026, waiting for the owner on §13. Everything Paystack-specific was checked against Paystack's developer docs on 30 Dec 2026 (see Sources). Where the docs say nothing, the plan marks the point *unverified*. It stays unverified until a builder confirms it against the test API on staging and records it in the skill.
- **Spec:** [finance.md](../specs/finance.md), approved 23 Dec 2026. The parts this plan uses:
  - *Slices*, row 12 (`finance.paystack`; SCREENS "Unmatched money in"): "Webhook → verify → receipts (one per subscription reached); card payment link; Paystack money dated in a locked month or on or before the start goes to the queue."
  - *Paystack (slices 11–13)*: **Receipts (slice 12)**, **Into the queue, never guessed**, and "Duplicate or out-of-order events are no-ops or wait for their pair. Kobo converts with the decimal library only."
  - *Postings*: "Paystack receipt" (Dr 1180-01 / Cr 2200, buyer credited gross) and "Unmatched Paystack money" (Dr 1180-01 / Cr 2290).
  - *Jobs* (verify in-process, with the per-minute sweep as backstop), *Acceptance criteria* (Paystack), *UI copy* ("Unmatched money in"), *Behind the scenes* (`paystack_transactions`, `unmatched_money`, `receipts.unmatched_money_id`).
  - Row 13 keeps fees, settlements and the queue's **resolve**. This slice fills the queue and shows it; resolving it is slice 13 (§13 Q2).
- **Promised to this slice** ([slice 11 plan](finance-slice-11.md) §12 "Slice 12 obligations", §2 rule 15, §3 0119 item 6, §5):
  - Replace `receipts_into_gateway` with "only Paystack's own receipts".
  - Process stored events oldest first.
  - Verify each event's mode against its connection.
  - Read the gateway from the connection (0087).
  - Requery Dedicated Account for "I paid but no receipt".
  - Add the event step to `finance paystack-sweep`.
  - Add `verifyTransaction` to `PaystackGateway`.
  - Use `provider_event_status` as 0064 named it.
  - J-FIN-02 steps 2–4.
- **Decisions relied on:** 0012 (composite keys), 0024/0026 (approvals), 0037 (frozen documents), 0042/0043 (receipts and allocation), 0044 (public token pages), 0056 (posts once), 0057/0063 (books start, first open day), 0059 (bank children), 0061, **0064** (the record is the queue), **0087** (one gateway per Paystack account; the lineage), **0088** (printable only while it can receive money).
- **New decisions (proposed, full text in §11):**
  - **0089:** Paystack money is settled once per transaction reference. Verify, then settle in one transaction keyed on `paystack_transactions`. One receipt per sale reached, or the queue. Recorded by Paystack, not a person.
  - **0090:** A card payment link is a per-sale public page that starts a Paystack checkout with Vento's own reference. It is printed only while it can take money.
- **Built on:** slice 11 as merged (#170 and the PRs before it; e2e #173). The pieces to reuse:
  - `integrations/paystack/` (`gateway.ts`, `http.ts`, `fake.ts`, `scripted.ts`, `client.ts` `paystackFor`, `webhook.ts`).
  - `modules/finance/paystack/` (`connections.ts`, `read.ts`, `scrub.ts`, `virtual-accounts/printable.ts` `printableVirtualAccounts`, `liveKeysOn`, `runner.ts`'s lease and backoff).
  - `platform/cli/finance.ts` `paystackSweep`.
  - `payments/receipts.service.ts` (its private `factsOf`, `snapshotOf`, `moneyAfter`, `allocatable`, `assertTakesMoney`).
  - `payments/receipt-delivery.ts` `deliverReceipt`.
  - `ledger/books.ts` (`holdBooks`, `closedFor`, `firstOpenDay`).
  - `ledger/sources/receipt.ts` (a receipt into the gateway already debits the gateway's 1180 child).
  - `ledger/catch-up/candidates.ts`.
  - `sales/seam.ts` (`lockForMoney`, `onMoneyChanged`).
  - `approvals/engine.ts` `SYSTEM_ACTOR`.
  - `sales/price-sheet-links.ts` and `public/price-sheet.routes.ts` (token hash plus sealed copy, neutral 404, `page-frame.ts`).
  - `@vento/shared` `allocate` and `allocationOrder`.
- **Design boards:**
  - [UnmatchedReceipts](../design/claude-design/UnmatchedReceipts.dc.html) (+ Dark) and [UnmatchedMobile](../design/claude-design/UnmatchedMobile.dc.html) (+ Dark) exist (SCREENS row 173). They show bank lines, "N possible" matches and the match panel (instalments, Apply, **Match and issue receipt**, **Not a buyer payment**, **Split across buyers**). This slice builds the list and a read-only detail (§7).
  - No board exists for the public pay page, the sale page's *Pay by card* line, *Check for a missed transfer*, or the Integrations card's payment line.
  - The portal's **Pay now** is on [BuyerPortalMobile](../design/claude-design/BuyerPortalMobile.dc.html) (row 250, todo) and waits for the portal (§13 Q3).
- **Journeys:** J-FIN-02 steps 2 and 3 become built. Step 4 is built up to "lands in *Unmatched money in* with the reason"; **Find buyer → Match and issue receipt** stays draft for slice 13 (§11).
- **Flag:** the procedures, the pay page, the pay link on documents and the sweep's checkout step ride `finance.paystack`. Webhook processing, receipts and the queue's rows never do (0064, skill *Feature availability*): money that arrives is receipted whatever the flag. **`finance.paystack` stays `internal` through this slice** and moves to `pilot` after slice 13 (§13 Q5). The stages are `off`, `internal`, `pilot` and `on`; there is no `beta`.
- **Branches:** four PRs (§10). Migrations `0124`–`0127`, two per API PR. Decisions 0089–0090. Numbers move if anything takes them first; no branch on origin used them on 30 Dec.
- **Written:** 30 Dec 2026 by the architect.

## 1. Summary

**The jobs.**
- **Adaeze pays by transfer and gets a receipt within a minute, and nobody at Victoria Gardens does anything** (J-FIN-02 steps 2–3). She sends ₦2,479,167 from her bank app to her own account, "Test Bank 9912345678 · VENTO/ADAEZE OKONKWO".
  - Paystack posts `charge.success` to the company's webhook address. Slice 11's route checks the signature, stores the event and answers 200.
  - Right after, in the same process, Vento asks Paystack to verify the transaction: success, ₦2,479,167.00, NGN, the same reference.
  - It finds Adaeze from her virtual account and allocates the money across her open naira sales in the company, oldest due first.
  - It writes RCT-0207 on SUB-0142 into *Paystack · Victoria Gardens Dev. Ltd*, posts Dr 1180-01 / Cr 2200, and emails her the receipt PDF.
  - Her sale page, Receipts and the overview show it like any other receipt, with "Paystack · ref T7c1…" and "Recorded by Paystack".
- **Money that reaches two sales becomes two receipts with one reference.** Emeka owes ₦1,000,000 overdue on SUB-0150 (due 1 Dec) and ₦3,000,000 on SUB-0161 (due 5 Dec). His ₦4,500,000 transfer makes RCT-0208 on SUB-0150 (₦1,000,000) and RCT-0209 on SUB-0161 (₦3,500,000: ₦3,000,000 to the row, ₦500,000 credit, because SUB-0161 is the last sale reached). Both carry the reference.
- **A card payment from a link.** Adaeze's new statement and reminder carry "Pay by card: realestate.ventoerp.com/pay/Xk3…". Finance can also **Copy payment link** from the sale page and send it on WhatsApp.
  - The page shows the company's brand, "SUB-0142 · Unit C-09 · Victoria Gardens", and "Due now ₦2,479,167.00" in an amount field she can change.
  - She clicks **Pay ₦2,479,167.00** and goes to Paystack's checkout. When she comes back, the page verifies the payment and reads "Payment received · ₦2,479,167.00 · Your receipt RCT-0210 is on its way to a•••@gmail.com."
  - The webhook for the same payment changes nothing.
- **Anything uncertain lands in Unmatched money in, never guessed** (step 4). Examples: a transfer to a virtual account Vento doesn't know, a card payment not started from a Vento link, a sale that no longer takes money, a date in a locked month or on or before the books' start, a currency other than naira, or an amount that differs from what was asked.
  - Aisha sees *Finance → Receipts → Unmatched money in · 2*, each row with its reason ("SUB-0098 was cancelled", "October is locked"), the payer, the date and the amount.
  - Once the books have started, each row posts Dr 1180-01 / Cr 2290 Suspense.
  - Matching it to a buyer is slice 13.
- **"I paid but no receipt."** Adaeze phones Grace. Aisha opens SUB-0142's payments card, then ⋯ next to *Pay by transfer*, then **Check for a missed transfer**, then the day she paid.
  - Vento first processes any stored event still waiting for that account.
  - Then it asks Paystack to requery the account. Paystack allows this once every 10 minutes.
  - The answer: "Paystack is checking. A transfer it finds becomes a receipt within a few minutes.", or "Found it: RCT-0211 recorded."
- **Nothing is lost when something breaks.** If verifying fails (Paystack down, timeout, 429), the event retries with backoff for 8 tries. After that it is counted on the Paystack card ("2 payments couldn't be checked with Paystack · **Try again**"). A crash after the 200 is picked up by the per-minute sweep within about 1.5 minutes (0064).

**Ships:**
- `verifyTransaction`, `fetchTransaction`, `initializeTransaction` and `requeryDedicatedAccount` on the gateway (http, fake, scripted).
- `paystack_transactions`, one row per settled reference: the idempotency key and the typed record slice 13 posts fees and settlements from.
- `unmatched_money` (Paystack source), with its posting (`unmatched_money` · `received`).
- `receipts.paystack_transaction_id`, and a nullable recorder for Paystack's receipts. The new gateway trigger.
- The event processor: in-process after the webhook's 200, and the sweep's event step.
- `payment_links` (one per sale), `paystack_checkouts`, the public `/pay/:token` page and its callback, and the sweep's checkout step.
- The pay link on new statements and reminders, and on the sale page.
- **Check for a missed transfer** (Requery).
- **Unmatched money in** (read-only list and detail).
- The Paystack card's payment line with **Try again**. A Finance home queue item.

**Not in this slice:**
- **Slice 13:** posting Paystack's fee, settlements and the settlement pull, **resolving** the queue (Find buyer, Match and issue receipt, Leave for later, `receipts.unmatched_money_id`), and the close checklist's queue and clearing items.
- **Slice 14:** statement lines in the same queue.
- **The portal's Pay now** (§13 Q3). It reuses this slice's checkout service.
- **Paystack refunds, disputes and chargebacks.** `refund.*` and `charge.dispute.*` events are stored and marked `ignored`. A disputed payment is reversed as a normal receipt reversal (spec).
- **A new pay link for a sale**, or turning one off (follow-up). A link stops taking money when the sale does.
- **AML third-party-payer flags** on Paystack money (sender name ≠ buyer). It is not in the AML rules yet (follow-up for compliance).
- **Foreign-currency Paystack payments.** They go to the queue with no posting.
- **WhatsApp receipts** (they ship with `platform.whatsapp`).

**Codebase facts that shaped this:**
- `recordReceipt` is shaped for a person. It needs a `requestKey`, the `expectedAllocation` digest, and the duplicate prompt, and it refuses `card` ("Card payments arrive from Paystack"). So Paystack gets its own writer that shares the parts. PR 1 moves `factsOf`, `snapshotOf`, `moneyAfter`, `allocatable` and `assertTakesMoney` into `payments/receipt-parts.ts` with no change in behaviour.
- `receipts.recorded_by_user_id` is NOT NULL, `receipt-delivery.ts`'s `DeliveryCtx` needs a `user`, and the snapshot has `recordedByName`. Paystack's receipts have no person. The column becomes nullable, guarded by a check (§3), delivery takes a system context, and the snapshot reads "Paystack".
- `provider_events` has `received | verified | queued | failed`, `attempts` and `next_attempt_at`, but no value for events Vento doesn't act on. `ignored` is added. `next_attempt_at` doubles as the claim's lease, as the virtual-account runner does.
- The webhook route's deps are `{ db, rateLimiter }`. It gains a `followUp(organizationId, eventId)` callback, so the route stays free of Finance code.
- `closedFor` and `firstOpenDay` (`ledger/books.ts`) already answer "locked or before the start", and the first day the books take. The queue uses them instead of the refusal `assertOpen` throws.
- `suspense` is already a posting role. `LEDGER_SOURCES` lacks `unmatched_money`, and `journal_entries_source_event` must be re-created (0115's pattern: enum value in the generated migration, check in the custom one).
- The paystack skill's checkout reference `inst_<instalmentId>_<nonce>` uses `_`, which Initialize's documented charset (`-`, `.`, `=`, letters and digits) excludes. This plan uses `vnt-<checkout uuid>` and updates the skill.
- The webhook's mode always equals its connection's mode: 0120's composite FK `(org, entity, connection_id, account_ref, mode)` enforces it. "Verify the mode" therefore means checking the verified transaction's `domain` against the event's mode (§2 rule 4).

## 2. Domain model

| Entity | Owned by | Notes |
|---|---|---|
| **Paystack transaction** (`paystack_transactions`, new) | company | One per verified reference per Paystack account and mode. It holds what Paystack says happened: amount, requested amount, fees, currency, channel, paid at, customer code, receiving account, and the checkout or virtual account it came through. Its outcome is `receipted` or `queued`. Append-only. Slice 13 links settlements to it. |
| **Receipt** (`receipts`, changed) | company | A Paystack receipt has `paystack_transaction_id`, goes into the company's gateway and has no recorder (shown "Recorded by Paystack"). Method `bank_transfer` (virtual account, bank, USSD) or `card`. Several receipts may share one transaction. |
| **Unmatched money** (`unmatched_money`, new) | company | Money Paystack took that Vento can't place for certain, with its reason, payer, narration, and the buyer or sale when known. `open` in this slice. Slice 13 resolves or dismisses it; slice 14 adds statement lines. |
| **Payment link** (`payment_links`, new) | company | One per sale: a 128-bit token, kept as its SHA-256 and a sealed copy so staff can copy it again (0044's model). Created lazily the first time a document or the sale page needs it. |
| **Checkout** (`paystack_checkouts`, new) | company | One click on **Pay** from a link: the amount, our reference `vnt-<id>`, the connection, status, and when to check it next. The record is the queue (0064). |
| **Provider event** (`provider_events`, slice 11) | company | Now processed: `received → verified | queued | ignored | failed`. |
| **Virtual account** (slice 11) | company | Gains `requeried_at` (Paystack's once-every-10-minutes rule). |

### Lifecycle
```
Provider event:  received ──charge.success, verified, receipts written──▶ verified
                    │      ──charge.success, verified, into the queue───▶ queued
                    │      ──any other event, a test payment in production,
                    │        Paystack says abandoned or failed──────────▶ ignored
                    └──Paystack down, 429, timeout, not found──▶ failed (attempts+1, next try later)
                 failed ──retry due──▶ (as received);  8 tries ──▶ failed, next_attempt_at null (counted on the card)
                 failed (given up) ──Try again──▶ failed, attempts 0, due now
                 verified, queued, ignored: final.

Checkout:        open ──verified success, settled──▶ paid
                   ├──Paystack: abandoned/failed at the final check, or 24 h passed──▶ expired
                   └──Initialize refused──▶ failed
                 paid, expired, failed: final. A payment verified after expiry still settles (the transaction decides).

Unmatched money: open (this slice) ──▶ resolved | dismissed (slice 13).
Paystack transaction: inserted once, never changed in this slice (slice 13 adds the settlement link).
```

### Rules
1. **A reference settles once (0089).** The unit of work is the transaction reference, not the event. The webhook, the pay page's callback, the checkout sweep and Requery all call `settleReference(lineage, mode, reference)`. It verifies outside any transaction, then in one transaction:
   - takes the reference's advisory lock;
   - inserts `paystack_transactions` with `on conflict do nothing`;
   - writes the receipts or the queue row, and posts;
   - marks the event and the checkout.

   A second caller finds the row and returns what the first made. Duplicate and out-of-order events are no-ops.
2. **Verify** (`GET /transaction/verify/:reference`, else `GET /transaction/:id` with the event's `data.id` when verify answers 404, *unverified* for transfers to virtual accounts). The result settles only when all of these hold:
   - `status = 'success'`; abandoned, failed or reversed means `ignored`, with Paystack's status as the error;
   - the reference matches;
   - for an event, the amount and customer code match the signed payload; any difference goes to the queue as `amount_differs`.
   The currency is checked in rule 5.
3. **Which key, which gateway** (0087). Calls use the lineage's live connection, else its newest replaced or disconnected one (a rotated key may no longer work at Paystack, *unverified*). The gateway is the lineage's (`paystack_connections.gateway_account_id`, identical across one lineage), never a search of collection accounts.
4. **Mode.** The verified `domain` must equal the event's mode (else `ignored`, logged with ids only). **Where `PAYSTACK_LIVE_KEYS=on` (production), test-mode money never becomes a receipt or a queue row**: it is `ignored` ("test payment"), so play money can't reach real books. Elsewhere, test mode settles normally (staging, local, e2e).
5. **Matching** (signed payload plus verified data):
   - **Through a checkout:** `metadata.vento_checkout` names a checkout of **this** organization and company, on this lineage and mode, and the verified amount (or `requested_amount`, Q1) equals the checkout's. Allocation is on the checkout's sale only.
   - **Through a virtual account** (`authorization.channel = 'dedicated_nuban'`): the virtual account is found by customer code, else by `authorization.receiver_bank_account_number`, among the company's virtual accounts whose connection is on this lineage (any status: a retired account still receives money while its Paystack account does). It yields the buyer.
   - **Anything else** goes to the queue: `not_from_vento` for a card payment with no Vento checkout, or `unknown_account`. The organization is always the connection's. A body or metadata naming another organization's checkout is `not_from_vento`.
   - **Currency** not NGN goes to the queue as `currency_not_ngn`, with no posting (the gateway is NGN, and there is no rate).
6. **Allocation across a buyer's sales** (spec; `allocateAcross` in `@vento/shared`):
   - The buyer's sales in the company that are NGN and `offered`, `active` or `completed`, subscribed on or before the paid-on day.
   - Every live unpaid row of all of them, sorted by `allocationOrder` (due date, then deposit, charges and instalments, then position), then by sale number.
   - The money fills rows in that order. **Each sale reached gets one receipt** with its lines.
   - What's left after every row is credit on the last sale reached. If nothing was owed anywhere, it goes on the newest open sale.
   - With no open sale at all, the money goes to the queue as `no_open_sale`, naming the buyer.
   - A checkout's sale uses `allocate` on that sale alone. If the sale no longer takes money, the reason is `sale_closed`.
7. **Dates.** `received_on` is the Lagos day of the verified `paid_at`. If `closedFor(books, received_on)` answers `books_locked` or `books_before_start`, the whole amount goes to the queue with that reason. The queue's posting is dated `firstOpenDay(books, received_on)`.
8. **What a Paystack receipt is:**
   - `kind = 'receipt'`, a number from the shared counter, and method `card` when the channel is `card`, else `bank_transfer`;
   - `collection_account_id` = the lineage's gateway, `bank_reference` = the reference when it's 80 characters or fewer (always on the transaction);
   - `recorded_by_user_id` null, snapshot `recordedByName: 'Paystack'`, never held (not cash);
   - audit `finance.receipt.recorded` by `SYSTEM_ACTOR`, with `{ paystackTransactionId, reference, channel }`;
   - posted through the existing `receipt` source (Dr the gateway's 1180 child / Cr 2200 and 2210 by the split), and `onMoneyChanged`, which may activate or complete the sale.

   After commit, each receipt's PDF and email go through `deliverReceipt`. The sweep delivers any Paystack receipt from the last 24 hours with no PDF yet, so a crash after commit still emails it.
9. **The queue's posting.** Source `unmatched_money`, event `received`: Dr the gateway's 1180 child / Cr `suspense`, dated per rule 7, NGN only. Before the books start, it posts nothing; the catch-up posts it later like any source.
10. **Events Vento doesn't act on** (`dedicatedaccount.*`, `customeridentification.*`, `refund.*`, `charge.dispute.*`, `transfer.*`) are marked `ignored` with no call to Paystack. They stay stored (and scrubbable) for slice 13 and for audit.
11. **Retries.** A claim sets `attempts + 1` and `next_attempt_at = now() + backoff` (1, 2, 4 … 60 minutes) before the call, so a crash leaves the event due again later and two runners never take it (`FOR UPDATE SKIP LOCKED`). After 8 tries it stays `failed` with no next attempt, and the card counts it. **Try again** (Finance create) re-queues the company's given-up events. A 401 flags the lineage's live connection `key_rejected`, as slice 11 does.
12. **Pay links (0090).**
    - One per sale, created in the transaction of the document that prints it, or by `paystack.payLink`.
    - Printed only when all of these hold: the sale is NGN and takes money; the company's connection is live and in live mode where live keys are on (`printable.ts`'s rule); the organization has `finance.paystack`; and the buyer has an email (Paystack's checkout needs one).
    - New statements and reminders carry it. Issued ones never change.
    - The page answers the same neutral 404 for every dead cause.
13. **Checkout.**
    - **The amount:** at least ₦100 and at most the sale's remaining balance (product rules, Q4). The page pre-fills the amount due now (overdue and due today), else the next row's.
    - **The checkout row** is inserted first. Then Initialize is called outside any transaction:
      - `email` = the buyer's;
      - `amount` in kobo (decimal `toKobo`), `currency: 'NGN'`;
      - `reference: 'vnt-' + id`;
      - `callback_url: /pay/<token>/done`;
      - `metadata: { vento_checkout, vento_subscription }`;
      - `channels: ['card', 'bank_transfer', 'ussd']` (names *unverified*).
    - **The redirect** goes to `authorization_url` only if it is https on `checkout.paystack.com` (no open redirect; *unverified* host, so it is configurable).
    - **The sweep** verifies open checkouts at 2, 10 and 60 minutes and at 24 hours, then expires them.
14. **Requery** (**Check for a missed transfer**, Finance create).
    - Allowed when the sale's buyer has a virtual account on the company's live lineage.
    - A conditional update `requeried_at = now() where requeried_at is null or < now() - 10 min` is the lock. Otherwise: "Paystack can be asked once every 10 minutes. Try again at 14:32."
    - The buyer's stored, unprocessed events are run first.
    - Then `GET /dedicated_account/requery?account_number&provider_slug&date` is called. Whatever Paystack finds arrives as a webhook.
    - Audit `finance.paystack.requeried` (the buyer and date, never the number).

## 3. Database

**`0124_paystack_receipts`** (PR 1, generated):
- **Enum values:**
  - `provider_event_status` gains `ignored`;
  - `ledger_source` gains `unmatched_money`.
- **New enums:**
  - `paystack_transaction_outcome` (`receipted`, `queued`);
  - `unmatched_source` (`paystack`);
  - `unmatched_status` (`open`, `resolved`, `dismissed`);
  - `unmatched_reason` (`unknown_account`, `not_from_vento`, `currency_not_ngn`, `amount_differs`, `no_open_sale`, `sale_closed`, `books_locked`, `before_books_start`).
- **`paystack_transactions`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`;
    - `connection_id uuid not null`, `account_ref uuid not null`, `mode paystack_mode not null`;
    - `reference text not null`, `paystack_id text`, `channel text not null`;
    - `amount numeric(14,2) not null`, `requested_amount numeric(14,2)`, `fees numeric(14,2)`, `currency char(3) not null`;
    - `paid_at timestamptz not null`, `received_on date not null`;
    - `customer_code text`, `receiver_account_number text`, `virtual_account_id uuid`, `checkout_id uuid` (FK added in 0126);
    - `gateway_account_id uuid not null`, `gateway_kind collection_account_kind not null default 'gateway'`;
    - `outcome paystack_transaction_outcome not null`, `verified_at timestamptz not null default now()`, timestamps.
  - **Keys:**
    - `unique (org, id)`, `unique (org, entity, id)`, and `unique (org, entity, id, gateway_account_id)` (for receipts) and `unique (org, entity, id, outcome)` (for the queue);
    - **`unique (org, entity, account_ref, mode, reference)`**, the idempotency key;
    - FK `(org, entity, connection_id, account_ref, mode)` → `paystack_connections` (0120's unique);
    - FK `(org, entity, gateway_account_id, gateway_kind)` → `collection_accounts (…, kind)`;
    - FK `(org, entity, virtual_account_id)` → `virtual_accounts` (a new `unique (org, entity, id)` there).
  - **Checks:**
    - `amount > 0`, `requested_amount is null or requested_amount > 0`, `fees is null or fees >= 0`;
    - `currency ~ '^[A-Z]{3}$'`, `gateway_kind = 'gateway'`;
    - `char_length(reference) between 1 and 200`, `char_length(channel) between 1 and 40`;
    - `outcome = 'receipted'` requires `currency = 'NGN'`.
  - **Indexes:**
    - `(org, entity, paid_at desc)` (card's "last receipt", slice 13's settlement match);
    - partial `(org, checkout_id) unique where checkout_id is not null`;
    - FK indexes.
- **`unmatched_money`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`, `source unmatched_source not null default 'paystack'`;
    - `paystack_transaction_id uuid not null`, `transaction_outcome paystack_transaction_outcome not null default 'queued'`;
    - `amount numeric(14,2) not null`, `currency char(3) not null`, `received_on date not null`;
    - `reason unmatched_reason not null`;
    - `contact_id uuid`, `subscription_id uuid`;
    - `payer text` (≤ 120), `narration text` (≤ 200);
    - `status unmatched_status not null default 'open'`, `personal_data_scrubbed_at timestamptz`, timestamps.
  - **Keys:**
    - `unique (org, id)`;
    - `unique (paystack_transaction_id)` (one per transaction);
    - FK `(org, entity, paystack_transaction_id, transaction_outcome)` → `paystack_transactions (org, entity, id, outcome)`, so only a `queued` transaction has one;
    - FKs `(org, contact_id)` → `contacts`, `(org, subscription_id, entity)` → `subscriptions (org, id, entity_id)`.
  - **Checks:**
    - `transaction_outcome = 'queued'`, `amount > 0`;
    - `status = 'open'` (slice 13 re-creates the check);
    - the lengths above.
  - **Indexes:**
    - `(org, entity, status, received_on)` (the list, oldest first);
    - `(org, contact_id)`, FK indexes.
- **`receipts`:**
  - `paystack_transaction_id uuid` (nullable, a safe add);
  - `recorded_by_user_id` drops NOT NULL;
  - check `receipts_recorder`: `recorded_by_user_id is not null or paystack_transaction_id is not null`;
  - FK `(org, entity, paystack_transaction_id, collection_account_id)` → `paystack_transactions (org, entity, id, gateway_account_id)`, so a Paystack receipt goes only into its own gateway;
  - partial index `(org, paystack_transaction_id) where paystack_transaction_id is not null`.

**`0125_paystack_receipts_guards`** (PR 1, custom):
1. **`receipts_into_gateway` re-created.** A receipt into a gateway requires `paystack_transaction_id`, and that transaction's outcome is `receipted` (DETAIL `account_unavailable`). A receipt with a transaction into a bank account is already refused by the composite FK.
2. **`paystack_transactions_kept`** (before update or delete): refused. Slice 13 re-creates it to allow its settlement columns.
3. **`unmatched_money_kept`:**
   - only `payer` and `narration` change, and only to null with `personal_data_scrubbed_at` set (the NDPA scrub);
   - delete and truncate are refused.
4. **`provider_events_flow`** (before update):
   - **Status moves:** only `received | failed → verified | queued | ignored | failed`; `verified`, `queued` and `ignored` are final;
   - **Final statuses** set `processed_at`;
   - `attempts` only grows, or resets to 0 on **Try again** (`failed` only).
   - 0121's `provider_events_kept` is unchanged.
5. **`journal_entries_source_event`** re-created with `('unmatched_money', 'received')` (NOT VALID, then VALIDATE, as 0115).
6. **`provider_event_scrubbed` extended:** the scrub also nulls the matching `unmatched_money.payer` and `narration` (`scrub.ts` updates both in one transaction).

**`0126_pay_links`** (PR 2, generated):
- **New enum:** `checkout_status` (`open`, `paid`, `expired`, `failed`).
- **`payment_links`:**
  - **Columns:** `id`, `organization_id`, `entity_id`, `subscription_id`, `token_hash bytea not null`, `token_ciphertext bytea not null`, `token_key_id uuid not null`, timestamps.
  - **Keys:** `unique (org, id)`; `unique (token_hash)`; `unique (org, subscription_id)` (one per sale); FKs to subscriptions `(org, subscription_id, entity)` and `organization_data_keys`.
- **`paystack_checkouts`:**
  - **Columns:**
    - `id`, `organization_id`, `entity_id`, `subscription_id`, `link_id`;
    - `connection_id`, `account_ref`, `mode`;
    - `reference text not null` (`'vnt-' || id`), `amount numeric(14,2) not null`, `currency char(3) not null default 'NGN'`;
    - `status checkout_status not null default 'open'`, `attempts smallint not null default 0`, `next_check_at timestamptz`;
    - `expires_at timestamptz not null`, `provider_message text` (≤ 200), timestamps.
  - **Keys:**
    - `unique (org, id)`, `unique (org, entity, id)`;
    - `unique (org, entity, account_ref, mode, reference)`;
    - FKs to the link, the sale, and the connection `(org, entity, connection_id, account_ref, mode)`.
  - **Checks:** `currency = 'NGN'`, `amount >= 100`, `attempts between 0 and 10`.
  - **Indexes:** partial `(next_check_at) where status = 'open'` (the sweep, across organizations); `(org, subscription_id, created_at desc)`.
- **`paystack_transactions.checkout_id`:** FK `(org, entity, checkout_id)` → `paystack_checkouts`.
- **`virtual_accounts.requeried_at timestamptz`** (nullable, a safe add).

**`0127_pay_links_guards`** (PR 2, custom):
1. **`payment_links_kept`:** the token columns change only by data-key rotation (ciphertext and key id together); delete is refused.
2. **`paystack_checkouts_flow`:**
   - only `open → paid | expired | failed`;
   - `amount`, `reference`, the sale, the link and the connection never change;
   - delete is refused.
3. **Rotation:** `rotation.ts` re-seals `payment_links` in batches of 500 (as price sheet links).

**Migration safety:**
- 0124 touches `receipts`, the one large table:
  - one nullable column, no rewrite;
  - one NOT NULL dropped (metadata only);
  - one check, added `NOT VALID` then validated: every existing row has a recorder, so it passes in one scan;
  - one composite FK on a column that is null everywhere (added `NOT VALID`, then validated);
  - one partial index on an all-null column (empty, fast).
- 0125: trigger and function replacements, and one check re-validated on `journal_entries` (one scan, as 0115).
- 0126–0127: empty tables and one nullable column on `virtual_accounts`.
- **Pre-deploy queries for the PR descriptions:** `select count(*) from receipts`; `select count(*), status from provider_events group by 2` (stored events slice 11 left `received`; the first sweep processes them oldest first, 100 a run).
- **Rollback:** the columns are additive. Reverting PR 1's code after Paystack receipts exist leaves receipts the old code can read (the recorder join must be a left join, which PR 1 makes). Revert only while the flag is `internal`.

## 4. Contract (`packages/shared/src/paystack/`, zod)

```ts
unmatchedReason = z.enum(['unknown_account','not_from_vento','currency_not_ngn','amount_differs',
  'no_open_sale','sale_closed','books_locked','before_books_start'])

paystack.unmatched      input  paginationInput.extend({ entityId: id.optional(), reason: unmatchedReason.optional() })
                        output paginated({ id, company: { id, name }, receivedOn, amount, currency, reason,
                          reasonWords, payer: string | null, channel, reference,
                          buyer: { id, name } | null, sale: { id, number } | null })
                        // oldest first; total is the chip's count
paystack.unmatchedItem  input  { id }
                        output row + { paidAt, narration, whatToDo: string, posted: { entryId } | null }
paystack.payLink        input  { subscriptionId }   output { url } | { url: null, why: string }
paystack.requery        input  { subscriptionId, paidOn: isoDate }  // paidOn ≤ Lagos today, ≥ sale date
                        output { status: 'asked' } | { status: 'found', receipts: { id, number }[] }
paystack.retryEvents    input  { entityId }         output { queued: number }
```
- **`companyCard.connection` gains** `payments: { lastReceiptAt: iso | null, stuck: number }`.
- **Receipt reads** (`receipts-read.ts` row and page) gain `paystack: { reference, channel } | null` and `recordedBy: { name } | 'paystack'`.
- **Snapshots:** `statementSnapshot.paymentInstructions` and the reminder facts gain an optional `payUrl: z.string().url().optional()`. It is additive and optional, so stored snapshots still parse.
- **Shared pure code:**
  - `allocateAcross(sales: { id, number, rows: AllocatableRow[] }[], amount)` → `{ receipts: { subscriptionId, lines, credit }[] }` (`payments/allocate-across.ts`);
  - `toKobo` and `fromKobo` in `common/money` (decimal, integer asserted).
- **Errors** (words in `paystack-words.ts`):
  - **NOT_FOUND:** another organization, a company or sale out of scope, a row in a company the member can't see.
  - **CONFLICT:**
    - `no_virtual_account` ("Adaeze Okonkwo has no account at Paystack for Victoria Gardens Dev. Ltd.");
    - `requery_too_soon` (with the time);
    - `not_connected`;
    - `nothing_to_retry`;
    - `link_unavailable` (the reason words: no email, a foreign-currency sale, a sale that's ended, not connected, test mode in production).
  - **BAD_REQUEST:** `date_in_future`, `date_before_sale`.
  - **SERVICE_UNAVAILABLE:** `provider_unavailable` (Requery).
  - **TOO_MANY_REQUESTS:** `requery`, 6 a minute per member.
- **Public routes** (not oRPC, in `PUBLIC_ROUTES`):
  - `GET /pay/:token`;
  - `POST /pay/:token` (form `amount`);
  - `GET /pay/:token/done?reference=`;
  - fake-only `GET /api/fake-paystack/checkout/:reference`, mounted only when `PAYSTACK_TRANSPORT=fake` and never in production.

## 5. Services and code

**Gateway (`integrations/paystack/`, PR 1 and PR 2):**
- `gateway.ts` gains these methods:
  - `verifyTransaction(reference)` and `fetchTransaction(id)` (PR 1), both returning `VerifiedTransaction { id, reference, status, domain, amountKobo, requestedAmountKobo?, feesKobo?, currency, paidAt, channel, customerCode?, receiverAccountNumber?, metadata? }`;
  - `initializeTransaction(input)` → `{ authorizationUrl, reference }` and `requeryDedicatedAccount({ accountNumber, providerSlug, date })` → `{ queued: true }` (PR 2).
- `http.ts`: zod shapes per endpoint, keeping only these fields. The amount stays an integer; `metadata` is accepted as an object or a JSON string (Paystack's sample shows `""`).
- `fake.ts`:
  - A DVA reference `fake-tr-<kobo>-<customerCode>-<n>` verifies to that amount and customer.
  - `initializeTransaction` keeps an in-memory map (same process) and returns `${API_ORIGIN}/api/fake-paystack/checkout/<ref>`. That page offers **Pay** and **Cancel** and redirects to the callback.
  - Words in the key still script failures (`slow`, `rejected`).
- `scripted.ts` queues the new methods' results.
- `money.ts`: `toKobo`, `fromKobo` (re-exported from shared).

**Settling (`modules/finance/paystack/money/`, PR 1):**
- `settle.ts` `settleReference(deps, { organizationId, lineage, mode, reference, eventId?, checkoutId?, signed? })`:
  1. Pick the key (§2 rule 3) and call `verifyTransaction` with nothing held.
  2. Classify (rules 2, 4, 5) into `ignore`, `retry`, `queue(reason)` or `receipt(target)`.
  3. Write in **one transaction**, in the lock order (§12):
     - the reference lock `pg_advisory_xact_lock(hashtextextended('paystack-ref:'||org||lineage||mode||ref, 0))`;
     - if `paystack_transactions` has the reference, mark the event or checkout done and return what exists;
     - otherwise `holdBooks` for the company and each project (sorted), buyer KEY SHARE, `lockForMoney(sorted sales)`;
     - re-read the sales under the lock and re-run `allocateAcross` (or `allocate` for a checkout);
     - check `closedFor`;
     - insert the transaction, then the receipts and allocations (`paystack-receipt.ts`), or the queue row (`unmatched.ts`);
     - `ledgerPost` each source, then `onMoneyChanged`;
     - the checkout `→ paid`, the event `→ verified | queued`.
  4. Return the receipt ids for `deliverReceipt` after commit.
- `paystack-receipt.ts` writes one receipt per sale from `receipt-parts.ts`: number, snapshot ("Paystack", gateway label, reference), allocations, audit by `SYSTEM_ACTOR`.
- `unmatched.ts`: the queue row, its audit `finance.unmatched.queued`, and `ledgerPost({ source: 'unmatched_money' })`.
- `ledger/sources/unmatched-money.ts` (new): Dr `{ bank: gateway }` / Cr `{ role: 'suspense' }`, dims `bank_account`, dated `firstOpenDay`. Registered in the sources map and `catch-up/candidates.ts`.
- `events.ts`:
  - `processEvent(deps, org, eventId)`: the in-process follow-up. A semaphore of 4 per process; never rejects; a non-charge event is `ignored` with no call.
  - `processDueEvents(deps, { limit, budgetMs, entityId?, contactId? })`: claims `FOR UPDATE SKIP LOCKED`, `order by received_at`, `received` older than 30 s or `failed` due. The sweep and Requery both use it.
- `retry-events.ts`: **Try again**.
- `read-unmatched.ts`: the list and the item, with `whatToDo` per reason (§7).
- `webhook.ts` (route): `insert … on conflict do nothing returning id`, then `setImmediate(() => deps.followUp(org, id))` for a new row. Wired in `app.ts` with the transport, mailer and storage. No Finance import in the route.

**Links, checkouts and Requery (PR 2):**
- `money/pay-links.ts`:
  - `payLinkFor(tx, ctx, sale)`: printable check (rule 12), then insert `on conflict (org, subscription_id) do nothing`, sealed with `sealValue` field `payment_link`, then the URL;
  - `payLinksFor(tx, org, sales)` for a reminder batch: one read, one insert, never per sale.
- `money/checkout.ts`:
  - `startCheckout(deps, token, amount)`: the checkout row, then Initialize outside the transaction, then a redirect URL or a failure page;
  - `finishCheckout(deps, token, reference)`: `settleReference` with an 8 s budget, then the result page state.
- `money/checkout-sweep.ts`: open checkouts due a check; verify and settle, or expire.
- `money/requery.ts`: rule 14.
- `public/pay.routes.ts` and `pay-html.ts`:
  - **Order per request (as the price sheet):** token shape, then rate limits (30 a minute per IP; 60 an hour per link; POST 10 an hour per link), then one read by token hash, then the live checks (flag, connection, sale takes money, buyer email), then render.
  - `Cache-Control: no-store`, no cookie, no session. The buyer's name and email are never on the page; the done page masks the email.
- **Documents:** `statement-snapshot.ts` and `reminders/reminder-facts.ts` take `payUrl` from `payLinksFor`. `documents/pdf/statement.tsx` prints "Pay by card: <url>" under *How to pay*. The reminder templates get a **Pay now** button and the URL in text.

**Sweep (`platform/cli/finance.ts`):** after `cancelUnsent`, in this order:
1. Events (PR 1): every organization, never gated, 100 a run within 30 s.
2. Paystack receipts with no PDF from the last 24 hours (PR 1).
3. Checkouts due (PR 2, `finance.paystack` only).
4. Slice 11's virtual accounts.

It prints counts only.

**Home and the card (PR 1):**
- `finance/home.service.ts` queue item "2 payments in Unmatched money in · ₦3,100,000.00" (Finance view, the location filter), linking `/finance/unmatched`.
- `paystack/read.ts`: `payments.lastReceiptAt` from the transactions index, `stuck` from `provider_events` given up.

**Performance (budgets; measured in each PR):**

| Read or write | Budget | World |
|---|---|---|
| Webhook to 200 | unchanged, 50 ms p95 | the follow-up runs after the response |
| `settleReference` DB time, two sales | 150 ms | 60,000 sales, 500,000 receipts |
| Event payment to receipt, in-process, fake | under 2 s | |
| Sweep batch of 100 events against the fake | 5 s | 200,000 stored events |
| `paystack.unmatched` p95 | 100 ms | 5,000 open of 50,000 transactions |
| `GET /pay/:token` server time p95 | 150 ms | |
| Reminder batch of 500 with pay links | one extra read and one insert | |

## 6. Permissions

| Procedure | Module × action | Default roles | Limits |
|---|---|---|---|
| `paystack.unmatched`, `.unmatchedItem` | `finance.view` | Owner, Admin, Finance, Viewer | The member's companies; project-limited members see none |
| `paystack.requery`, `.retryEvents` | `finance.create` (the spec's "resolve unmatched money" level) | Owner, Admin, Finance | The sale's or company's scope; two-step as Finance already needs |
| `paystack.payLink` | `sales.view` | Every role with Sales view | The sale in scope (Sales' rules, projects included) |
| Home queue item | `finance.view` + `finance.paystack` | | Location filter |
| Webhook, `/pay/*` | none (public: signature, or token) | | Organization from the connection or the link's row |

- Missing permission answers FORBIDDEN with "Only … can" words. Another organization's or an out-of-scope company's row answers NOT_FOUND.
- **Automatic receipts** need no maker-checker: no person decides anything, and Vento only records money Paystack confirms.
- **Reversing a Paystack receipt** is the normal *Reverse receipt* approval (`finance.receipt.reverse`). The recorder exclusion doesn't apply (there's no recorder); the approver still can't be the asker.
- The procedure-guard, isolation and permissions-matrix walks gain the five procedures. The three public routes go in the public-route list with their own route tests.

## 7. UI

| Screen | SCREENS | Board | Route |
|---|---|---|---|
| **Unmatched money in** (list + read-only detail) | row 173 (changed) | UnmatchedReceipts, UnmatchedMobile (+ Dark) | `/finance/unmatched?entity=&reason=&item=` |
| Receipts list: *Unmatched money in · 2* link | Receipts row | Receipts board's header | existing |
| Receipt page: "From Paystack · ref … · Card" and "Recorded by Paystack" | Receipt detail row | existing | existing |
| Sale page payments card: *Pay by card* · **Copy payment link**; ⋯ **Check for a missed transfer** on *Pay by transfer* | row 129 | none for the lines | existing; sheet `?sheet=requery` |
| Integrations card: *Payments* line, **Try again** | row 284 | SetIntegrations (no such row) | existing |
| Public pay page, result page | **new row** under §10 Buyer portal: "Card payment link (public)" | none (BuyerPortalMobile's Pay now is the portal's) | `/pay/:token`, `/pay/:token/done` (server HTML) |
| Statement PDF, reminder email: *Pay by card* | rows 308, 316 | layout kept | PDF and email |
| Finance home queue item | Finance home row | HomeFinance | existing |

**Unmatched money in** (`features/finance/unmatched/`):
- **Header:** "← Receipts · Unmatched money in" · "Paystack payments we couldn't place for certain. Each is held in suspense until it's matched." Count and total: "2 payments · ₦3,100,000.00".
- **Table** (DataTable, server-paginated, 25 a page, oldest first): date · From ("Paystack · Victoria Gardens Dev. Ltd") · payer · amount · reason chip. Filter chips by reason. The company switcher applies.
- **Detail** (side sheet, full screen on phones):
  - the facts: paid at, channel, reference with **Copy**, payer, narration, the buyer and sale when known (links);
  - the reason words and **what to do**. For example:
    - `sale_closed`: "SUB-0098 was cancelled on 12 Dec 2026. Matching this to another sale comes with the next Finance update; until then it's held in suspense.";
    - `currency_not_ngn`: "Paystack took $100.00. Vento Real Estate takes naira only through Paystack. Refund it in Paystack.";
    - `books_locked`: "Paid on 28 Oct 2026, and October is locked. It's held in suspense from 1 Nov 2026.".
  - No match buttons (slice 13). Departures go in CHANGES.
- **Empty:** "Nothing to match. Money that can't be matched for certain waits here." (spec). **Loading** is a skeleton; **error** shows **Try again**.

**Sale page:**
- *Pay by card* · **Copy payment link** shows when `payLink` returns a URL. Otherwise nothing shows, or for Finance a muted reason ("No email for Adaeze, so card links can't be sent.").
- **Check for a missed transfer** opens a small sheet: *Paid on* (today, pre-filled), then **Ask Paystack**, then the result words as a toast and inline. The too-soon words disable the button with the time.

**Integrations card:** *Payments* "Last receipt 2 min ago", or "No payments yet". In rose, "2 payments couldn't be checked with Paystack" with **Try again** (Finance create).

**Pay page** (server-rendered with `page-frame.ts`, no web bundle):
- the company's logo and colours;
- "Pay Victoria Gardens Dev. Ltd" · "SUB-0142 · Unit C-09 · Victoria Gardens";
- "Due now ₦2,479,167.00" (or "Next due 5 Jan 2027 · ₦2,479,167.00");
- the amount field, then **Pay ₦2,479,167.00**;
- "Paystack processes this payment. Your receipt is emailed to you.";
- the company's transfer account(s) under "Or pay by transfer".
- **Errors** under the field: "Enter at least ₦100.00." / "That's more than the ₦12,400,000.00 left on this sale."
- **The done page:** received (with the receipt number and masked email), confirming ("We're confirming your payment with Paystack. Your receipt will be emailed."), or not completed (**Try again**).
- **Dead links:** the neutral 404.
- Works at 375 px with 44 px targets and in dark mode (`prefers-color-scheme`).

**Reuse:**
- `features/finance/receipts/receipts-page.tsx`, its `receipts-table.tsx` pattern and `receipts-search.ts`;
- `SheetFrame`, `StatusBadge` and `DataTable` (`@vento/ui`);
- the company switcher;
- `features/finance/subscription/payments-card.tsx`;
- the copy button from the share-link sheet;
- `features/integrations/paystack/paystack-card.tsx`;
- `public/page-frame.ts`.

**Departures from the boards (CHANGES):**
- Paystack items only; no *Bank lines* tab until slice 14.
- No "N possible" suggestions.
- No match panel, **Not a buyer payment** or **Split across buyers** (slice 13; Split is R2 per spec Q13).
- "Receipt to send … WhatsApp + email" waits for WhatsApp.

**Budgets:**
- The Unmatched route chunk ≤ 30 KB gzip, lazy.
- The sale page's requery sheet lazy (≤ 8 KB).
- **No shell additions:** no new nav item (reached from Receipts and Home), and the Home queue item is one more row from the API (a few hundred bytes of words at most). The Home bundle stays under 185.3 KB (today 184.9 of 200).
- No new dependency.

## 8. Files

**packages/shared**
- `src/paystack/money-schema.ts` (+test), `money-words.ts` (+test: every reason and refusal), `contract.ts` (five procedures), `index.ts`.
- `src/payments/allocate-across.ts` (+test); `src/common/money.ts` (`toKobo`, `fromKobo` +test).
- `src/payments/statement-schema.ts`, `reminder-words.ts` (optional `payUrl`); `src/payments/receipts-schema.ts` (`paystack`, `recordedBy`).
- `src/ledger/enums.ts` (`unmatched_money` · `received`); `src/audit/labels.ts`, `actions.ts` (`finance.unmatched.queued`, `finance.paystack.requeried`, `finance.paystack.events_retried`); `src/common/errors.ts`; `src/contract.ts`.

**apps/api**
- `drizzle/0124_paystack_receipts.sql`, `0125_paystack_receipts_guards.sql` (PR 1); `0126_pay_links.sql`, `0127_pay_links_guards.sql` (PR 2); meta.
- `src/db/schema/paystack.ts` (two tables, then two more; enums), `receipts.ts` (column, check, FK), `index.ts`.
- `src/integrations/paystack/gateway.ts`, `http.ts` (+tests), `fake.ts` (+tests), `scripted.ts`, `money.ts`, `webhook.ts` (`followUp`), `fake-checkout.routes.ts` (PR 2, fake only, +test that it's absent in production).
- `src/modules/finance/paystack/money/` (new): `settle.ts`, `classify.ts`, `paystack-receipt.ts`, `unmatched.ts`, `events.ts`, `retry-events.ts`, `read-unmatched.ts`, `money.router.ts` (PR 1); `pay-links.ts`, `checkout.ts`, `checkout-sweep.ts`, `requery.ts` (PR 2); `money.test-world.ts`.
- `src/modules/payments/receipt-parts.ts` (moved helpers), `receipts.service.ts` (imports them), `receipts-read.ts` (left join the recorder, `paystack`), `receipt-snapshot.ts` (Paystack recorder and reference), `receipt-delivery.ts` (system context).
- `src/modules/ledger/sources/unmatched-money.ts`, `sources/index` registration, `catch-up/candidates.ts`.
- `src/modules/finance/paystack/read.ts` (payments line), `scrub.ts` (queue fields), `paystack.router.ts`.
- `src/modules/finance/home.service.ts` (queue item).
- `src/public/pay.routes.ts`, `pay-html.ts` (PR 2); `src/app.ts` (deps, routes); `src/router.ts`.
- `src/modules/payments/statement/statement-snapshot.ts`, `reminders/reminder-facts.ts`, `src/documents/pdf/statement.tsx`, the reminder templates (PR 2).
- `src/pii/rotation.ts` (`payment_links`), `src/platform/cli/finance.ts` (sweep steps), `src/platform/cli/pii.ts` (counts).
- `src/test/factories.ts` (`paystackEvent`, `signedBody`), `e2e-paystack.ts` (states `connected`, `pay-link <sale>`), `isolation.test.ts`, `permissions-matrix.test.ts`, `procedure-guard.test.ts`, `module-boundaries.test.ts` (no new opener).

**apps/web**
- `src/routes/_app/_shell/finance/unmatched.tsx` (new).
- `src/features/finance/unmatched/` (new): `unmatched-page.tsx` (+test), `unmatched-table.tsx`, `unmatched-item-sheet.tsx` (+test), `unmatched-queries.ts`, `unmatched-search.ts` (+test), `unmatched-words.ts`, `unmatched.fixture.ts`.
- `src/features/finance/receipts/receipts-page.tsx` (the link), `receipt-cards.tsx` / `receipt-header.tsx` (Paystack facts).
- `src/features/finance/subscription/payments-card.tsx` (+test), `requery-sheet.tsx` (new, lazy).
- `src/features/integrations/paystack/paystack-card.tsx` (+test).
- `src/features/finance/home/finance-home-words.ts` (queue words).
- `scripts/bundle-check.mjs` (the Unmatched chunk).
- `e2e/finance/paystack-webhook.spec.ts`, `paystack-money-click.spec.ts` (new).

**docs:** §11.

## 9. Tests

**No test calls Paystack** (slice 11's network guard). Webhook bodies are signed in the test with the key the test typed. e2e runs `PAYSTACK_TRANSPORT=fake`.

**Shared:**
- `allocateAcross`:
  - two sales by due date;
  - a tie broken by sale number;
  - credit on the last sale reached;
  - nothing owed means the newest sale;
  - no sales;
  - exact to the kobo with ₦0.01 rows.
- `toKobo` and `fromKobo` round-trip, refusing non-integers.
- Old statement and reminder snapshots parse.

**Gateway:**
- `http.test.ts`: verify success, abandoned, 404, 401, 429 and timeout; fetch by id; initialize; requery; `metadata` as a string or an object; amounts as integers.
- `fake.test.ts`: the DVA reference grammar, the checkout map, and failures scripted by words in the key.

**Settling (`money.settle.test.ts`, through the real services with `scriptedGateway`):**
- A DVA `charge.success` gives one receipt into the gateway, Dr 1180-01 / Cr 2200, audit by System, recorder null, snapshot "Paystack", the PDF and email after commit, and the event `verified`.
- Two sales give two receipts, one transaction, one reference.
- Credit on the last sale.
- A completed sale takes credit.
- An offered sale with KYC verified is activated by `onMoneyChanged`.
- **Queue reasons, each with its row and words:** an unknown account; a card payment without a checkout; another organization's checkout id in the metadata (`not_from_vento`); USD (no posting); an amount that differs from the payload or the checkout; no open sale; a closed checkout sale; a locked month (posted on the first open day); on the start date (before start); books not started (no posting, then the catch-up posts it).
- **Ignored:** a non-charge event (no call), Paystack `abandoned`, a domain mismatch, and test mode with live keys on.
- **Retry:** a timeout or 5xx backs off; 8 tries end in given up; **Try again** re-queues; a 401 flags `key_rejected`; a 404 on verify falls back to fetch by id.
- **Key choice:** a replaced connection's event verifies with the lineage's live key, and the gateway comes from the lineage.

**Races and idempotency (`money.races.test.ts`, real Postgres, parallel transactions):**
- The same reference from the webhook follow-up, the callback, the sweep and Requery at once gives one transaction, one set of receipts, and one email each.
- Two sweeps never claim one event (SKIP LOCKED).
- A crash after the claim leaves the event due later.
- A crash after commit before delivery: the sweep delivers the PDF.
- The same event delivered twice is one row and a no-op.
- Two events with different references for one buyer at once: both receipted, allocations consistent (the second sees the first's rows).
- Out of order: an `ignored` event first, then `charge.success`.
- **Lock order** (`money.lock-order.test.ts`, modelled on `receipts.lock-order.test.ts`), a settle against each of:
  - a manual Record receipt on the same sale;
  - KYC verify;
  - the lapse sweep;
  - a reschedule approval;
  - an ending;
  - the catch-up's exclusive company lock.

  Each finishes with no deadlock and with committed reads.

**Database guards (`money.guards.test.ts`, raw SQL):**
- A gateway receipt without a transaction is refused.
- A transaction receipt into a bank account is refused (FK).
- A receipt on a `queued` transaction is refused.
- A receipt with neither a recorder nor a transaction is refused.
- `paystack_transactions` update and delete are refused.
- A second queue row for one transaction is refused, and so is a queue row on a `receipted` transaction.
- Illegal `provider_events` moves are refused.
- The journal pair check accepts `unmatched_money` · `received` only.
- The scrub nulls the queue's payer and narration only.

**Isolation (`isolation.test.ts` and per procedure):**
- Another organization's unmatched id, sale and company give NOT_FOUND on all five procedures.
- A member limited to company A sees only A's rows and count.
- **A webhook for organization A whose body names organization B's checkout, contact or sale never writes into B** (the organization is the connection's). B's pay link token never opens A's sale.

**Links, checkouts and Requery (PR 2):**
- **Printable:** each condition (NGN, sale takes money, live connection, live mode with live keys on, flag, buyer email).
- A link is created once, and a reminder batch makes one read and one insert (counting DB).
- An issued statement is unchanged.
- **The pay page:**
  - the amount limits;
  - the pre-filled due-now amount;
  - Initialize failing (a page, nothing paid);
  - a redirect host not allowed (refused);
  - the done page in each state;
  - each dead cause gives the same 404 and the same timing class;
  - rate limits give 429;
  - no cookie or session;
  - the buyer's name and email never in the HTML (masked on done).
- **The checkout sweep:** checks at 2, 10 and 60 minutes, then expiry; a payment verified after expiry still settles.
- **Requery:**
  - no virtual account;
  - too soon, with the time;
  - stored events run first and the call is skipped when they made receipts;
  - Paystack down (`provider_unavailable`, `requeried_at` kept so it isn't hammered);
  - the audit has no number.
- **Rotation** re-seals links.

**Web (Vitest + Testing Library):**
- The Unmatched list (empty, loading, error, chips, pagination) and the detail per reason.
- The Receipts link with a count.
- The payments card with and without a link, and the requery sheet (too soon, found, asked).
- The Integrations payments line and **Try again**.
- A receipt page with Paystack facts.

**e2e (Playwright, fake):**
- **The world:** slice 11's Harbour Close Homes with company A connected (state `connected`). Adaeze (SUB-0142, one overdue row), Emeka (two sales), a buyer with a cancelled sale. All fictional.
- **`paystack-webhook.spec.ts`** (J-FIN-02 steps 2–4):
  1. A signed transfer to Adaeze's account; RCT on SUB-0142 within 10 s (poll the sale page); the receipt page says "Recorded by Paystack".
  2. Emeka's transfer gives two receipts with one reference.
  3. The same body again changes nothing; a bad signature gets 401.
  4. An unknown account and the cancelled sale appear in *Unmatched money in* with their reasons, and Receipts shows "· 2".
  5. A card payment: the pay link from the sale page's **Copy payment link**, the pay page, the fake checkout **Pay**, then the done page "Payment received", then the receipt.
- **`paystack-money-click.spec.ts`:** every control:
  - the Unmatched chips, a row, the detail, Copy reference, links to buyer and sale, pagination, phone layout, dark mode;
  - Copy payment link; Check for a missed transfer (asked, then too soon);
  - the pay page's amount errors and Cancel at the fake checkout ("Payment not completed" → **Try again**);
  - **Try again** on the card after a scripted `slow` key.

## 10. PRs and build order

| PR | Branch | Builder | Contents | Size (non-test / with tests) |
|---|---|---|---|---|
| 1 | `feat/paystack-receipts-api` | payments (finance reviews the posting) | Shared contract and pure code (pushed first); 0124, 0125; verify and fetch on the gateway; `receipt-parts.ts`; settle, classify, Paystack receipts, the queue and its posting, the catch-up candidate, events (in-process and sweep), retry, delivery sweep; read-unmatched, card payments line, home item; router; tests and perf | ~1,300 / ~3,400 |
| 2 | `feat/paystack-pay-links-api` (on 1) | payments | 0126, 0127; initialize and requery on the gateway; pay links, checkout, public `/pay` routes and the fake checkout; checkout sweep; pay link on statements and reminders; `payLink`, `requery`; rotation; tests and perf | ~1,000 / ~2,600 |
| 3 | `feat/paystack-money-web` (on 1's shared commit, then 1 and 2) | frontend | Unmatched money in, Receipts link, receipt page facts, payments card lines and requery sheet, Integrations payments line, Home words; web tests; budget | ~800 / ~1,500 |
| 4 | `feat/paystack-money-e2e` (on 3, after 2) | frontend | The e2e world states, both specs, docs (§11) | ~350 + docs |

**Parallel:**
- PR 1 pushes `packages/shared` first. §4 is complete in that commit, PR 2's procedures included, so PR 3 builds against it while PRs 1–2 are reviewed.
- PR 2 starts in its own worktree and test database once PR 1's schema commit lands.
- **Devops alongside PR 2:**
  - route `/pay/*` to the API on the customer host (as `/p/`);
  - confirm `/api/webhooks/*` routing on staging;
  - set `PAYSTACK_CHECKOUT_HOSTS` if Paystack's checkout host differs (default `checkout.paystack.com`).
- **Alongside PR 1:** the RUNBOOK row for the sweep's new steps. No new cron line (the same command).
- One fix pass per PR by the same builder. The ui-designer reviews Unmatched money in, the pay page and the requery sheet before PR 3 opens.
- **Staging (before PR 4 merges):** the PR 1 builder runs a real test-mode transfer with Paystack's demo bank app and a test card through the pay page. They confirm every *unverified* point in §12 and record it in the skill.

## 11. Docs at ship (PR 4)

- **SCREENS:**
  - Row 173 is built for Paystack's part (list and detail; resolve slice 13, statements slice 14), with the departures.
  - A new row "Card payment link (public pay page)", built, no board.
  - Rows 129, 284, 308 and 316 note the pay link, *Check for a missed transfer* and the payments line. Receipts' row notes the link and the Paystack facts.
- **CHANGES:** §7's departures; the pay page following the price sheet's frame rather than a board.
- **DOMAIN.md:**
  - *Paystack transaction* (one per verified reference; receipted or queued);
  - *Payment link* (one per sale, printed only while it can take money);
  - *Checkout*;
  - *Check for a missed transfer* (Requery, once every 10 minutes);
  - *Unmatched money in* amended with the reasons, and "resolved in slice 13";
  - *Receipt* amended: "Recorded by Paystack", one receipt per sale reached sharing the reference;
  - *Provider event* statuses.
- **Spec:**
  - Line 226 gains "*as built*: settled once per reference (0089); a card payment link per sale (0090); test-mode money never receipted in production; the portal's Pay now with the portal (Q3)".
  - The fee wording per Q1.
- **Decisions:** 0089 and 0090 (text below) with README rows. 0088's "stays below `pilot` until slice 12" and RUNBOOK §17's "until slice 12" become "until slice 13" if Q5 is accepted.
- **Skill** (`.claude/skills/paystack/SKILL.md`):
  - the gateway's new methods and the fake's reference grammar;
  - settle-by-reference and the lock order;
  - the checkout reference `vnt-<uuid>` (replacing `inst_…_…`, which Paystack's charset refuses);
  - verify then settle, and test mode ignored in production;
  - Requery;
  - the confirmed and still-unverified points.
- **Journeys:**
  - J-FIN-02 step 2 built: "Adaeze transfers ₦2,479,167 to her own account, or pays by card from the link on her statement or reminder (the portal's **Pay now** comes with the portal)".
  - Step 3 built as shipped, with "recorded by Paystack", "two receipts with one reference" and "**Check for a missed transfer**".
  - Step 4 built up to the queue with reasons; **Find buyer → Match and issue receipt** stays draft (slice 13).
  - Test `e2e/finance/paystack-webhook.spec.ts` and `paystack-money-click.spec.ts`.
  - *Watch for* gains "test payments in production (ignored)", "a card payment made outside Vento's link (queue)" and "Paystack down (retried; **Try again** on the card)".
  - Update the journeys README row.
- **Help:**
  - `finance/paystack-payments.md`: how transfers and cards become receipts, what the buyer gets, "Recorded by Paystack", two sales, **Check for a missed transfer**, **Try again**, don't record virtual-account transfers by hand;
  - `finance/unmatched-money-in.md`: each reason and what to do.
  - Each gets a `docs/help/README.md` row and a `HELP_CATALOG` entry (`finance.paystack`) with `help.test.ts` cases. `statement-of-account.md` gains *Pay by card*.
- **RUNBOOK:**
  - `finance paystack-sweep`'s new steps, and what happens if it stops: payments wait as stored events, nothing is lost for 72 hours of Paystack retries and indefinitely once stored, and the first run catches up oldest first;
  - check queries for stuck events and open checkouts;
  - `/pay/*` routing;
  - test mode in production is ignored by design.
- **CHANGELOG:** "Paystack (early access): payments into buyers' own accounts and card payments from a link on statements and reminders now become receipts automatically, emailed to the buyer. Anything uncertain waits in Unmatched money in with the reason."

### Decision 0089 (full text)

```
# 0089 · Paystack money is settled once per transaction reference, into receipts or the queue

- **Date:** 2026-12-30
- **Status:** proposed (Finance slice 12 plan). Builds on 0042, 0043, 0056, 0064, 0087, 0088.

## Context
A Paystack payment reaches Vento Real Estate in up to four ways: the webhook, the buyer returning
from checkout, the per-minute sweep, and a person asking Paystack to requery a virtual account.
Any of them can run at the same time as another, and Paystack retries webhooks for 72 hours. The
signed webhook proves who sent it, not that the payment still stands, so the spec asks to verify
each transaction. A transfer can cover several of a buyer's sales. Some money can't be placed for
certain: an unknown account, a closed sale, a locked month, a foreign currency. Receipts until now
were always recorded by a person, with an idempotency key from the browser.

## Decision
- The unit of work is the transaction reference within a Paystack account (lineage) and mode.
  `settleReference` verifies it with Paystack outside any transaction, then, in one transaction
  that first takes an advisory lock on the reference, inserts a `paystack_transactions` row
  (unique on organization, company, lineage, mode and reference) and writes either the receipts
  or one `unmatched_money` row. A second caller finds the row and returns what the first made.
- Every caller (webhook follow-up, checkout callback, sweeps, Requery) goes through it. Events and
  checkouts are only bookkeeping of the attempt (the record is the queue, 0064).
- Money to a virtual account is allocated across the buyer's open naira sales in that company,
  oldest due first; each sale reached gets one receipt sharing the reference; what's left is
  credit on the last sale reached. A card checkout pays its own sale.
- Anything not certain goes to Unmatched money in with a reason, never guessed: posted Dr the
  gateway's clearing account / Cr suspense once the books have started, dated the first open day.
- Paystack's receipts have no recorder: `recorded_by_user_id` is null only when the receipt names
  its Paystack transaction, they go only into that transaction's gateway (composite key), audited
  by the system actor, and shown as "Recorded by Paystack".
- Test-mode money never becomes a receipt or a queue row where live keys are on (production).
- Lock order: the reference lock, the company posting lock, projects, the buyer, the sales,
  books settings, the chart. No network call inside a transaction.

## Consequences
- Duplicates and races cost a lock wait and a read, never a second receipt.
- A Paystack receipt reads and reverses like any receipt; reversing one is the normal approval.
- Slice 13 posts fees and links settlements from `paystack_transactions`, and resolves the queue.
- Readers of `receipts.recorded_by_user_id` must left-join.

## Alternatives considered
- Key on the event: a callback and a webhook for one payment have different events and would both receipt.
- Go through `recordReceipt`: it is built for a person (request key, allocation digest, duplicate prompt) and refuses card.
- Trust the signed webhook without verifying: a replayed or later-reversed payment would receipt.
- Put uncertain money on the buyer's credit: guesses with buyers' money, against the spec.
- A system user row as recorder: a fake person in every "recorded by" and every exclusion rule.
```

### Decision 0090 (full text)

```
# 0090 · A card payment link is a per-sale public page that starts a Paystack checkout with our own reference

- **Date:** 2026-12-30
- **Status:** proposed (Finance slice 12 plan). Builds on 0037, 0044, 0088, 0089.

## Context
The spec puts a card payment link on statements and reminders, and Pay now in the buyer portal,
which doesn't exist yet. A Paystack checkout link expires and is bound to one amount, while a
statement is kept and forwarded. Paystack needs the buyer's email, and the money must come back
to the right sale for certain.

## Decision
- One link per sale (`payment_links`): a 128-bit token, kept as its hash and a sealed copy (0044's
  model), made the first time a document or the sale page needs it. It opens Vento's own public page,
  never a Paystack URL.
- The page shows the company, the sale number, unit and what's due, never the buyer's name or email.
  Paying creates a `paystack_checkouts` row and calls Initialize Transaction with reference
  `vnt-<checkout id>`, the amount in kobo, NGN, the buyer's email and the checkout in metadata, then
  redirects to Paystack's checkout host only.
- The return page and the sweep settle through 0089; a checkout's money pays its own sale, and an
  amount that differs goes to the queue.
- It is printed and opens only while it can take money: a naira sale that takes receipts, the
  company's live connection (live mode where live keys are on), `finance.paystack`, and a buyer
  email. Every other case is the same neutral 404. Issued documents keep what they printed.
- The portal's Pay now reuses the checkout service.

## Consequences
- A forwarded statement lets anyone pay toward the sale, never see who the buyer is.
- Links never expire by themselves; replacing a leaked link is a follow-up.
- One public route more to rate-limit and monitor.

## Alternatives considered
- Print Paystack's authorization URL: expires and fixes the amount.
- A Paystack Payment Page per company: payments arrive without our reference and can't be matched for certain.
- A token per instalment: a new link on every document, and allocation is oldest due first anyway.
- Wait for the portal: statements and reminders, where buyers actually are, would have no card option.
```

## 12. Risks

- **Paystack behaviour that isn't documented** (each *unverified*; confirmed on staging before PR 4, recorded in the skill):
  - whether Verify works with the reference of a transfer to a virtual account (fallback: fetch by `data.id`);
  - the full `charge.success` payload for a DVA transfer (the docs show only `authorization` with `channel: dedicated_nuban`, `receiver_bank_account_number`, `sender_name` and `narration`), and whether it carries `customer.customer_code`;
  - `requested_amount` versus `amount` when charges are passed to the buyer;
  - the `status` values (only `success`, `failed` and `abandoned` are named; `reversed` isn't);
  - the checkout host and channel names;
  - metadata as an object or a string;
  - Requery's `date` being required, and what it answers;
  - whether a rotated key can still verify;
  - money to a deactivated or retired virtual account.

  Wrong guesses fail safe: an unmatched shape goes to the queue, and a failed verify retries, then shows on the card.
- **Double receipting:**
  - **Webhook, callback, sweep and Requery racing:** all go through one reference lock and the unique key on `paystack_transactions` (0089), with race tests.
  - **Paystack's own retries:** the event's unique key.
  - **A person recording a virtual-account transfer by hand** as well as Paystack: Record receipt can't pick the gateway, but a person could record it into a bank account. The help article says not to; detecting it is a follow-up.
  - **Our checkout reference** is never reused (one per checkout row).
- **Amount and currency.** Amounts are integer kobo converted with the decimal library only. Any difference between the payload, the verify result and the checkout goes to the queue. Non-NGN goes to the queue with no posting. A buyer may pay more than the balance by transfer, and it becomes credit (spec).
- **Fees.** The buyer is credited the gross amount, and slice 13 posts the fee (Q1). Until then 1180 exceeds Paystack's balance by the fees, acceptable while `internal`.
- **Refunds, reversals and chargebacks are out of scope.** `refund.*` and `charge.dispute.*` are stored and `ignored`. A Paystack refund leaves clearing overstated until slice 13's settlement check flags it. A dispute is handled as a normal receipt reversal.
- **Lock order** (§2 rule 1, 0089): reference lock, company posting lock (shared), projects sorted (KEY SHARE), buyer (KEY SHARE), sales (FOR UPDATE, sorted), checkout, event, books settings, chart. The claim and Requery transactions hold only their own row. No network call inside a transaction. Tested against every money writer.
- **Stored events from slice 11.** Internal organizations' test payments since slice 11 are processed oldest first by the first sweep. In test mode outside production they become receipts, so the owner should expect them on internal organizations.
- **Load.** A burst of webhooks is capped by the in-process semaphore of 4; the rest wait for the sweep (100 a run). At about 150 ms of DB time per settle, one minute of the sweep covers several hundred payments.
- **The queue can't be cleared until slice 13.** Suspense grows while internal. The close checklist item arrives with resolve.
- **NDPA.** Payer names and narrations are copied to the queue for matching and are covered by the scrub. The pay page shows no buyer details.
- **Public pay page abuse.** Rate limits per IP and link. A checkout is only created from a valid token. Nothing is charged without the buyer at Paystack.

## 13. Questions for the owner

Only real decisions are listed.

1. **Paystack's fee and what the buyer is credited.** *Real decision* (spec: "Buyer credited gross"; Paystack can be set to pass charges to the customer).
   - **Recommend:** the company bears Paystack's fee, and the buyer is credited what they meant to pay: the full transfer, or the checkout's amount. If Paystack charged the buyer extra (charges passed on), the extra is kept on the transaction and never credited; slice 13 posts it with the fee. An amount below what was asked goes to the queue.
   - **Why:** a buyer's contract balance shouldn't move with a processor's fee, and the spec already credits gross. Passing charges on is the company's Paystack setting, so Vento handles both without a setting of its own.
2. **Resolving Unmatched money in.** *Real decision* (the spec puts resolve in slice 13; this slice fills and shows the queue).
   - **Recommend:** keep resolve (**Find buyer → Match and issue receipt**, **Leave for later**) in slice 13 with fees and settlements, at `finance.create` with no approval as the spec says. Slice 12 ships the queue read-only.
   - **Why:** slice 12 is already the largest Paystack slice, and resolve needs `receipts.unmatched_money_id` and a Dr suspense / Cr 2200 posting that belong with slice 13's ledger work. While the flag is `internal`, only internal organizations' test money waits. The alternative is pulling it forward as a PR 3 (about +700 lines), delaying web and e2e by one PR.
3. **Where Pay now lives.** *Real decision* (the spec names the portal's **Pay now**; the portal isn't built).
   - **Recommend:** this slice ships the card link on statements, reminders and the sale page (Copy for WhatsApp). The portal's **Pay now** comes with the portal brick, reusing the same checkout service.
   - **Why:** a portal needs buyer sign-in, its own screens and its own spec. The link reaches buyers today through the documents they already get.
4. **What a buyer can pay from a link.** *Real decision.*
   - **Recommend:** the amount is pre-filled with what's due now (else the next due), and the buyer may change it, at least ₦100.00 and at most the sale's remaining balance.
   - **Why:** part-payments are normal for off-plan buyers, and allocation is oldest due first anyway. The cap stops accidental overpayments by card, while transfers above the balance still become credit as today.
5. **When `finance.paystack` leaves `internal`.** *Real decision* (slice 11 said "until slice 12").
   - **Recommend:** keep it `internal` through slice 12 and move it to `pilot` when slice 13 ships, after counsel confirms slice 11's Q1 and a real test-mode run on staging confirms §12's unverified points.
   - **Why:** without slice 13, fees and settlements don't post, so Paystack clearing never agrees with Paystack, and queued money can't be resolved. A pilot customer's accountant would see a clearing account that doesn't reconcile and suspense they can't clear.

## Sources and policies relied on

Checked 30 Dec 2026. As in slice 11, paystack.com/docs refuses automated reads, so the same pages were read on docs-v2.paystack.com, which may lag the main site.

- **Dedicated virtual accounts:** https://docs-v2.paystack.com/docs/payments/dedicated-virtual-accounts/:
  - the `authorization` object of a DVA charge (`channel: "dedicated_nuban"`, `receiver_bank_account_number`, `receiver_bank`, `sender_name`, `sender_bank_account_number` masked, `narration`);
  - **Requery**: `GET /dedicated_account/requery` with `account_number`, `provider_slug`, `date` (yyyy-mm-dd), "You're only allowed to requery a dedicated virtual account once every ten minutes"; if pending transactions are found, "a transaction is created and a webhook is sent";
  - `charge.success` is the event for received transfers;
  - nothing about deactivated accounts.
- **Transaction API:** https://docs-v2.paystack.com/docs/api/transaction/:
  - `POST /transaction/initialize` (`email`, `amount` in the currency's subunit, `currency`, `reference` "Only `-`, `.`, `=` and alphanumeric characters allowed", `callback_url`, `metadata` "a stringified JSON object", `channels`); response `authorization_url`, `access_code`, `reference`;
  - `GET /transaction/verify/:reference`: `status`, `reference`, `amount`, `fees`, `requested_amount`, `paid_at`, `channel`, `currency`, `domain`, `metadata`, `customer.customer_code`, `authorization`; the ID "as a unsigned 64-bit integer";
  - only `success`, `failed` and `abandoned` are named as statuses.
- **Verify payments:** https://docs-v2.paystack.com/docs/payments/verify-payments/: verify from your server with the reference, and "always confirm that you have not already delivered value for that transaction to avoid double fulfillments, especially, if you also use webhooks".
- **Webhooks:** https://docs-v2.paystack.com/docs/payments/webhooks/:
  - events `charge.success`, `charge.dispute.create | remind | resolve`, `refund.pending | processing | processed | failed`;
  - "Without a `200 OK` … we'll keep sending events for the next 72 hours";
  - no sample `charge.success` payload, and nothing on duplicates or ordering.
- **Slice 11's sources** (signature, IPs, DVA API) still apply: [finance-slice-11.md](finance-slice-11.md#sources-and-policies-relied-on).
- **NDPA 2023:** data minimisation for the queue's payer fields and the pay page. Counsel confirms slice 11 Q1 before `pilot`.
- **Product rules, not statutory:** 30 s before the sweep takes an event, 8 tries, backoff 1 to 60 minutes, a semaphore of 4, 100 events a run, checkout checks at 2, 10 and 60 minutes and 24 hours, ₦100 minimum, the pay page's rate limits, 6 requeries a minute per member. Each is named once in code.
