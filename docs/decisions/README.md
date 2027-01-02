# Decision records

Short records of decisions that shape the product or the code, so nobody has to rediscover *why*. One file per decision, numbered, never rewritten: when a decision changes, add a new record that **supersedes** the old one and mark the old one `superseded by NNNN`.

Write one when a choice is hard to reverse, affects several modules, or will make a future reader ask "why did they do it this way?". The architect proposes them in plans; whoever implements the plan commits them.

| # | Decision | Status |
|---|---|---|
| [0001](0001-monorepo-and-stack.md) | Monorepo and stack | accepted |
| [0002](0002-developers-only-all-modules.md) | Developers only, all ten modules in v1 | accepted |
| [0003](0003-organization-and-entities.md) | Organization contains entities (SPVs) | accepted |
| [0004](0004-money-and-ledger.md) | Money as decimals, append-only ledger per entity | accepted |
| [0005](0005-statutory-rules-as-data.md) | Statutory rules are data with effective dates | accepted (`statutory_rules` built in Projects slice 4 PR 2; first rule VAT, unverified) |
| [0006](0006-maker-checker-and-audit.md) | Maker-checker approvals and append-only audit | accepted |
| [0007](0007-ai-optional-add-on.md) | AI is an optional, suggest-only add-on, cheapest model that passes | accepted |
| [0008](0008-public-repository.md) | The repository is public | accepted |
| [0009](0009-same-origin-web-and-api.md) | Web and API on the same origin | accepted (per host since 0067) |
| [0010](0010-better-auth-identity-own-access.md) | Better Auth for identity; organizations and access are ours | accepted |
| [0011](0011-append-only-audit-events.md) | Audit events: one append-only table, written in the caller's transaction | accepted |
| [0012](0012-uuidv7-and-same-organization-keys.md) | Database-generated UUID v7 ids and same-organization foreign keys | accepted |
| [0013](0013-tab-organization-guard.md) | Each tab names its organization; the server refuses a mismatch | accepted |
| [0014](0014-entity-is-a-view-filter.md) | The current entity is a view filter in the URL, never an access input | accepted |
| [0015](0015-platform-configuration-lives-outside-organizations.md) | Platform configuration lives outside organizations | accepted (trust model amended by 0021; super-admins by 0023) |
| [0016](0016-feature-availability-declared-in-the-contract-enforced-in-me.md) | Feature availability: declared in the contract, enforced in member, read from memory | accepted |
| [0017](0017-transactional-email-through-postmark-with-delivery-tracked-o.md) | Transactional email through Postmark, with delivery tracked on invitations | accepted |
| [0018](0018-entities-are-called-companies-on-screen.md) | Entities are called companies on screen; code keeps "entity" | accepted |
| [0019](0019-passkeys-count-as-two-step.md) | Passkeys count as two-step; the authenticator app stays the fallback | accepted (host updated by 0022; console passkeys on the admin host by 0067) |
| [0020](0020-approximate-place-from-an-offline-ip-database.md) | Approximate place from an offline IP database, looked up once at sign-in | accepted |
| [0021](0021-the-console-is-a-separate-area-behind-fresh-two-step.md) | The console is a separate area on the same origin, behind fresh two-step | accepted (amends 0015's trust model; entry path amended by 0023, host by 0022; own app and host by 0067) |
| [0022](0022-the-product-is-always-called-vento-real-estate.md) | The product is always called Vento Real Estate | accepted |
| [0023](0023-staff-accounts-are-separate-from-customer-accounts.md) | Staff accounts are separate from customer accounts and join by invitation | accepted (amends 0015 and 0021; staff sign-in on the admin host by 0067) |
| [0024](0024-one-approvals-engine-request-approve-execute.md) | One approvals engine: request, approve, execute | accepted (no-rule behaviour amended by 0026) |
| [0025](0025-private-file-storage.md) | Private file storage: one S3-compatible bucket, direct multipart uploads, short-lived signed links | accepted |
| [0026](0026-an-approvable-action-can-require-a-rule.md) | An approvable action can require a rule | accepted (amends 0024 for actions that declare it) |
| [0027](0027-the-sales-block-is-a-rule.md) | The sales block is a rule, not a stored status | accepted |
| [0028](0028-boundaries-are-survey-beacons-worked-out-in-the-app.md) | Boundaries are survey beacons; geometry is worked out in the app, not PostGIS | accepted (amended 30 Nov 2026: coordinate systems from the public EPSG registry, gate G1 dropped) |
| [0029](0029-maps-leaflet-with-osm-raster-tiles.md) | Maps: Leaflet with OSM-based raster tiles from Stadia Maps, only on land screens | accepted (provider account and NDPA basis open, gate G2) |
| [0030](0030-project-limits-narrow-company-limits.md) | Project limits narrow company limits; the project filter is a view filter | accepted (built in Projects slice 2; slice 1 routes every query through `projectScope`) |
| [0031](0031-offline-queue-for-site-work.md) | Offline queue for site work: a per-person outbox in IndexedDB, a hand-written service worker, idempotent saves | accepted (amends 0025: 30 uploads in progress per person) |
| [0032](0032-site-photos-made-on-the-phone-hidden-never-deleted.md) | Site photos: made on the phone, stripped of metadata, hidden but never deleted | accepted (retention per purpose for legal before release) |
| [0033](0033-spreadsheet-import-parsed-in-the-browser.md) | Spreadsheet import: parsed in the browser, staged and checked on the server, saved only on Import, undone by job | accepted (server side built in Projects slice 3 PR 2; the browser side in PR 4); superseded in part by [0094](0094-bank-statement-lines-are-imported-unposted-matched-by-exact-rules-and-wait-in-unmatched-money-in.md) (statement import doesn't need `platform.import`) |
| [0034](0034-phase-budgets-are-stored-sums-of-the-boq.md) | Phase budgets are stored sums of the BoQ; budgets weight progress; the original budget is kept once | accepted (built in Projects slice 3 PR 1; amended by 0035) |
| [0035](0035-original-budget-kept-by-owner-or-admin.md) | The original budget is kept by an Owner or Admin; approvals for post-baseline BoQ changes and an owner-only superseding baseline come before purchasing or Finance read budgets | accepted (amends 0034; built in Projects slice 3 PR 1) |
| [0036](0036-one-contacts-table-with-roles.md) | One contacts table with roles; each role's details in its own table | accepted (built in Projects slice 4 PR 2: vendors and contractors) |
| [0037](0037-documents-rendered-to-pdf-on-the-server.md) | Documents are rendered to PDF on the server from a snapshot taken at issue, stored once, served by short link | accepted (built in Projects slice 4 PR 4: the purchase order PDF) |
| [0038](0038-budget-changes-after-baseline-wait-for-approval.md) | Budget changes after the baseline wait for approval; an owner can supersede the baseline | accepted (builds 0035's follow-ups; built in Projects slice 4 PR 1) |
| [0039](0039-own-class-merge-instead-of-tailwind-merge.md) | Our own class merge in `cn` instead of tailwind-merge (Home's first load 199.8 → 193.9 KB) | accepted |
| [0040](0040-list-prices-from-dated-approved-price-lists.md) | A unit's list price is worked out from dated, approved price lists, never stored on the unit | accepted; built (Sales slice 1 PR 1) |
| [0041](0041-encrypted-personal-ids.md) | Personal ID numbers are encrypted at rest with a data key per organization, matched by a keyed hash, shown only as the last four | built (Sales slice 2 PR 1, 8 Dec 2026) |
| [0042](0042-the-sales-payments-seam.md) | The Sales–payments seam: stored schedules, money worked out on read, one transaction across two modules | accepted (8 Dec 2026) |
| [0043](0043-receipts-carry-what-the-ledger-needs.md) | Receipts carry what the ledger needs; the ledger posts earlier receipts once when it ships | accepted (8 Dec 2026) |
| [0044](0044-public-share-pages-rendered-by-the-api.md) | Public share pages: hashed and sealed tokens, rendered by the API without JavaScript | accepted (8 Dec 2026) |
| [0045](0045-buyer-facing-outputs-carry-only-the-developers-brand.md) | Buyer-facing outputs carry only the developer's brand; amends 0022 | accepted (8 Dec 2026) |
| [0046](0046-the-application-form-is-an-api-page-improved-by-one-script.md) | The application form is an API page that works without JavaScript, improved by one small script; amends 0044 | accepted (14 Dec 2026) |
| [0047](0047-application-files-held-for-review.md) | Application files are held for review where they can be erased; the ID number is re-sealed on Accept; amends 0025 and 0041 | accepted (14 Dec 2026) |
| [0048](0048-imported-sales-carry-their-import.md) | Imported sales carry their import; Undo deletes them inside the undoing transaction only | accepted (14 Dec 2026) |
| [0049](0049-an-allocation-is-a-record-and-the-units-allocated-follows-it.md) | An allocation is a record, and the unit's `allocated` follows it | accepted (15 Dec 2026) |
| [0050](0050-jit-off-for-the-apps-connections.md) | JIT off for the app's connections | accepted (15 Dec 2026) |
| [0051](0051-ending-a-sale-is-a-record-and-its-refund-is-worked-out-once.md) | Ending a sale is a record, and its refund is worked out once | accepted (15 Dec 2026) |
| [0052](0052-automatic-reminders-are-sent-at-most-once-per-row-and-stage.md) | Automatic reminders are sent at most once per row and stage | accepted (15 Dec 2026) |
| [0053](0053-a-reschedule-is-a-record-and-schedule-rows-stay-in-one-version.md) | A reschedule is a record, and schedule rows stay in one version | accepted (20 Dec 2026) |
| [0054](0054-a-part-paid-row-is-split-by-moving-its-allocation.md) | A part-paid row is split by moving its allocation | accepted (20 Dec 2026) |
| [0055](0055-finance-opens-on-an-overview-accounting-one-level-down.md) | Finance opens on an overview (this month, cash, owed to you, you owe, taxes); accounting is a sub-menu one level down | accepted (14 Dec 2026; numbered 0055 on 22 Dec) |
| [0056](0056-the-ledger-is-its-own-module-and-posts-once-per-source-and-event.md) | The ledger is its own module and posts once per source and event; guards in the database, posting by role, NGN functional | accepted (23 Dec 2026) |
| [0057](0057-books-start-on-a-date-and-earlier-money-is-covered-by-opening-balances.md) | Books start on a date; earlier money is covered by the opening balances; the catch-up posts the rest once; refines 0043, amends 0048 | accepted (23 Dec 2026) |
| [0058](0058-off-plan-revenue-waits-for-handover.md) | Off-plan revenue waits for handover; buyers' money is held, no receivable for instalments, refund due from the refund row; amends 0055 | accepted (23 Dec 2026) |
| [0059](0059-one-chart-of-accounts-per-organization.md) | One chart of accounts per organization, switched on per company, copied from the Vento template | accepted (23 Dec 2026) |
| [0060](0060-accounting-is-its-own-permission-module.md) | Accounting is its own permission module, at company level, behind the `finance.ledger` flag | accepted (23 Dec 2026) |
| [0061](0061-integration-secrets-and-paystack-per-company.md) | Integration secrets are sealed in their own domain; Paystack connects per company with gateway accounts and its own webhook route; amends 0041 for integration secrets only | accepted (23 Dec 2026); built in Finance slice 11; refined by 0087 (statuses, one gateway per Paystack account, the webhook key) |
| [0062](0062-tax-on-bills-vat-on-costs-and-wht-per-line-at-payment.md) | Tax on bills: VAT on costs per company, WHT per line at the payment date, an individual's TIN sealed and shown as the last 4 | accepted (23 Dec 2026; values unverified until the accountant confirms, Q15); refined by 0081 (the tax ID's forms); amended by 0083 (the small-company exemption and a non-resident's authority); built in Finance slice 9 (bill payments, 29 Dec 2026) |
| [0063](0063-books-are-locked-through-a-date-and-refused-at-the-source.md) | Books are locked through a date per company, refused at the source by service and trigger; goods received post on the first open day | accepted (23 Dec 2026); amended by 0075 |
| [0064](0064-jobs-are-cron-commands-and-in-process-follow-ups-over-postgres-rows.md) | Jobs are cron'd commands and in-process follow-ups over Postgres rows; no queue yet | accepted (23 Dec 2026) |
| [0065](0065-journals-bills-and-credit-notes-are-numbered-per-company.md) | Journals, bills and WHT credit notes are numbered per company | accepted (23 Dec 2026) |
| [0066](0066-journal-lines-name-sales-and-buyers-without-a-foreign-key.md) | Journal lines name sales and buyers without a foreign key, so a late import can still be undone; amends 0012 for two columns | accepted (24 Dec 2026) |
| [0067](0067-the-console-is-its-own-app-on-its-own-host.md) | The console is its own app on its own host | accepted (24 Dec 2026; amends 0009, 0019, 0021, 0023) |
| [0068](0068-opening-balances-are-counted-once-when-sent.md) | Opening balances are counted once, when sent; adjustments are typed lines only | accepted 24 Dec 2026 (Finance slice 3 plan; refines 0057) |
| [0069](0069-ask-reads-through-page-services-with-grouped-strict-tools.md) | Ask reads through the pages' own services, with at most 16 grouped strict tools | accepted (24 Dec 2026) |
| [0070](0070-ai-is-a-permission-module-whose-only-action-is-view.md) | AI is a permission module whose only action is View (Ask) | accepted (Ask brick 1) |
| [0071](0071-ask-names-staff-as-the-activity-tab-does.md) | Ask names staff as the Activity tab does; never buyers, vendors or outsiders | accepted (Ask brick 2) |
| [0072](0072-ledger-reports-read-lines-in-one-order-and-roll-the-year-on-read.md) | Ledger reports read lines in one order and roll the financial year when read | accepted 25 Dec 2026 (Finance slice 4 plan) |
| [0073](0073-bank-balances-and-cash-are-finance-figures-read-from-the-ledger.md) | Bank balances and Cash are Finance figures read from the ledger | accepted 25 Dec 2026 (Finance slice 4 plan) |
| [0074](0074-manual-journals-post-only-on-approval-and-are-keyed-to-their-draft.md) | Manual journals post only on approval and are keyed to their draft | accepted 26 Dec 2026 (Finance slice 5 plan) |
| [0075](0075-month-locks-move-only-through-recorded-locks-and-approved-reopens.md) | Month locks move only through recorded locks and approved reopens (amends 0063) | accepted 27 Dec 2026 (Finance slice 6 plan) |
| [0076](0076-the-close-checklist-is-computed-from-registered-checks.md) | The close checklist is computed on read from registered checks | accepted 27 Dec 2026 (Finance slice 6 plan) |
| [0077](0077-exchange-rates-are-organization-data-and-a-used-rate-is-withdrawn-never-changed.md) | Exchange rates are organization data, and a used rate is withdrawn, never changed | accepted 28 Dec 2026 (Finance slice 7 plan) |
| [0078](0078-revaluation-is-worked-out-from-the-ledger-per-foreign-balance-and-corrected-by-running-again.md) | Revaluation is worked out from the ledger per foreign balance, and corrected by running again (refines 0056) | accepted 28 Dec 2026 (Finance slice 7 plan) |
| [0079](0079-a-bill-clears-goods-received-line-by-line-at-their-received-value.md) | A bill clears goods received line by line at their received value | accepted 28 Dec 2026 (Finance slice 8 plan); built in Finance slice 8 (bills, 29 Dec 2026) |
| [0080](0080-a-bill-is-booked-on-an-open-day-after-the-books-start-and-keeps-the-vendors-invoice-date.md) | A bill is booked on an open day after the books start, and keeps the vendor's invoice date | accepted 28 Dec 2026 (Finance slice 8 plan); built in Finance slice 8 (bills, 29 Dec 2026) |
| [0081](0081-an-individual-vendors-tax-id-is-sealed-whichever-form-it-takes.md) | An individual vendor's tax ID is sealed whichever form it takes (refines 0062) | accepted 28 Dec 2026 (Finance slice 8 plan); built in Finance slice 8 (bills, 29 Dec 2026) |
| [0082](0082-voiding-a-posted-bill-is-maker-checker.md) | Voiding a posted bill is maker-checker | accepted 29 Dec 2026 (owner); built in Finance slice 8 PR 5 (29 Dec 2026) |
| [0083](0083-the-small-company-wht-exemption-belongs-to-the-paying-company-and-a-declared-small-supplier-is-a-dated-rule.md) | The small-company WHT exemption belongs to the paying company, and a declared small supplier is a dated rule (amends 0062) | accepted 29 Dec 2026 (Finance slice 9 plan, Q1, Q2, Q4); built in Finance slice 9 (values unverified until the accountant confirms) |
| [0084](0084-a-bill-payment-is-corrected-only-by-an-approved-reversal.md) | A bill payment is corrected only by an approved reversal | accepted 29 Dec 2026 (Finance slice 9 plan, Q3); built in Finance slice 9; amended by 0085 (a remitted payment is never reversed) |
| [0085](0085-wht-is-remitted-per-company-authority-and-month-and-a-remitted-payment-is-never-reversed.md) | WHT is remitted per company, authority and month, and a remitted payment is never reversed | accepted 29 Dec 2026 (Finance slice 10 plan, Q1–Q2); built in Finance slice 10 (due days unverified until the accountant confirms) |
| [0086](0086-a-wht-remittance-is-corrected-only-by-an-approved-reversal-that-cancels-its-credit-notes.md) | A WHT remittance is corrected only by an approved reversal that cancels its credit notes | accepted 29 Dec 2026 (Finance slice 10 plan, Q3); built in Finance slice 10 (PR 4 API, PR 5 web) |
| [0087](0087-a-paystack-connection-is-tested-before-approval-and-a-key-change-keeps-its-account.md) | A Paystack connection is tested before approval, and a key change keeps its account (refines 0061) | accepted 30 Dec 2026 (Finance slice 11 plan); built in Finance slice 11 (PR 2 API, PR 4 web) |
| [0088](0088-virtual-accounts-are-worked-out-from-open-sales-and-shown-only-while-they-can-receive-money.md) | Virtual accounts are worked out from open sales and shown only while they can receive money | accepted 30 Dec 2026 (Finance slice 11 plan); built in Finance slice 11 (PR 3 API, PR 4 web) |
| [0089](0089-paystack-money-is-settled-once-per-transaction-reference-into-receipts-or-the-queue.md) | Paystack money is settled once per transaction reference, into receipts or the queue | accepted 30 Dec 2026 (Finance slice 12 plan); built in Finance slice 12 |
| [0090](0090-a-card-payment-link-is-a-per-sale-public-page-that-starts-a-paystack-checkout-with-our-own-reference.md) | A card payment link is a per-sale public page that starts a Paystack checkout with our own reference | accepted 30 Dec 2026 (Finance slice 12 plan); built in Finance slice 12 |
| [0091](0091-buyers-pay-into-the-companys-bank-account-first-and-paystack-is-its-own-or-ventos.md) | Buyers pay into the company's bank account first, and Paystack is the company's own or Vento's | accepted 30 Dec 2026; amends 0061 and 0087, refines 0088–0090 |
| [0092](0092-a-paystack-settlement-posts-what-paystack-paid-and-is-checked-never-plugged.md) | A Paystack settlement posts what Paystack paid and is checked against its transactions, never plugged | accepted 31 Dec 2026 (Finance slice 13 plan); built in Finance slice 13; supersedes slice 4's "Paystack clearing is never typed" for the gateway's child only |
| [0093](0093-matching-unmatched-money-issues-a-normal-receipt-from-suspense-and-a-reversal-reopens-it.md) | Matching unmatched money issues a normal receipt from suspense, and reversing it reopens the row | accepted 31 Dec 2026 (Finance slice 13 plan); built in Finance slice 13 |
| [0094](0094-bank-statement-lines-are-imported-unposted-matched-by-exact-rules-and-wait-in-unmatched-money-in.md) | Bank statement lines are imported unposted, matched only by exact rules a person confirms, and wait in Unmatched money in | accepted 31 Dec 2026 (Finance slice 14 plan); built in Finance slice 14; supersedes 0033 in part |
| [0095](0095-not-buyer-money-is-a-bank-item-or-a-clearing-journal-with-approval.md) | Not buyer money is a bank item from a statement line, or a clearing journal with approval | accepted 31 Dec 2026 (Finance slice 14 plan); built in Finance slice 14 |
| [0096](0096-the-payment-reference-carries-a-check-letter-and-a-bare-sale-number-stays-exact.md) | The payment reference carries a check letter, and a bare sale number stays an exact match | accepted 1 Jan 2027 (owner, three ways to get paid); built in B1 |
| [0097](0097-a-receipt-closes-a-waiting-transfer-notice-for-its-amount.md) | A receipt by transfer closes a waiting transfer notice for its amount, and its reversal reopens it | accepted 1 Jan 2027 (three ways to get paid, reconciled); built in B3a |
| [0098](0098-the-bank-details-buyers-see-change-only-with-the-owners-approval.md) | The bank details buyers see change only with the Owner's approval | accepted 1 Jan 2027 (owner, three ways to get paid Q6); built in B7 |

Template: [0000-template.md](0000-template.md)
