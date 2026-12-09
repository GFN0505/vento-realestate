# Plan: Sales & CRM, slice 3 (reserve and subscribe, branding, availability and price sheet)

- **Status:** approved (owner, 8 Dec 2026: all seven questions in *Questions needing the owner's decision* answered as recommended; decisions 0042–0044 accepted)
- **Spec:** [docs/specs/sales-and-crm.md](../specs/sales-and-crm.md) (approved 7 Dec, additions 8 Dec 2026). This plan uses the slice 3 row; *How it works* for reservation, subscription, price and currency, payment plan, letters, company branding, availability and price sheet; *Hand-off to payments*; the slice 3 and price sheet and branding acceptance criteria; *Permissions*; *Approvals* (`sales.discount.approve`); *Role homes* (slice 3 rows); *UI copy*; *Seed data*; *Departures*.
- **Released with:** payments slices 1–2, planned in [payments-and-collections-slice-1-2.md](payments-and-collections-slice-1-2.md). One release; §15 has the PR split for both.
- **Journeys:** J-SAL-03 (new subscription), J-SAL-10 (share availability and prices), J-ONB-14 (brand your documents), the reserve flow (J-SAL-03 step 1), golden thread steps 9–10 and 12.
- **Branches:** one per PR (§15), each from `main` once the PR before it in its column has merged.
- **Migrations:** `0052–0053` payment plans (PR 1), `0054_branding_price_sheet` + `0055_branding_guards` (PR 2), `0056_subscriptions` + `0057_subscriptions_guards` (PR 3), `0058–0059` receipts (PR 4). `0051_kyc_makers` is the latest; renumber by journal position if another branch lands first.
- **Decision records:** **0042** *The Sales–payments seam* (requested by both specs), **0043** *Receipts and the ledger* (payments), **0044** *Public share pages: hashed, sealed tokens, rendered by the API without JavaScript*. All three accepted with this plan (8 Dec 2026).
- **Written:** 8 Dec 2026 by the architect.

## 1. Summary

**The jobs:**
- **An agent at a site inspection reserves C-05 for Ifeoma in 2 taps:** grid tile (1) → unit sheet → **Reserve** → buyer search ("Ifeoma" → pick) → **Reserve for 72 hours** (2). Toast "C-05 reserved for Ifeoma Nnaji · Undo". A second agent tapping the same tile a second later gets "C-05 was just reserved by Grace Umeh. Pick another unit."
- **Grace subscribes Adaeze to A-14 in 6 clicks, under 3 minutes:** tile → **Start subscription** (1) → buyer (2, KYC shows "Verified 12 Nov 2026") → **Next** (3) → price (list ₦85,000,000.00 from Phase 2 prices, no discount, NGN) → **Next** (4) → plan (24 months selected, deposit 30%, first instalment 14 Jan 2027, schedule live under it) → **Next** (5) → review, "Email the letter of offer to adaeze@…" on → **Create subscription** (6). Done panel: "SUB-0142 created. A-14 is reserved for Adaeze Okonkwo until 14 Dec. The deposit of ₦25,500,000.00 is due by then." → **Share letter of offer**.
- **Chidi in Manchester** is quoted in pounds: "Buyer pays in" defaults to GBP from his country, the rate is typed once (₦1,960/£, CBN, 7 Dec) or taken from the last one used; the price is fixed at £42,000.00 and every row shows "≈ ₦…".
- **Bola Ade's 7% discount** is above the 5% limit: **Send for approval** holds C-11 for him; Olumide approves from Approvals ("Approve ₦5,040,000 discount") and the subscription is created at that moment.
- **The deposit lands** (payments): the subscription goes `active` and A-14 shows "Sold" in the same transaction. An offer that ends with nothing received lapses by itself and the unit is available again.
- **Grace shares what's left:** Units → **Price sheet** (1) → preview "18 units available · prices as at 8 Dec 2026, 14:05" → **Share** (2) on her phone to WhatsApp. Or **Create link** → **Copy link**: a live, noindex page anyone can open, showing only sellable units, prices and plans.
- **Olumide brands the documents once:** Settings → **Branding** → logo, deep green, contact details, tagline → **Save branding**. Parkview Residences SPV Ltd uses its own logo.

**What slice 3 ships (behind `sales`, still `internal`; branding is platform):**
- **Tables:** `reservations`, `subscriptions`, `subscription_charges`, `sales_documents`, `project_letter_terms`, `price_sheet_links`, `brandings`; `sales_settings` gains hold hours and offer days. Payments adds its tables (its plan).
- **About 30 procedures** on `forFeature('sales')` plus `branding.*` on `platform`; the `sales.discount.approve` plug-in; the seam (decision 0042); the `sales sweep` CLI job every 15 minutes; three PDFs (letter of offer, receipt via payments, price sheet); the public price sheet at `/p/<token>` rendered by the API (decision 0044).
- **Slice 2 seams filled:** `buyerScope` (company and project limits through reservations and subscriptions), `salesAgentsOf`, `buyerCompaniesOf`, source of funds against the contract price, an expired ID reopens KYC, verify activates waiting offers, archiving a buyer with a sale is refused.
- **Web:** reserve sheet, the five-step New subscription sheet, Subscriptions list and detail, Extend offer, Letter terms, Price sheet sheet, Branding settings and the company override, Sales home tiles, queue and *Ending soon*, MD tile, ⌘K.

**Not in this slice:** the application form (slice 4), import (5), allocation (6), overdue buyers and ending a sale (7), leads and realtors (R2), an FX rates table (Finance), WhatsApp sending, e-signature, unit photos, foreign prices on the price sheet.

**Codebase facts that shaped the design:**
- **No job runner, but a proven cron pattern:** CLI commands under `platform/cli/main.ts`, run by cron with `VENTO_CRON=1`, batched, safe to rerun, each backed by a check on read (RUNBOOK: `approvals expire`, `files sweep`). Expiry and lapse follow it.
- **The approvals engine** (`approvals/plugin.ts`) has `released()` for "let go of what the module held while it waited", which is exactly the discount hold.
- **Lock helpers exist:** `lockWritableProject`, `lockUnit` (`modules/sales/sales-access.ts`), `loadProject(…, { lock: true })` locks project then company. `assertParcelsNotBlocked` (`modules/land/sales-block.ts`) and the sellable fragments (`price-sql.ts`: `unitCurrentListSql`, `listPriceColumns`, `unitBlockedSql`) are the one source for the grid, flow and price sheet.
- **`projects_org_id_entity_unique`** exists, so subscriptions can reference `(organization_id, project_id, entity_id)` and freeze the company once sold.
- **PDFs** (decision 0037, `po-pdf.service.ts`): `@react-pdf/renderer` on the API, a snapshot, render under a row lock, `storeGenerated`, 5-minute links. The letterhead (`documents/pdf/letterhead.tsx`) prints initials, name, RC and TIN; branding replaces the initials with the logo.
- **The rate limiter is in memory per instance** (`lib/rate-limit.ts`), keyed by string: enough for one API instance, which is today's deployment.
- **Invitations already hash tokens** (`modules/invitations/invitation-token.ts`), and `pii/` (0041) can seal a value with the organization's data key.
- **Entities have no address or contact line** (0037's note); branding's contact details fill that gap for documents.
- **Home's first load is 197.2 of 199.8 KB** (#49). Each route adds its definition and parser; module home parts reach Home only through `home-doors.tsx`.
- **The PO Share helper** is `features/procurement/pdf-share.ts`; letters and receipts need it, so it moves to `lib/`.

---

## 2. Domain model

### Reservation (`reservations`)
- A hold on one unit (project) for one buyer contact: `unit_id`, `project_id`, `contact_id`, `held_until timestamptz`, `note` (≤ 300), `status` (`active`, `converted`, `released`, `expired`), `created_by_user_id`, `extended_at`/`by`/`reason`, `ended_at`/`ended_by_user_id` (null for the system), `subscription_id` (when converted), `approval_request_id` (a discount hold).
- **One active per unit** (partial unique). The buyer is picked or quick-added (name, phone with country code, country; the slice 2 duplicate check runs).
- **Hold** = `now + sales_settings.hold_hours` (default 72). **Extend once** (Sales edit) by up to one hold, with a reason: "This reservation was already extended once."
- **Release** (Sales edit) with Undo: Undo restores the same buyer and end time if the unit is still available and the time hasn't passed.
- **Expiry:** the `sales sweep` job every 15 minutes, and **every write path settles the unit first** under its lock (`settleUnit`), so a stale hold never blocks or allows a sale. Reads show "Hold ended" for a past `held_until` before the sweep runs.
- **A discount hold** (`approval_request_id` set): the unit stays reserved for the buyer while the request waits; the sweep skips it; the plug-in's `released()` releases it on rejection, expiry or cancel (spec: "A rejection releases the hold").
```
reserve ─▶ active ──Start subscription (same buyer)──▶ converted
active ──Release (Undo)──▶ released          active ──held_until passed──▶ expired (System)
active ──Send discount for approval──▶ active (approval hold) ──approved──▶ converted
                                                           └─rejected / expired / cancelled──▶ released
```

### Subscription (`subscriptions`, `subscription_charges`)
- **Owned by the project's company** (`entity_id`; FK `(organization_id, project_id, entity_id) → projects`). Numbered `SUB-0001` per organization (`record_counters`, kind `subscription`).
- **Records (Sales owns, spec *Hand-off*):** `unit_id`, `project_id`, `contact_id`, `sales_agent_user_id` (the creator; the maker for a discount), `subscribed_on date` (Lagos), `status`, `offer_valid_until date`, `offer_extended_at`/`by`/`reason`, `offer_first_until date`; `price_list_id`, `list_price` (NGN), `discount_amount` (NGN, ≥ 0), `discount_percent_entered` (null when typed as ₦), `discount_reason` (`outright_payment`, `early_bird`, `repeat_buyer`, `staff`, `other`), `discount_note`, `discount_basis` (`none`, `within_limit`, `approved`), `discount_approval_request_id`; `plan_template_id`, `plan_name`, `plan_price_change_percent`, `plan_price_change_amount` (NGN, signed), `deposit_min_percent` (copied), `deposit_amount` (plan currency), `months`, `first_instalment_on`; `contract_price_ngn`, `currency`, `contract_price` (in the currency), `fx_rate numeric(18,6)`, `fx_rate_source`, `fx_rate_date`; `activated_at`, `completed_at`, `lapsed_at`; `version`.
- **Charges** (`subscription_charges`): copied from the current list when created: name, basis, percent, `amount_ngn`, `amount` (in the currency), `due` (`with_deposit`, `with_last_instalment`). Never discounted.
- **Status (all six values now; slice 7 uses the last two):**
```
create ─▶ offered (unit reserved, letter LO v1, schedule v1)
offered ──deposit paid AND KYC satisfied (whichever comes last, same transaction)──▶ active (unit subscribed, "Sold")
active ──fully paid──▶ completed
offered ──Lagos day after offer_valid_until, nothing received──▶ lapsed (unit available, letter void, rows void)
offered ──Extend offer (reason, ≤ one offer period, before the first instalment)──▶ offered (LO v2, deposit date moved)
offered | active ──▶ cancelled · active ──▶ defaulted        slice 7
```
- **KYC satisfied** = KYC `verified`, ID not expired on Lagos today, and source of funds present when `sourceOfFundsRequired(rule, contract_price_ngn)` (question 7). A flagged buyer's offer stays `offered` (spec).
- **Never moves back:** a reversal after activation leaves it `active`; Home shows "Deposit no longer covered on SUB-0142" (read from money: active and not `depositPaid`).
- **Partial deposit at the offer date** doesn't lapse ("Offer ended · ₦10,000,000 of ₦25,500,000 deposit received" → **Extend offer**); **deposit paid, KYC waiting** doesn't lapse ("Deposit received · waiting for KYC").
- **One open subscription per unit** (partial unique on `offered`, `active`, `completed`).

### Unit status moves (slice 3 adds)
`available → reserved` (reservation or offer) · `reserved → available` (release, expiry, lapse, discount rejection, when nothing else holds it) · `reserved → subscribed` (activation). The unit row is the serialisation point for reserve and subscribe. A unit with any reservation or subscription ever can't be archived (`units_archived_unsold` already requires `available`/`not_released`; the service adds "never reserved or sold" via an `exists`).

### Letter of offer (`sales_documents`)
- `kind` (`letter_of_offer`; `allocation_letter` in slice 6), `subscription_id`, `number` (LO-0001 per organization, counter `letter_of_offer`, the same number across versions), `version`, `snapshot jsonb` (validated by `letterOfOfferSnapshot`, which carries a schema `version`), `file_id`, `void_file_id` (the "Void" re-render), `status` (`issued`, `superseded`, `void`), `issued_by_user_id`, `voided_at`, `void_reason` (`lapsed`, `ended`).
- **Snapshot** (taken in the create or extend transaction): resolved branding (colours after contrast, logo file id), company name/RC/TIN, buyer name and address (never phone or ID), unit, project and location, title stage ("C of O granted", from Land), list price, discount, plan price change, charges, contract price in currency and NGN (with rate, source, date), deposit and offer valid until, plan and the schedule rows, payment instructions (from payments), the project's letter terms, issued by name.
- **Rendered right after commit** (the email needs it), then signed on each download (0037). A render failure leaves the letter `issued` without a file; the next download retries; the email failure copy: "The letter wasn't emailed. Share it or try again."
- **Void** on lapse: the PDF is re-rendered with "Void" on every page (new file; the original kept).

### Letter terms (`project_letter_terms`)
One per project: `body` (plain text, ≤ 20,000 characters), `version`, `updated_by_user_id`. Missing row = the placeholder "These terms are a placeholder for your lawyers to replace." printed with a draft mark the sheet warns about. Kept by `documents.edit` with project access. Payments slice 5 adds refund terms here.

### Discount
- Entered as % or ₦ with a reason (required; note required for *Other*). Stored in ₦: from a %, `round_half_up(list × % ÷ 100, 0)` to the naira (question 5). Never below zero, never above the list price.
- **Within the limit** (`discount_amount ≤ list × limit ÷ 100`, exact decimals, `sales_settings.discount_limit_percent`): applied at once, `discount_basis = within_limit`.
- **Above it:** `requestOrRun(tx, ctx, discountPlugin, { payload: the full create input, reason })`. While pending, the unit is held for the buyer (approval hold). `execute` re-runs the same `createSubscriptionCore` with the payload, which re-checks the current list, the hold, the land block, the project and company, the plan template and the schedule digest, and expires the request with the reason otherwise.

### Price and currency (maths in `packages/shared/src/sales/contract-price.ts`)
- `afterDiscount = list − discount`; `planChange = planPriceChangeAmount(afterDiscount, planPct)` (shared, ties half away from zero, so −₦500.50 → −₦501); `contractNgn = afterDiscount + planChange` (spec: rounded half away from zero to the naira).
- Foreign: `contract = round_half_up(contractNgn ÷ rate, 2)`, then fixed; charges `round_half_up(chargeNgn ÷ rate, 2)` each.
- Charges in NGN from the current list: fixed amount, or `round_half_up(list × % ÷ 100, 2)` of the **list price** (question 5; `chargeAmount` in `sales/prices.ts`).
- **Rate:** no FX table exists, so the rate is typed with source (`cbn_official`, `bank`, `manual`) and date, pre-filled from the organization's last rate in that currency ("Last used ₦1,960/£ · CBN · 7 Dec") (question 4). "Enter the FX rate and its source."
- DB checks pin the arithmetic (§3) and a parity property test keeps SQL and decimal.js equal.

### Company branding (`brandings`)
- **One organization row and optional company rows** (`entity_id` null = organization): `logo_file_id` (purpose `brand_logo`), `primary_colour` (`#RRGGBB`), `accent_colour`, `phone`, `email`, `address`, `website`, `tagline` (≤ 80), `version`, `updated_by_user_id`. A company with no row is "Same as {organization's}".
- **Resolved on read** by `brandFor(tx, ctx, entityId)`: the company's row, else the organization's, else the default (organization name as a wordmark, a deep neutral ink, no contact block). Documents freeze the resolved brand in their snapshots (0037), so issued letters never change.
- **Contrast** (`packages/shared/src/brand/contrast.ts`, pure, unit-tested over the whole 24-bit range sampled every 4 steps per channel plus edges): text on primary is white if ≥ 4.5:1, else near-black ink if ≥ 4.5:1, else the primary is deepened in OKLCH lightness steps of 2% until white reaches 4.5:1 ("We'll use a slightly deeper shade so text stays readable."). The accent is deepened until 3:1 on white. Stored as chosen; resolved on use.
- **Logo:** PNG or JPEG only (no SVG), at least 400 px wide, up to 2 MB, checked by content on the server (`storage/sniff.ts` plus width from the PNG IHDR or JPEG SOF). The web resizes it to at most 1,200 px wide before upload (PNG stays PNG), so PDFs and the public page stay small.

### Availability and price sheet
- **One read model** (`price-sheet-model.ts`), used by the staff preview, the PDF, the public page and its PDF: project name and location; "as at" (Lagos time); summary (available of total, the types, "From ₦85,000,000", title fact only when the parcel's C of O is granted); type sections (name, bedrooms, size, price or range, count, units: number · block · size · price); plan cards (offered templates on the project: name, deposit, months, change badge, "From" = cheapest unit price with the change, rounded as the flow does); the current list's charges; the company's contact block; the validity note; footer company name and RC.
- **Sellable** = unit `available`, not archived, priced on the current list, `not unitLandBlockedSql`, project live, company active, and `sales` available. Drafts, waiting and scheduled lists never appear. Staff see "Left out: 24 blocked by the caveat on Plot 22 · 3 without a price"; the public never does.
- **States:** no current list ("…has no current price list. Prices can be shared once one is approved."; public "Prices for this project aren't available right now."); nothing sellable ("No units are available to share."; public "All units in … are taken…").

### Price sheet link (`price_sheet_links`, decision 0044)
- One live link per project: `token_hash bytea` (SHA-256 of the token, unique, used for lookup), `token_sealed bytea` + `token_key_id` (AES-GCM with the organization's data key from 0041, additional data `org|link id|price_sheet_link`, so staff can **Copy link** later and the PDF can print the QR), `created_by_user_id`, `turned_off_at`/`by`/`reason` (`person`, `project_archived`, `company_archived`, `feature_off`).
- **Token:** 16 random bytes (128 bits), base64url, 22 characters: `https://<host>/p/Xk3…`. Never the project id.
- **Turn off** (Sales edit) is immediate; **Undo** (`restore`) within 15 minutes brings back the same address only if it was turned off by a person and no newer link exists. **Create** again makes a new token; old ones stay dead.
- **Automatic turn-off:** checked live on every view (project or company archived, `sales` unavailable → the same 404); Projects' and Entities' archive services also persist `turned_off_reason` in their transaction; the daily part of `sales sweep` persists `feature_off`, so a returning feature doesn't revive old links.

---

## 3. Tables and migrations

Organization-scoped as always: `id()`, `organization_id` NOT NULL FK restrict, `unique (organization_id, id)`, composite same-organization FKs (0012), `...timestamps`. Schema files: `apps/api/src/db/schema/sales.ts` (grows), new `subscriptions.ts`, `branding.ts`, `price-sheet.ts`; payments' `payments.ts`.

### `brandings` (0054)
- FKs `(org, entity_id) → entities`, `(org, logo_file_id) → files`.
- Checks: colours `~ '^#[0-9A-F]{6}$'` (stored uppercase); tagline ≤ 80; phone ≤ 30, email ≤ 254 and contains `@`, address ≤ 300, website `~ '^https://'` and ≤ 200 (`http://` upgraded by the service); version ≥ 1.
- Indexes: partial unique `(organization_id) where entity_id is null`; partial unique `(organization_id, entity_id) where entity_id is not null`; `logo_file_id`, `updated_by_user_id`.

### `price_sheet_links` (0054)
- FKs `(org, project_id) → projects`, `(org, token_key_id) → organization_data_keys`.
- Checks: `octet_length(token_hash) = 32`; turned-off triple together.
- Indexes: unique `(token_hash)`; partial unique `(organization_id, project_id) where turned_off_at is null`; `(organization_id, project_id, created_at desc)`.

### `sales_settings` (0056, changed)
`hold_hours smallint not null default 72` (1–336), `offer_days smallint not null default 7` (1–30). Added with defaults: safe while running.

### `reservations` (0056)
- FKs: `(org, project_id, unit_id) → units`; `(org, contact_id) → buyer_profiles (organization_id, contact_id)`; `(org, subscription_id) → subscriptions`; `(org, approval_request_id) → approval_requests`.
- Checks: `held_until > created_at`; `(status = 'converted') = (subscription_id is not null)`; `status = 'active' ⇔ ended_at is null`; extension triple together; note ≤ 300, reason 3–300.
- Indexes: **partial unique `(unit_id) where status = 'active'`**; `(organization_id, status, held_until) where status = 'active'` (sweep, Home "ends in 31 h"); `(organization_id, contact_id)` (buyerScope); `(organization_id, approval_request_id) where approval_request_id is not null`; user ids.

### `subscriptions` (0056)
- FKs: `(org, project_id, entity_id) → projects (organization_id, id, entity_id)`; `(org, project_id, unit_id) → units`; `(org, contact_id) → buyer_profiles`; `(org, project_id, price_list_id) → price_lists`; `(org, plan_template_id) → payment_plan_templates` (restrict); `(org, discount_approval_request_id) → approval_requests`.
- Keys: `unique (organization_id, id, entity_id)` (schedule rows, receipts); `unique (organization_id, number)`.
- **Checks (the invariants):**
  - `discount_amount >= 0 and discount_amount <= list_price`; `list_price > 0`;
  - `plan_price_change_amount = round((list_price - discount_amount) * plan_price_change_percent / 100, 0)`: every operand `numeric` (never `float8`/`real`, whose `round` rounds ties to even), so Postgres rounds ties half away from zero exactly as the shared function does;
  - `contract_price_ngn = list_price - discount_amount + plan_price_change_amount` and `> 0`;
  - `(currency = 'NGN') = (fx_rate is null)`; fx triple all set or none; `fx_rate > 0`;
  - `contract_price = case when currency = 'NGN' then contract_price_ngn else round(contract_price_ngn / fx_rate, 2) end`;
  - `deposit_amount > 0 and deposit_amount <= contract_price`; `months between 0 and 120`; `months = 0 ⇔ deposit_amount = contract_price`;
  - `first_instalment_on > offer_valid_until or months = 0`;
  - discount basis: `none ⇔ discount_amount = 0`; `approved ⇒ discount_approval_request_id is not null`; reason set iff discount > 0;
  - status dates: `activated_at` iff status in (active, completed, …later), `lapsed_at` iff lapsed; extension triple together; `offer_valid_until >= subscribed_on`.
- Indexes: **partial unique `(unit_id) where status in ('offered','active','completed')`**; `(organization_id, entity_id, status, subscribed_on desc)` (list, Home); `(organization_id, project_id, status)`; `(organization_id, contact_id)` (buyer page, buyerScope, agents); `(organization_id, status, offer_valid_until) where status = 'offered'` (sweep, Ending soon); `(organization_id, sales_agent_user_id)`; `price_list_id`, `plan_template_id`.

### `subscription_charges` (0056)
FK `(org, subscription_id)`; `position` 1–10 unique per subscription; amounts > 0; `amount = amount_ngn` when NGN (check through a copied `currency` column with a composite FK `(org, subscription_id, currency)` → `subscriptions (organization_id, id, currency)` unique).

### `sales_documents` (0056)
- FKs `(org, subscription_id)`, `(org, file_id) → files`.
- Indexes: unique `(subscription_id, kind, version)`; partial unique `(subscription_id, kind) where status = 'issued'`; unique `(organization_id, kind, number, version)`; `(organization_id, subscription_id)`.
- Checks: void pair; `version >= 1`.

### `project_letter_terms` (0056)
Unique `(organization_id, project_id)`; body 1–20,000; FK `(org, project_id) → projects`.

### Enums
`reservation_status`, `subscription_status` (`offered`, `active`, `completed`, `lapsed`, `cancelled`, `defaulted`), `discount_reason`, `discount_basis`, `fx_rate_source`, `sales_document_kind`, `sales_document_status`, `sales_document_void_reason`, `link_off_reason`. `file_purpose` gains `brand_logo` (0054) and `letter_of_offer_pdf` (0056). `CounterKind` gains `subscription`, `letter_of_offer`.

### Guards
- **`0055_branding_guards`:** the organization's branding row is never deleted; a company's row may be (that is how it goes back to "Same as", audited `platform.branding.company_override_set`); the logo must be a `brand_logo` file; links: no delete, `token_*` frozen, `turned_off_*` set once and cleared only by restore within 15 minutes when `reason = 'person'`; TRUNCATE refused.
- **`0057_subscriptions_guards`:**
  - reservations: no delete; status moves of §2 only; `held_until` changes only with the extension (once) or to set an approval hold; converted needs its subscription;
  - subscriptions: no delete; every money, plan, party and project column frozen after insert; status moves of §2 (slice 7's moves are allowed by the guard now, so slice 7 needs no guard change); `offer_valid_until` changes only while `offered`, with the extension triple; `subscription_charges` append-only;
  - units: the status move list extended with `available ↔ reserved`, `reserved → subscribed`;
  - sales_documents: no delete; `snapshot`, `number`, `version`, `kind` frozen; `file_id` set once per version (a void re-render writes `void_file_id`, a second nullable column, set once); status `issued → superseded | void`;
  - payments' schedule-row guards and the deferred `schedule_rows_balance` trigger (payments plan §3);
  - TRUNCATE refused on every new table;
  - **data:** the default rule *Give a discount above the limit* (Any: Owner) for every organization (as 0047 did for price lists), and `seedDefaultRules` gains it.
- Every guard raises `check_violation` naming itself (`GuardName`).

### Migration safety
Additive: new tables and enums, enum values appended, two columns with defaults on a one-row-per-organization table. Units keep their statuses. Test `pnpm db:migrate` from `0051` with the seed; the parity test for the contract price checks runs against the migrated database.

---

## 4. The seam (decision 0042) and services

**Sales calls payments** (`modules/payments/seam.ts`), all inside Sales' transaction, with the subscription row already locked by Sales and `today` passed in:

| Call | In | Does |
|---|---|---|
| `offeredOnProject(tx, ctx, projectId)` | draft, create | live templates offered on the project |
| `buildSchedule` (shared, pure) | browser and server | rows and digest |
| `createSchedule(tx, ctx, sub, { digest, today })` | create | version-1 rows; refuses a digest mismatch (`plan_changed`) |
| `moveDepositDate(tx, ctx, sub, until)` | Extend offer | moves deposit and with-deposit charges; refuses on or after the first instalment |
| `voidSchedule(tx, ctx, sub, 'lapsed')` | lapse | voids every row |
| `paymentInstructions(tx, ctx, sub)` | letter snapshot | accounts and narration |
| `subscriptionMoney(tx, orgId, ids, today)` | every read and every status decision | the money read model |

**Payments calls Sales** (`modules/sales/seam.ts`): `onMoneyChanged(tx, ctx, subscriptionIds, today)`, inside every receipt, clearing and reversal transaction. It locks each subscription (in id order), reads `subscriptionMoney` and the buyer's KYC, then moves `offered → active` (+ unit `subscribed`, audit `sales.subscription.activated`) or `active → completed` (audit `.completed`). It never moves back.

**Lock order everywhere:** project → unit → reservation → subscription (id order) → schedule rows / receipts → KYC row read. Receipt paths start at the subscription (no unit lock first): they only ever add a unit lock *after* the subscription, and no path holds a unit while waiting for a subscription that a receipt path holds, because a unit has at most one open subscription and create inserts (doesn't lock) it. **The activation race** (receipt and KYC verify at once) is closed because both lock the subscription row before reading the other side's fact; under READ COMMITTED the second reads the first's committed change. Tested (§12).

**Sales services** (`apps/api/src/modules/sales/`):
- `reservations.service.ts`: `reserve` (lock project writable and sale-ready: `assertParcelsNotBlocked`, a linked parcel when Land is available, project and company live; lock unit; `settleUnit`; refuse with who holds it; quick-add buyer through `buyers.service.createBuyer`; insert; unit `reserved`; audit), `extend`, `release`, `undoRelease`.
- `settle.ts`: `settleUnit(tx, ctx, unitId, now, today)` and the batched `sweepSales(db, now)` (expire holds, lapse offers with nothing received, persist link turn-offs once a day). Each lapse locks the subscription, re-reads money, and only then lapses (status, unit, `voidSchedule`, letter void, audit with actor System).
- `subscription-draft.ts`: one read for the flow (`subscriptions.draft`).
- `subscription-create.ts`: `createSubscription` (router entry: discount within limit → core; above → `requestOrRun`) and `createSubscriptionCore(tx, ctx, input, meta, { now, today })` (the one writer, also called by the plug-in's `execute`): checks (§2), number, insert subscription and charges, convert the reservation, unit `reserved`, `createSchedule`, letter snapshot and row, KYC reopen on an expired ID (`sales.kyc.reopened`), audit `sales.subscription.created` (and `sales.reservation.converted`); returns the after-commit work (render letter, email).
- `subscription-offer.ts`: `extendOffer` (≤ one offer period beyond the current date, reason, `moveDepositDate`, LO v2 with the old version `superseded`, audit `.offer_extended`; email when chosen).
- `subscriptions-read.ts`: list (chips; `Overdue` and money columns from `subscriptionMoney`), get (detail with checklist, money, schedule via payments' `scheduleOf`, letters, `can`, `refusals`), and `subscriptionScope(ctx)` = `entityScope` + `projectScope`.
- `letters.ts` + `letter-pdf.service.ts` + `letter-emails.ts`: snapshot, render (`documents/pdf/letter-of-offer.tsx`), link, email (subject "Vento Homes: your letter of offer for Unit A-14, Victoria Gardens Phase 2"; first line the deposit and its date; to the buyer only; from the company's name).
- `discount.approvals.ts` (+ test): the plug-in (§6).
- `activation.ts`: `kycSatisfied`, `activateReady(tx, ctx, { subscriptionIds } | { contactId }, today)`, used by `onMoneyChanged` and by KYC verify.
- `letter-terms.service.ts`, `price-sheet-model.ts`, `price-sheet.service.ts` (staff get, html, pdf, link create, turn off, restore), `price-sheet-public.ts` (the API route handlers), `sales-home.service.ts` (grows).
- **Slice 2 files changed:** `buyer-access.ts#buyerScope` (no reservation or subscription at all, or one whose project is in `projectScope`); `kyc-verifiers.ts` (`salesAgentsOf`, `buyerCompaniesOf` read open subscriptions); `kyc.service.ts` (verify passes the buyer's highest open contract price to `sourceOfFundsRequired` and calls `activateReady`); `buyers.service.ts` (archive refused with an open reservation or subscription: CONFLICT `buyer_has_sale`).
- **Elsewhere:** `modules/land/encumbrance-emails.ts` adds members with `sales.create` covering the parcel's projects' companies; `modules/projects` and `modules/entities` archive services turn off price sheet links.

**Branding** (`apps/api/src/modules/branding/`): `branding.service.ts` (get, save, saveCompany, useOrganization), `brand-for.ts`, `branding-preview.ts`, `branding.router.ts` on `platform` (no flag); `documents/pdf/letterhead.tsx` takes the resolved brand (logo or wordmark, primary band, contact line). The PO letterhead adopts it too (its next issued POs; issued ones keep their snapshot).

**Jobs** (`platform/cli/sales.ts`, registered in `main.ts`): `sales sweep` every 15 minutes with `VENTO_CRON=1` (RUNBOOK line), batches of 200 per transaction, idempotent, logs counts only. By hand: `pnpm sales sweep --by <super-admin email>`.

---

## 5. oRPC contract (`packages/shared/src/sales/`: `reservations-schema.ts`, `subscriptions-schema.ts`, `letters-schema.ts`, `price-sheet-schema.ts`, `contract-price.ts`; `packages/shared/src/brand/`: `branding-schema.ts`, `contrast.ts`; `contract.ts` gains `reservations`, `subscriptions`, `letterTerms`, `priceSheet`, and a top-level `branding`)

All Sales procedures on `forFeature('sales')`; `branding.*` on `platform`. Inputs `strictObject`; money as the shared `money` string; dates `isoDate`.

| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `sales.reservations.create` | `{ unitId, buyer: { contactId } \| { quickAdd: { name, phone, country, duplicateOverride? } }, note? }` | `reservationView` (unit, buyer, until, `can`) | CONFLICT `unit_taken` ("C-05 was just reserved by Grace Umeh. Pick another unit."), `unit_reserved` ("…reserved for Ifeoma Nnaji until 5 Dec, 14:00. Release it first."), `sales_blocked`, `no_land_linked`, `no_price`, `project_closed`, `buyer_archived`, `possible_duplicate` |
| `sales.reservations.extend` | `{ id, expectedVersion, reason }` | `reservationView` | CONFLICT `already_extended`, `reservation_ended`, `stale` |
| `sales.reservations.release` / `undoRelease` | `{ id }` | `reservationView` | CONFLICT `undo_too_late` |
| `sales.subscriptions.draft` | `{ unitId, contactId? }` | `{ unit, priceList { id, name, since }, listPrice, charges[], plans[], defaultPlanId, discountLimitPercent, offerDays, offerValidUntil, buyer? { kyc summary, defaultCurrency, email (masked) }, lastRates { USD?, GBP?, EUR? }, sourceOfFundsAt: money \| null, blocked?, refusals }` | NOT_FOUND; CONFLICT as reserve |
| `sales.subscriptions.create` | `{ unitId, contactId, priceListId, listPrice, discount: { kind: 'percent'\|'amount', value, reason, note? } \| null, currency, fx?: { rate, source, date }, plan: { templateId, deposit: { percent } \| { amount }, months, firstInstalmentOn }, scheduleDigest, emailLetter, approvalReason? }` | `{ status: 'created', subscription: subscriptionRow, letter: { id, emailed: 'pending'\|'skipped' } } \| { status: 'pending_approval', requestId, approvers: string[] }` | CONFLICT `unit_taken`, `unit_reserved`, `prices_changed` ("Prices changed: A-14 is now ₦92,000,000. Check the price and create again.", with `newListPrice`), `plan_changed`, `plan_retired`, `sales_blocked`, `no_land_linked`, `project_closed`, `buyer_archived`, `discount_pending` (one request per unit), `already_sold`; BAD_REQUEST `deposit_too_low`, `deposit_too_high`, `months_out_of_range`, `first_instalment_invalid`, `instalments_too_small`, `fx_needed`, `discount_reason_needed`, `discount_above_list` |
| `sales.subscriptions.list` | `paginationInput.extend({ q?, chip?: 'offered'\|'active'\|'overdue'\|'completed'\|'ended', projectId?, entityId?, contactId?, sort: 'subscribed'\|'buyer'\|'price', dir })` | `paginated(subscriptionRow)` (ref, buyer, unit, project, contract price + currency + NGN, `percentPaid`, status, offer until) | – |
| `sales.subscriptions.get` | `{ id }` | `subscriptionDetail` (facts, price lines, checklist { depositReceived, kycVerified, kycNeed? }, money, schedule, letters[], reservation history, `can { extendOffer, shareLetter, emailLetter, recordReceipt }`, `refusals`, `warnings` e.g. "Deposit no longer covered") | NOT_FOUND |
| `sales.subscriptions.extendOffer` | `{ id, expectedVersion, until, reason, emailLetter }` | `subscriptionDetail` | CONFLICT `not_offered`, `extend_past_first_instalment` ("The first instalment is due on 14 Jan 2027. Extend the offer to an earlier date."), `stale`; BAD_REQUEST `extend_too_far`, `date_in_past` |
| `sales.subscriptions.letterLink` | `{ id, version? }` | `{ url, expiresAt, fileName }` | CONFLICT `pdf_failed` |
| `sales.subscriptions.emailLetter` | `{ id }` | `{ emailed: boolean }` | CONFLICT `no_email`, `letter_void` |
| `sales.letterTerms.get` / `save` | `{ projectId }` / `{ projectId, expectedVersion, body }` | `{ body, isPlaceholder, version, updatedBy }` | NOT_FOUND; CONFLICT `stale` |
| `sales.priceSheet.get` | `{ projectId }` | `{ model summary, leftOut { blocked: [{ parcel, count }], noPrice }, state: 'ready'\|'no_list'\|'none_available', link: { id, url, createdAt, createdBy } \| null, can { share, manageLink } }` | NOT_FOUND |
| `sales.priceSheet.html` | `{ projectId }` | `{ html }` (for a sandboxed `srcdoc` preview) | NOT_FOUND |
| `sales.priceSheet.pdf` | `{ projectId }` | `File` (application/pdf, oRPC binary) | CONFLICT `no_current_list`, `none_available`, `pdf_failed` |
| `sales.priceSheet.createLink` / `turnOffLink` / `restoreLink` | `{ projectId }` / `{ projectId }` / `{ linkId }` | `{ link }` | CONFLICT `no_current_list`, `link_exists`, `undo_too_late` |
| `sales.settings.update` (changed) | `+ { holdHours, offerDays }` | settings | as before |
| `branding.get` | `{ entityId? }` | `{ organization: brand, company?: { mode: 'same'\|'own', brand }, resolved: { primary, onPrimary, accent, deepened }, logoUrl?, can { edit, editCompany } }` | NOT_FOUND (company outside access) |
| `branding.save` | `{ expectedVersion, logoFileId \| null, primary, accent \| null, phone?, email?, address?, website?, tagline? }` | as get | CONFLICT `stale`, `file_unavailable`; BAD_REQUEST `logo_invalid` ("Use a PNG or JPG logo, at least 400 px wide and up to 2 MB."), `colour_invalid` |
| `branding.saveCompany` | `{ entityId, mode: 'same' } \| { entityId, mode: 'own', expectedVersion?, …brand }` | as get | as above |
| `branding.preview` | `{ entityId?, draft brand }` | `{ sheetHtml, letterHeadHtml, deepened }` | TOO_MANY_REQUESTS (60/min per member) |

- **Shared pure functions:** `contractPrice(...)`, `discountAmount(...)`, `withinDiscountLimit(...)`, `foreignAmount(...)`, `reservationEndsWords`, `offerValidUntil(today, days)`, `SUBSCRIPTION_STATUS_LABELS`, `subscriptionChip`, `brandColours(primary, accent)`, `contrastRatio`, `kycSatisfied` rules text.
- **`common/errors.ts`** adds the codes above. `files/purposes.ts` adds `brand_logo` (feature none → platform; module `settings`, action `edit`, 2 MB, `['png', 'jpeg']`, `kindMessage` the logo message, `minWidth: 400`, a new optional field checked by `files.service`) and `letter_of_offer_pdf` (generated, module `sales`, action `view`).

**The public route (not oRPC; decision 0044)** in `apps/api/src/public/price-sheet.routes.ts`, mounted in `app.ts` before the session middleware:
- `GET /p/:token` → HTML; `GET /p/:token/pdf` → PDF (counts double); `GET /p/:token/logo` → the logo bytes.
- Order: shape check (22 base64url characters, else 404) → rate limit per IP (30/min) and per token hash (600/hour) → **then** one indexed lookup by `token_hash` (no organization filter; the organization comes from the row) → live checks → model → render. A guessed token costs one indexed read after the limits.
- Headers on every response, 404 and 429 included: `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer` (the token never leaks to the developer's website or a map), `Content-Security-Policy: default-src 'none'; img-src 'self'; style-src 'nonce-…'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`; no `Set-Cookie` (the route runs before Better Auth and reads no session); `<meta name="robots" content="noindex, nofollow">`.
- **Zero JavaScript**: HTML from a Hono `html` template with inline CSS (light only, tokens copied into the template as CSS variables), system fonts, tap-to-call and mailto links, a **Download PDF** link. Well under the spec's 100 KB.
- **PDF render cap:** at most 2 public PDF renders at once per API instance (a semaphore), else 429 "Too many requests. Try again in a minute."
- 404 page text is the same for unknown, turned off, archived and feature off: "This price sheet is no longer shared. Contact the developer for current prices." and reveals no names.
- Dev: Vite proxies `/p` to the API (`apps/web/vite.config.ts`). Production: the reverse proxy routes `/p/*` to the API (devops; RUNBOOK and 0009's list).

---

## 6. Permissions, approvals, audit

| Procedure | Module × action ("Only … can ___") | Default roles | Scope |
|---|---|---|---|
| `reservations.create` | sales.create ("reserve units": "Only sales staff can reserve units. Ask your organization owner.") | Owner, Admin, Sales | unit's project in `projectScope` |
| `reservations.extend`, `release`, `undoRelease` | sales.edit ("change reservations") | Owner, Admin, Sales | as above |
| `subscriptions.draft`, `create` | sales.create ("create subscriptions") | Owner, Admin, Sales | as above; the buyer in `buyerScope` |
| `subscriptions.list`, `get`, `letterLink` | sales.view ("see subscriptions") | all with Sales view | `entityScope(subscriptions.entityId)` + `projectScope` |
| `subscriptions.extendOffer` | sales.edit ("extend offers") | Owner, Admin, Sales | as above |
| `subscriptions.emailLetter` | sales.create ("send letters") | Owner, Admin, Sales | as above |
| `letterTerms.get` / `save` | sales.view / documents.edit + sales.view ("edit letter terms") | all / Owner, Admin, Land & legal, Sales | project in `projectScope` |
| `priceSheet.get`, `html`, `pdf` | sales.view ("make price sheets") | all with Sales view | project in `projectScope` |
| `priceSheet.*Link` | sales.edit ("share price links": "Only sales staff can share price links. Ask your organization owner.") | Owner, Admin, Sales | as above |
| `settings.update` (hold, offer) | settings.edit + every company | Owner, Admin | organization-wide |
| `branding.get` | settings.view | Owner, Admin (+ anyone with Settings view) | company param in the member's access |
| `branding.save`, `preview` | settings.edit + every company ("change branding") | Owner, Admin | organization-wide |
| `branding.saveCompany` | settings.edit with access to that company | Owner, Admin | that company |
| `/p/:token` | none (public, rate-limited) | – | the token's project |

- **Entity scoping:** subscriptions, schedule rows and letters belong to the project's company; `?entity=` filters lists and Home (0014), intersected with the member's limits. Reservations reach scope through the project. Contacts stay organization-wide; `buyerScope` now limits which buyers a company- or project-limited member sees.
- **Maker-checker:** `sales.discount.approve` (catalog entry and plug-in):
  - module `sales`, feature `sales`, label "Give a discount above the limit", chip "Discounts", `hasAmount` (the discount in ₦), `irreversible: false`, `whenNoApprover: 'refuse'`, `whenNoRule: 'run'`, `extraCondition` "Not whoever asked for it", `approveLabel` "Approve ₦5,040,000 discount", defaults Any: Owner.
  - `subject` = the unit (one pending discount per unit); `describe`: buyer, unit, project, company, list price, discount (% and ₦), plan change, contract price, reason; `entityId`/`projectId` from the project; `excluded`: the maker ("You asked for this discount, so someone else approves it.").
  - `execute`: `createSubscriptionCore` with `discount_basis = approved`; any refusal (prices changed, hold gone, blocked, template retired, digest) throws `StaleError` with that refusal's text so the request expires with the reason; emails the letter after commit through `afterCommit`.
  - `released`: releases the approval hold (unit back to `available` when nothing else holds it), audits `sales.reservation.released` with `metadata.reason = 'discount_not_approved'`.
  - Receipt reversal (`finance.receipt.reverse`) is payments' (its plan §6).
- **Audit actions** (`audit/actions.ts`; labels in `audit/sales-labels.ts`; never a phone, email, ID or bank detail as a value):
  - `sales.reservation.created`, `.extended`, `.released` (`metadata.reason`: `person`, `undo`, `discount_not_approved`), `.restored`, `.expired` (System), `.converted`;
  - `sales.subscription.created` (price lines, plan, currency, rate source; the buyer by id), `.offer_extended` (before → after date, reason), `.activated`, `.completed`, `.lapsed` (System);
  - `sales.discount.requested` (by the engine path);
  - `sales.document.issued` (LO number, version), `.emailed`, `.voided`; `sales.file.link_issued` (existing);
  - `sales.kyc.reopened` (`metadata.reason = 'id_expired'`);
  - `sales.letter_terms.updated` (added; the spec's list omits it; body length before → after, never the text diff);
  - `sales.price_sheet.issued` (project, unit count; no unit list), `sales.price_sheet_link.created`, `.turned_off` (`metadata.reason`), `.restored`;
  - `platform.branding.updated` (before → after per field; the logo as "Changed"), `.company_override_set` (`mode`);
  - `sales.settings.updated` (existing, new fields).
- **Public views are not audited** (no personal data; spec: no view counts). Request logs carry the path only, which holds the token: `app.ts`'s request logger must log `/p/<redacted>` (a test pins it).

---

## 7. Role homes, checklist, ⌘K

- **Sales home** (`sales-home.service.ts` grows; one Home query; chunk `features/sales/home/`):
  - tile **Sold this month**: activated this month (Lagos), ₦ by `contract_price_ngn` and count ("₦263m · 3 units");
  - tile **Offers waiting**: offered count, "2 for deposit · 1 for KYC";
  - queue: reservation ending within 48 h → **Start subscription**; offer ending tomorrow with deposit not received → **Open subscription**; offer ended with part deposit → **Open subscription**; "KYC to verify · Chidi Eze" → **Verify KYC** (compliance.edit and allowed); price list rejected (existing); "Deposit no longer covered on SUB-0142" → **Open subscription**; block (existing);
  - panel **Ending soon** (reservations and offers by end time), beside *Availability*.
- **MD tile** *Sales booked*: ₦ activated this year and "412 of 640 units sold" (replacing a placeholder in `home-kpis.ts`).
- **Every number follows `?entity=` and the member's limits** (tested per role and per company).
- **Setup checklist** (`modules/checklist/items.ts`): "Add your logo and colours" (owners and admins; platform; done once the organization row has a logo).
- **⌘K** (`features/sales/sales-commands.tsx`, stays lazy ≤ 6 KB): "Reserve a unit", "New subscription", "Go to Subscriptions", "Share price sheet", "Go to Branding"; SUB search ("SUB-0142 · Adaeze Okonkwo · A-14") via `subscriptions.list({ q, pageSize: 5 })`.
- **Phone tabs and sticky New subscription** on the Sales home (spec *Role homes*): built only if the shell already supports per-role bottom tabs; otherwise a follow-up (the shell has no per-role tab bar today).

---

## 8. Web

**Routes** (`apps/web/src/routes/_app/_shell/`), each with `codeSplitGroupings [['loader','component']]` and a hand-written search parser that imports nothing from shared catalogs:
- `sales/subscriptions.{-$subscriptionId}.tsx`: list at `/sales/subscriptions`, detail at `/sales/subscriptions/<id>`; search `chip`, `q`, `project`, `sort`, `dir`, `page`, `sheet=new|extend|letter-terms|record-receipt`, `unit`, `buyer`. **The New subscription sheet lives here**, opened from the tile, the buyer's page and ⌘K by navigating with `sheet=new&unit=…&buyer=…`; closing returns with `useOverlayHistory`.
- `settings/branding.tsx` (organization; the company override is a section of the existing company sheet in `settings/companies.tsx`).
- `settings/payment-plans.tsx` (payments' page, frontend builds).
- `finance.tsx` becomes a layout (tabs Receipts · Bank accounts) with `finance/receipts.{-$receiptId}.tsx` and `finance/bank-accounts.tsx` (payments' pages; `finance/index.tsx` redirects to Receipts).
- Units page search gains `sheet=reserve|price-sheet` (reserve and price sheet sheets ride the units chunk's lazy imports). `sales-layout.tsx` gains the **Subscriptions** tab.
- **No public route in the web app**: `/p/<token>` is the API's.

**Screens**

| Screen | Board (approved?) | Build from |
|---|---|---|
| Reserve sheet (reserve, extend, release) | – (`pattern`; SCREENS row 144; Sales board aside) | `SheetFrame` from the unit sheet: "Reserve A-14", **For** (buyer search on `buyers.list`, 5 results, **New buyer**: name, phone field, country, with the slice 2 duplicate panel), Note, "Held until 5 Dec 2026, 14:00", sticky **Reserve for 72 hours**; on a reserved unit "Reserved for Ifeoma Nnaji · ends in 31 h", **Extend by 72 hours** (asks Why?, once), **Release** (Undo toast). |
| New subscription flow | NewSubscription (+Mobile), approved; departures in spec | Stepped `SheetFrame`, full screen on phones: Unit (filled) · Buyer (pick, KYC line "Verified 12 Nov 2026" or the KYC fields with **Add KYC later**; "Source of funds is needed at this price" when the rule asks) · Price (list price and list name, Discount % or ₦ with reason, "Up to 5% needs no approval.", Buyer pays in (segmented NGN/USD/GBP/EUR, defaulted from the country), FX rate block with source and date pre-filled from the last used, plan change line "24-month plan · +12% · ₦9,520,000.00") · Plan (template cards, Deposit % ⇄ ₦, Months, First instalment; schedule from `buildSchedule` with **Show all 26 rows**) · Review (each line with **Edit**, "Email the letter of offer to a••••@gmail.com", **Create subscription** or **Send for approval** with Why?). Pinned footer: Total · Deposit · due by · First instalment. Done panel with **Open subscription** and **Share letter of offer**. Every refusal keeps input; `prices_changed` jumps to Price with the new price. |
| Subscriptions list | – (`pattern`, row 145) | `PageHeader` "Subscriptions", **New subscription**; chips All · Offered · Active · Overdue · Completed · Ended; `DataTable` Buyer · Unit · Project · Price (currency, NGN muted) · Paid (%) · Status; project select; search; 50 a page; cards on phones; empty and filtered copy from the spec. |
| Subscription detail | SubscriptionDetail (+Mobile), approved; departures in spec | Header "SUB-0142 · Offered", buyer link, unit link, company; checklist "Deposit received", "KYC verified"; price card (list, discount with reason and approver, plan change, charges, contract in currency and NGN with rate · source · date); **Payment plan card** (payments); **Payments** list (receipts on it, PDF per receipt; payments PR 7); **Letters** card (LO-0031 v2 · issued 8 Dec, v1 superseded; **Download PDF** / **Share** / **Email again**); Land banner when the parcel became blocked; **Extend offer** (offered only); **Record receipt** (finance.create; PR 7); activity. |
| Extend offer sheet | – (`pattern`, row 146) | New date (≤ one offer period, before the first instalment, with the refusal inline), Why?, "Email the new letter" (on), **Extend offer**. Toast "Offer extended to 21 Dec". |
| Letter terms sheet | – (`pattern`, row 147) | Project picker (from Units' project), textarea with character count, "for your lawyers to replace" placeholder note, preview of where it prints, **Save terms**. |
| Letter of offer PDF and email | DocOffer, EmailReceipt (layout), approved | `documents/pdf/letter-of-offer.tsx`: branded letterhead, buyer and unit block, price table (list, discount, plan change, charges, contract with NGN equivalent), deposit and offer valid until in the first paragraph, title stage, payment instructions, terms, issued by, acceptance block, **annex: schedule** (rows, totals, "≈ ₦" for foreign). Departures in spec (LO-0001, no e-signature). |
| Price sheet sheet (staff) | – (`pattern`, row 151) | "Availability and price sheet", the subtitle line, "From Phase 2 prices, current since 1 Nov 2026", left-out line, a sandboxed iframe (`srcdoc` from `priceSheet.html`, `sandbox=""`, lazy) as the preview, **Share** (phones, `lib/pdf-share.ts` with the `priceSheet.pdf` file) / **Download PDF**; section "Share link" with the explanatory line, **Create link** → **Copy link** / **Share** / **Turn off link** (Undo). Off states with the spec's reasons. Nudge "Add your logo, colours and contact details in Branding." for settings editors. |
| Price sheet PDF | – (DocOffer letterhead; no board) | `documents/pdf/price-sheet.tsx`, laid out per the spec: band on page 1, summary 2×2/4-up, type sections with `wrap={false}` headings kept with their first rows (`minPresenceAhead`), plan cards, charges, contact block, QR (when a link is live) with the short link, validity note, footer with "Page n of N". |
| Public price sheet page | – (no board) | API HTML (§5): the same content in one column, band, 2×2 summary, unit cards, plan cards, contact block with tap to call or email, **Download PDF**; states no prices, all taken, 404, 429. |
| Branding settings | SetBranding, approved; departures in spec | Logo upload (preview on a white plate, resize on device), Primary and Accent (`input type="color"` plus hex field), contact fields, tagline (counter), the deepened-shade note with both swatches, live preview (iframe of `branding.preview`, debounced 400 ms), **Save branding**; read-only for others. |
| Company branding override | – (existing company sheet) | Section "Branding": "Same as Vento Homes Ltd" / **Use its own branding** → the same fields; **Use the organization's branding** to go back. |
| Sales home tiles, queue, Ending soon; MD tile | HomeSales (+Mobile), ExecutiveHome, approved | in `features/sales/home/` and `features/shell/home-kpis.ts`; queue items with one action each. |

- **No approved design** for the price sheet PDF, the public page, and the four `pattern` sheets: the ui-designer drafts the PDF and public page from the spec's layout section (spec owner-approved wording) **before PR 2's templates are written**, and reviews every new screen before each web PR is opened.
- **Reused:** `PageHeader`, `FilterChips`, `SearchField`, `DataTable`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `UnsavedChangesDialog`, `NativeSelect`, `TimelineItem`, `SheetFrame`, `useOverlayHistory`, `lib/connection.ts`, `lib/upload/use-file-upload.ts`, `lib/upload/resize-photo.ts` (logo variant), slice 2's `phone-field.tsx`, `country-field.tsx` (lazy) and `duplicate-panel.tsx`, the unit sheet and `unit-actions-bar.tsx`, the shared *Send for approval* sheet and `WaitingForApproval`, `features/procurement/pdf-share.ts` → `lib/pdf-share.ts`.
- **Subscription status colours** (DESIGN-NOTES): Offered amber, Active blue, Completed emerald, Lapsed slate, Cancelled rose, Defaulted rose; words always written.
- **Brand colours are data:** they appear only inside PDFs, the public page and the sandboxed previews, never as classes in components (the no-hex rule stands; DESIGN-NOTES records the exception).

**Budget (Home's first load 197.2 KB, ceiling 199.8 KB):**
- **The entry gains** six route definitions (subscriptions, branding, payment plans, finance layout, receipts, bank accounts) and their tiny parsers (≈ 0.7 KB), the `finance` door (≈ 0.05 KB), nav entries (≈ 0.05 KB). **Target ≤ +0.8 KB (≤ 198.0 KB).** Each web PR reports before and after; over 199.8 KB blocks the merge.
- **Fallbacks if it overruns:** payment plans becomes a section of `settings/sales.tsx` (`?section=plans`), and bank accounts a section of the finance route (`?tab=accounts`), saving two routes.
- `bundle-check.mjs`: FORBIDDEN adds `features/subscriptions/`, `features/finance/`, `features/payments/`, `features/branding/`, `packages/shared/src/payments/`, `packages/shared/src/brand/contrast`; ALLOWED adds the new parsers.
- **Chunk budgets (gzip):** subscriptions list ≤ 25 KB; detail ≤ 30 KB; New subscription sheet ≤ 35 KB (includes `buildSchedule` and decimal.js only if decimal.js isn't already in a shared vendor chunk: measure); reserve sheet ≤ 12 KB; price sheet sheet ≤ 10 KB; branding ≤ 18 KB; payment plans ≤ 18 KB; receipts ≤ 25 KB; record receipt ≤ 25 KB.

**States:** content-sized skeletons; inline **Try again**; cached reads offline with writes off; 375 px with no sideways scroll; dark mode on tokens (the public page and PDFs are light by design); axe light and dark; 44 px targets; sticky primary actions on phones.

---

## 9. PDFs and the public page in short

| Output | Drawn | Stored | Branding | Notes |
|---|---|---|---|---|
| Letter of offer (with schedule annex) | after commit, from the snapshot | yes (`letter_of_offer_pdf`), once per version; void re-render kept beside | snapshot | emailed to the buyer; **Share** and **Download** |
| Receipt | after commit (payments) | yes (`receipt_pdf`) | snapshot | not while held; reversed re-render |
| Price sheet (staff and public) | on request | **no** (oRPC `File` for staff; streamed for public) | live | QR only with a live link; public renders capped at 2 at once |
| Public page | on request, HTML | no | live | zero JS, noindex, no cookies, no caching, no-referrer |

- **QR code:** `qrcode-generator` (MIT, ~12 KB, no dependencies, API only) produces the module matrix, drawn as react-pdf `Svg` rects. Writing Reed–Solomon by hand isn't worth the risk; nothing else in the stack encodes QR. Pinned version; the web never loads it.
- **Fonts:** Inter (embedded, 0037) in PDFs; system fonts on the public page.
- **Performance:** measured in PR 2 with a 300-unit project: target ≤ 800 ms render, ≤ 400 KB file. Over that, the public PDF gets a 60-second per-project in-memory cache keyed by `(link, as-at minute)` (spec allows "no caching beyond the request" for the page; the PDF cache would be a departure, logged in CHANGES only if needed).

---

## 10. Seed (golden thread): `apps/api/src/db/seed-subscriptions.ts`, `seed-branding.ts` (+ `-data.ts`)

Through the real services with `today` passed explicitly (cores take `{ now, today }`), after `seed-buyers.ts` and before payments' seed:
- **Branding:** Vento Homes Ltd's fictional logo (`sample-files.ts`, marked "SPECIMEN"), primary `#14532D` (deep green), contact details, tagline "Homes built to last"; Parkview Residences SPV Ltd its own logo and colour.
- **Letter terms:** Victoria Gardens Phase 2 and Lekki Pearl with placeholder clauses.
- **Subscriptions:** Adaeze A-14 (₦85,000,000, 24 months, 30%; payments' receipt activates it); Chidi Parkview B-02 (₦82,320,000 = £42,000.00 at ₦1,960/£ CBN, 12 months; activated by payments' seed); Tunde Bakare Lekki Pearl C-09 (₦72,000,000, 12 months, subscribed about 9 months ago); **Kelechi Nwosu** (new buyer, Lagos, NIN verified by Ngozi) Lekki Pearl C-04 (₦72,000,000, 12 months).
- **Reservation:** Ifeoma Nnaji on C-05, ending in 31 hours.
- **Discount waiting:** Bola Ade, Lekki Pearl C-11, 7% (₦5,040,000), "Repeat buyer", requested by Grace, waiting for Olumide (the unit held for him).
- **Abuja Heights** plots stay blocked (no sale possible).
- **Live price sheet link** for Victoria Gardens Phase 2 (token printed by the seed to the console for the demo, never stored in plain).
- **Ebube Holdings** (flagged) gets no subscription; Ifeoma's KYC stays pending.
- `seed-subscriptions.test.ts`: statuses, the hold, the pending request, unit statuses consistent with reservations and subscriptions, the link resolves, branding resolved per company.

---

## 11. File-by-file change list

**PR 2 · Branding and price sheet API, public page (backend)**
- Shared: `brand/branding-schema.ts`, `brand/contrast.ts` (+ test), `brand/index.ts`; `sales/price-sheet-schema.ts` (+ test); `files/purposes.ts` (`brand_logo`, `minWidth`); `common/errors.ts`; `audit/actions.ts`, `audit/sales-labels.ts`, `audit/labels.ts` (platform); `contract.ts` (`branding`).
- API: `db/schema/branding.ts`, `db/schema/price-sheet.ts`, `index.ts`; `drizzle/0054_branding_price_sheet.sql`, `0055_branding_guards.sql`; `lib/errors.ts` (`GuardName`); `modules/files/files.service.ts` (`minWidth` via `storage/image-size.ts`, new + test); `modules/branding/*` (service, brand-for, preview, router, tests); `pii/sealed-values.ts` (generalise `sealIdNumber` to `sealValue(field)`; ID numbers unchanged) (+ test); `modules/sales/price-sheet-model.ts`, `price-sheet.service.ts`, `price-sheet-links.ts`, `price-sheet-model.test.ts`, `price-sheet.service.test.ts`; `public/price-sheet.routes.ts`, `public/price-sheet-html.ts`, `public/semaphore.ts`, `public/price-sheet.routes.test.ts`; `app.ts` (mount before auth; redact `/p/` in the request log); `documents/pdf/letterhead.tsx` (brand), `brand.ts` (logo bytes loader), `price-sheet.tsx`, `qr.tsx`; `documents/pdf/po-document.tsx` (letterhead props); `modules/projects` and `modules/entities` archive services (turn off links); `modules/checklist/items.ts`; `router.ts`; `apps/web/vite.config.ts` (`/p` proxy); `package.json` (`qrcode-generator`).
- Seed: `seed-branding.ts`, `-data.ts`, test; `sample-files.ts` (two specimen logos).
- Tests: `test/isolation.test.ts`, `permissions-matrix.test.ts`, `procedure-guard.test.ts` (branding on `platform`).

**PR 3 · Reserve and subscribe API (backend; payments builds the `modules/payments/` files)**
- **The plan a sale uses** (payments PR 1 review): `createSubscriptionCore` calls `templateForSale(tx, ctx, projectId, planTemplateId)` after locking the unit, and builds the schedule with `saleScheduleInput(template, choices)` then `buildSchedule`; the deposit minimum, months cap and plan price change % always come from the stored template, never from the request. A schedule field error is BAD_REQUEST `schedule_invalid` with the schedule's words; a different digest is `plan_changed`.
- Shared: `sales/reservations-schema.ts`, `subscriptions-schema.ts`, `letters-schema.ts`, `contract-price.ts` (+ tests, + property test), `catalog.ts` (statuses, reasons), `contract.ts`; `approvals/catalog.ts` (`sales.discount.approve`); `audit/*`; `common/errors.ts`.
- API: `db/schema/subscriptions.ts`, `sales.ts` (settings columns), `payments.ts` (`schedule_rows`); `drizzle/0056_subscriptions.sql`, `0057_subscriptions_guards.sql`; `lib/counters.ts` (kinds); `modules/sales/` new files of §4 and their tests (`reservations.service.test.ts`, `subscription-create.test.ts`, `subscription-offer.test.ts`, `settle.test.ts`, `discount.approvals.test.ts`, `subscriptions.concurrency.test.ts`, `subscriptions.guards.test.ts`, `contract-price.parity.test.ts`, `letters.test.ts`, `sales.consistency.test.ts`); `modules/sales/seam.ts`; changed `buyer-access.ts`, `kyc-verifiers.ts`, `kyc.service.ts`, `buyers.service.ts`, `units.service.ts` (archive), `sales-home.service.ts`, `sales-settings.service.ts`, `sales.router.ts`; `modules/payments/schedules.ts`, `money-read.ts`, `seam.ts`, `payment-instructions.ts` (returns `missing` until PR 4); `modules/land/encumbrance-emails.ts`; `approvals/registry.ts`; `documents/pdf/letter-of-offer.tsx`; `platform/cli/sales.ts`, `main.ts`; `test/module-boundaries.test.ts`, `factories.ts` (`createSubscription`, `reserve`), isolation, matrix.
- Seed: `seed-subscriptions.ts`, `-data.ts`, test.
- Docs: decision 0042 marked built; RUNBOOK (`sales sweep` every 15 minutes).

**PR 5 · Settings and price sheet web (frontend)**: `routes/_app/_shell/settings/branding.tsx`, `settings/payment-plans.tsx`; `features/branding/*` (page, form, logo field, colour field, preview frame, company section, words, tests); `features/payments/plans/*`; `features/sales/price-sheet/*` (sheet, link section, words, tests); `features/settings/sections.ts`; `settings/companies` sheet; `lib/pdf-share.ts` (moved); units page search and toolbar; `scripts/bundle-check.mjs`; e2e `settings/branding.spec.ts`, `sales/price-sheet.spec.ts` (incl. the public page via `request`), `finance/plans-and-accounts.spec.ts` (plans part).

**PR 6 · Reserve and subscribe web (frontend)**: `routes/_app/_shell/sales/subscriptions.{-$subscriptionId}.tsx`; `features/subscriptions/*` (search, queries, list, cards, detail, price card, letters card, checklist, extend sheet, words, tests); `features/subscriptions/new/*` (stepped sheet, steps, footer, values, fx block, discount field, done panel, tests); `features/payments/plan-card/*`, `features/payments/schedule-table.tsx`; `features/sales/reserve/*`; `features/sales/letter-terms/*`; unit sheet actions; buyer page **Start subscription** and the relationships card's subscriptions; `sales-layout.tsx`; `sales-commands.tsx`; `features/sales/home/*`, `features/shell/home-kpis.ts`; bundle-check; e2e `sales/reserve.spec.ts`, `sales/new-subscription.spec.ts`, `sales/accessibility.spec.ts`.

PR 1, PR 4 and PR 7 are in the payments plan.

---

## 12. Tests

**Shared:** contract price lines (no discount; 7% → ₦5,040,000 on ₦72,000,000; % rounds to the naira; plan +12% on ₦79,560,000 after discount; −5% outright); foreign division to the cent; discount limit exact at 5.00% and 5.01%; `offerValidUntil` across month ends; `brandColours` over the sampled range (every output pair ≥ 4.5:1, accent ≥ 3:1), mid-tones deepened, pure black and white handled.

**Parity:** the subscription money checks vs `contractPrice` and `foreignAmount` on 10,000 random cases in Postgres (risk 4).

**Services (real Postgres, `withRollback`):**
- **Reserve:** happy path; quick-add with duplicate; blocked parcel, no linked parcel, archived project or company, no price → refused; held unit for another buyer refused with the copy; expired hold settled on the next reserve; extend once; release and Undo; Undo too late.
- **Subscribe:** create in one transaction (subscription `offered`, charges, schedule v1 summing exactly, unit `reserved`, reservation converted, letter snapshot and number, audits); `prices_changed` when a scheduled list became current or the draft list id differs; `plan_changed` on a digest mismatch; retired template refused; GBP stores rate, source, date and the fixed price; within-limit discount at once; above-limit discount waits, holds the unit, creates nothing; approval creates it; rejection releases the hold; execute refuses (stale) when the land became blocked or the list changed; the maker can't approve; KYC with an expired ID reopens to `pending`; a flagged buyer's offer is created but never activates.
- **Activation and lapse:** deposit paid + KYC verified → `active` (either order: receipt first, verify first); deposit paid but source of funds missing at a price above the verified rule → stays `offered` with "KYC: source of funds needed"; part deposit at the offer date doesn't lapse; nothing received lapses (rows void, letter void, unit available) via the sweep and via `settleUnit`; Lagos midnight at 23:30 UTC.
- **Extend offer:** moves the deposit date, LO v2, v1 superseded; past the first instalment refused; more than one period refused.
- **Slice 2 seams:** `buyerScope` hides a buyer whose only sale is in another company from a limited member, shows a buyer with no sale; `salesAgentsOf` blocks the agent from verifying; `buyerCompaniesOf` narrows "someone else"; archiving a buyer with an offer refused.
- **Price sheet:** sellable only (reserved, sold, not released, archived, blocked, unpriced all left out); left-out counts; scheduled list takes over at Lagos midnight; no list; none available; plan cards "From" price; title fact only for C of O granted; the payload contains no seeded buyer name, SUB number, staff name, email or phone (string search over the JSON model, the HTML and the PDF text).
- **Links:** create, copy (token unsealed matches), turn off → 404, Undo restores the same address, create again → new address, old dead; project archive and company archive turn it off; feature off → 404; a guessed token and another organization's token → the same 404 after the same limiter; 31st view in a minute from one IP → 429 before any query (spy on the db); PDF counts double; headers (`X-Robots-Tag`, CSP, no-referrer, no-store) on 200, 404 and 429; no `Set-Cookie`; the request log shows `/p/<redacted>`; the semaphore returns 429 on a third concurrent PDF.
- **Branding:** save, company own, back to same; SVG, 3 MB and 300 px-wide files refused with the copy; deepened flag; an issued letter keeps its snapshot after a branding change; the PO letterhead picks up the logo for new POs only.
- **Letters:** render after commit; render failure leaves the letter retryable; email failure returns the message without undoing; email goes to the buyer only.

**Guards (`subscriptions.guards.test.ts`, `branding.guards.test.ts`):** every trigger and check in §3, including the deferred schedule balance and the frozen money columns.

**Concurrency (`subscriptions.concurrency.test.ts`):** two reserves on one unit (one wins, the other gets "…was just reserved by Grace Umeh"); two creates on one unit; reserve vs create; create vs the sweep expiring its reservation; discount execute vs the hold expiring; receipt vs KYC verify (activation exactly once); receipt vs lapse.

**Consistency (`sales.consistency.test.ts`):** after every scenario above, one SQL check that no unit is `reserved` without an active reservation or offered subscription, none `subscribed` without an active or completed subscription, and none `available` with either.

**Cross-cutting:** `isolation.test.ts` adds every id-taking procedure (reservations, subscriptions, letter links, letter terms, price sheet by project, link restore, branding company, a foreign `planTemplateId`, `priceListId`, `contactId`); `permissions-matrix.test.ts` (nine roles plus a company-limited and a project-limited member); feature off: every Sales procedure NOT_FOUND, `/p/…` 404, Home parts absent; `module-boundaries.test.ts`; `EXPLAIN ANALYZE` of the subscriptions list and the price sheet model on 2,000 units, p95 ≤ 200 ms.

**Web unit:** search parsers; the stepped sheet's values (step validation, pinned footer, refusal routing to the right step, input kept); discount field (% ⇄ ₦, limit hint); FX block (prefill, source required); plan step with `buildSchedule`; reserve sheet states; extend refusal inline; price sheet link section (create, copy, turn off, Undo); branding colour field and the deepened note; letters card per `can`; Home queue words.

**e2e (desktop and 375 px; axe light and dark; the tester and ui-designer click every button):**
- `sales/reserve.spec.ts`: reserve C-xx for a seeded buyer in 2 taps; a second context gets the refusal; extend once; release → Undo.
- `sales/new-subscription.spec.ts` (J-SAL-03): six clicks to SUB created with the letter; GBP buyer with a typed rate; a 7% discount sends for approval and the owner approves in a second context; `prices_changed` after approving a new list mid-flow; Share letter on the mobile project.
- `sales/price-sheet.spec.ts` (J-SAL-10): preview counts, Download PDF, Create link → open the public page without a session (no cookies, meta robots, no buyer names), Turn off → 404 → Undo → works.
- `settings/branding.spec.ts` (J-ONB-14): upload logo, pick a mid-tone (the note shows), save; Parkview's own branding; a Sales member sees it read-only.

---

## 13. Docs in the same PRs

- **Decisions:** 0042, 0043, 0044 accepted with this plan, marked built by PR 3, PR 4 and PR 2; README rows (added now).
- **DOMAIN.md:** Reservation (approval hold, Undo), Subscription (KYC satisfied, never moves back, `sales_agent`), Discount (% to the naira), Letter of offer (versions, superseded, void), Letter terms, Price sheet link (sealed and hashed token, turn-off reasons, Undo 15 minutes), Branding (resolution order, contrast), new term **Sellable**.
- **SCREENS.md:** rows 128, 129 (Sales part), 144–147, 151, 152, 251, 286 (letter of offer), 294, 295, Sales home and MD rows → `built (slice 3)`; public page and price sheet PDF note "API-rendered, no board". **CHANGES.md:** discount % rounds to the naira; no FX "Edited" tag (no rates); the price sheet preview is an iframe of the server's HTML; phone tabs deferred if the shell lacks them; Branding's preview shows the price sheet and letter heading only.
- **DESIGN-NOTES.md:** subscription status colours; brand colours only inside documents, the public page and sandboxed previews.
- **Journeys:** `04-sales.md` J-SAL-03 and J-SAL-10 `built (slice 3)` with tests; `01-onboarding-and-access.md` J-ONB-14 `built`; golden thread steps 9, 10 and 12 checked against the seed.
- **Help:** `docs/help/sales/reserve-a-unit.md`, `create-a-subscription.md`, `extend-an-offer.md`, `share-availability-and-prices.md`, `docs/help/settings/brand-your-documents.md`; index.
- **CHANGELOG.md:** "Sales (early access): reserve units, create subscriptions with a payment plan and a branded letter of offer, discounts above the limit with approval, and share a live availability and price sheet."
- **ARCHITECTURE.md:** `modules/branding`, `public/` (the only non-oRPC routes besides health and auth), the seam files and boundary test, `sales sweep`. **RUNBOOK:** cron line; reverse-proxy route `/p/*` → API; the QR dependency.

---

## 14. Risks and security review points

1. **Write skew on activation.** Receipt and KYC verify must each lock the subscription before reading the other's fact; tested with two connections. Any new path that can activate must go through `activateReady`.
2. **Unit status drift.** Status is stored and moved by several paths (reserve, create, sweep, approvals `released`, receipts). The consistency test and the guard's move list are the safety net; there's no trigger tying unit status to reservations (too heavy). If drift is ever seen in production, add a deferred constraint trigger.
3. **Rate limiter is per instance and in memory.** Fine for one API instance; a second instance halves its strength. The RUNBOOK notes it; move to Postgres or Redis before scaling out.
4. **Postgres vs decimal.js rounding** in the money checks (`round(x / rate, 2)`): both round half away from zero, but Postgres' division scale could differ at a boundary. The 10,000-case parity test runs in PR 3; if it ever fails, the check is dropped and the service plus test remain.
5. **Price list changes mid-flow** are caught by `listPrice`/`priceListId` and the digest; the approval path re-checks at execute and expires with the reason.
6. **No FX table:** rates are typed, so a wrong rate fixes a wrong foreign price for the life of the sale. Mitigation: required source and date, "Last used" prefill, review step shows "≈ ₦" on every line (question 4).
7. **Branding is customer-supplied content in customer-facing documents.** PNG/JPEG only, sniffed, size and width checked, no SVG; colours validated; text fields length-bounded and escaped in HTML (Hono's `html` escapes) and drawn as text in PDFs.
8. **PDF render cost** on the public route: semaphore, double-counted limits, and a measured 300-unit render in PR 2.
9. **AML values are unverified** (three rules). `sales` and `finance` stay `internal` until compliance verifies them (release checklist).
10. **Lagos dates** for offer validity, lapses and "Sold this month": `lagosTodayIso()` server, `todayInLagos` web; tested at 23:30 UTC.
11. **Home budget**: +0.8 KB estimated; fallbacks in §8.

**Security review (PR 2 and PR 3 before merge; full audit before `sales` leaves `internal`):** the public route (token entropy and shape check, hash lookup without organization context, limits before the database, identical 404s, headers, no cookies, no-referrer, CSP, payload free of personal data, logo route content type, render semaphore, request-log redaction, proxy route); sealed tokens (0041 keyring reuse, additional data binding); branding uploads (sniffing, dimensions, no SVG, HTML escaping in previews and the sandboxed iframe); the discount plug-in (maker excluded, execute re-checks, `released` frees the hold); `buyerScope` and subscription scope for limited members; module boundaries; the `sales sweep` CLI's `VENTO_CRON` gate; letter emails to the buyer only with no other buyer data.

---

## 15. Size and split

About **22 developer-days** for both plans, in seven PRs behind `sales` and `finance` (both `internal`; release hold: neither leaves `internal` until all seven have merged, the AML rules are verified and the security audit is done, payments question 2).

| # | PR (branch) | Built by | Depends on | Size |
|---|---|---|---|---|
| 1 | Payments plans and schedule maths API (`feat/payments-plans-api`): shared maths and property tests, templates, starter templates, `0052–0053`, decision 0042 text | **payments** | `main` | ~2.5 days |
| 2 | Branding and price sheet API, public page (`feat/sales-price-sheet-api`): §11 PR 2, `0054–0055`, decision 0044 | **backend** | PR 1 merged (plan cards read templates); can start in parallel | ~3.5 days |
| 3 | Reserve and subscribe API (`feat/sales-subscribe-api`): §11 PR 3, `0056–0057`, schedules and money read | **backend** + **payments** (`modules/payments/*`) | PR 1, PR 2 | ~5 days |
| 4 | Receipts API (`feat/payments-receipts-api`): payments plan, `0058–0059`, decision 0043 | **payments** | PR 3 | ~4 days |
| 5 | Settings and price sheet web (`feat/sales-price-sheet-web`) | **frontend** | PR 1, PR 2 | ~2.5 days |
| 6 | Reserve and subscribe web (`feat/sales-subscribe-web`) | **frontend** | PR 3 (fixtures from the shared commit earlier) | ~3.5 days |
| 7 | Receipts web (`feat/payments-receipts-web`) | **frontend** (payments reviews the money copy) | PR 4 | ~2.5 days |

- **Parallelism:** the shared commit of each API PR comes first (schemas, contract, pure maths), so frontend builds against fixtures the same day. PR 2 and PR 1 run side by side; PR 5 starts once PR 1's and PR 2's shared commits exist; PR 6 and PR 4 run side by side; PR 7 last.
- **Reviews:** **security** on PR 2, PR 3 and PR 4; **ui-designer** on PR 5–7 and on the PDF and public page drafts before PR 2's templates; **reviewer** on all.
- **Follow-ups (not planned):** an FX rates table (Finance); phone bottom tabs for the Sales home if the shell lacks them; a shared rate limiter for several instances; letter of offer e-signature (R3); price sheet in foreign currency (out of scope).

---

## Questions needing the owner's decision

The owner accepted every recommendation on 8 Dec 2026.

1. **Decision 0042, *The Sales–payments seam*:** schedules are stored rows created in Sales' transaction; statuses and money are worked out on read; `subscriptionMoney` is the only money read; the two modules call each other only through `sales/seam.ts` and `payments/seam.ts`, inside one transaction, with one lock order? *Recommended:* yes. *Why:* "no unit sold twice" and "active the moment the deposit lands" both need one transaction, and the boundary keeps two teams from reaching into each other's tables.
2. **Decision 0043, *Receipts and the ledger*:** every receipt carries what a journal entry needs, the ledger seam is a no-op now, and the ledger brick posts every earlier receipt and reversal once, idempotently? *Recommended:* yes. *Why:* receipts are never edited, so a catch-up is exact, and collections don't wait for the ledger (payments question 12).
3. **Decision 0044, *Public share pages*:** `/p/<token>` served by the API as plain HTML with no JavaScript, the token looked up by its hash and kept sealed with the organization's data key so staff can copy it again and the PDF can print its QR? *Recommended:* yes. *Why:* zero JavaScript beats the 100 KB target on 3G, nothing of the app or its cookies is exposed, and slice 4's application form reuses it.
4. **FX rates in this release:** Finance has no rates table yet, so the rate is always typed with its source and date, pre-filled from the last rate the organization used in that currency, with no "Edited" tag until Finance's rates exist? *Recommended:* yes. *Why:* it covers Chidi's case today without building Finance's rates screen early.
5. **Charges and discounts maths:** a % charge is on the list price (before discount and plan change), and a discount typed as % becomes naira rounded half up to the whole naira? *Recommended:* yes. *Why:* "charges are never discounted" and whole-naira prices match the plan change's rounding and how letters are quoted.
6. **AML cash rules:** hold cash at or above ₦5m/₦10m (the spec) although s.2(1) says "in excess of"; with no rule for the date, hold every cash receipt; when nobody but the recorder or the agent has Compliance edit, allow clearing with "No one else could clear" (as KYC)? *Recommended:* yes. *Why:* the cautious reading until compliance confirms, and small teams aren't locked out.
7. **Source of funds at activation:** when a contract price reaches the verified threshold and the buyer's verified KYC has no source of funds, the offer is still created but doesn't go active until source of funds is added and re-verified? *Recommended:* yes. *Why:* the sale isn't blocked at the desk, and the law's check still happens before the sale is live.

---

## Owner decisions during PR 3 (9 Dec 2026)

All three as recommended:

- **A. FX rate check.** A foreign-currency sale whose rate is more than the tolerance off the last rate the organization used for that currency goes through `sales.discount.approve`, as a discount above the limit does (the request is titled "FX rate 10.00% off · Unit A-02"; its amount is the naira the difference makes). The tolerance is a Sales setting, default 5% (`sales_settings.fx_tolerance_percent`, 0059). No earlier rate in that currency: no check. `sales.subscription.created` records `fxRate` and `fxRateDate` in `after`; the draft returns `fxTolerancePercent` so the flow can warn.
- **B. Hold limit.** One agent may have at most the organization's hold limit of active holds at once, approval holds included (`sales_settings.hold_limit`, default 10; CONFLICT `hold_limit`: "You already have 10 units on hold, the most allowed. Release one or turn one into a sale first."). Holds whose time has passed but the sweep hasn't reached don't count. `reservations.create` is rate-limited (30 a minute per person). **Releasing:** a hold's maker with Sales edit releases their own; anyone else's hold, or an approval hold, needs Sales edit **and Sales approve** (a sales manager: Owner by default). The permission model has no "manage" action, so approve is the nearest; releasing an approval hold cancels its request.
- **C. Rejected discount.** When the discount was asked on the buyer's own earlier hold and that hold still has time left, a rejection, expiry or cancel gives the hold back with its original end instead of ending it (`sales.reservation.restored`, reason `discount_not_approved`). A hold made for the request itself still ends.

## Later slices at a glance

- **Slice 4 · Application form:** reuses 0044's public route pattern (hash-only tokens: single use, no need to show again), branding and form options.
- **Slice 5 · Import:** subscriptions created `active` with payments' opening positions; the consistency test extends.
- **Slice 6 · Allocation:** `sales_documents.kind = allocation_letter`, `percentPaid` from the read model.
- **Slice 7 · Ending a sale:** `cancelled` and `defaulted` moves (already allowed by the guard), `voidSchedule(…, 'ended')`, refunds (payments slice 5).
