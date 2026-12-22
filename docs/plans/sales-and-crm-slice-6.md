# Plan: Sales & CRM, slice 6 (allocation and signed contract)

- **Status:** approved 15 Dec 2026: the owner answered every question as recommended. Next: PR 1.
- **Spec:** [sales-and-crm.md](../specs/sales-and-crm.md): the slice 6 row; *Allocation*; *Letters* (allocation letter `AL-0001`, signed contract of sale with versions); *Company branding* "Used by"; *Permissions* ("issue allocation, upload a signed contract" is `sales.edit`); *Allocation and contract (slice 6)* acceptance; *Role homes* (queue item 6); *Behind the scenes* (file purposes `sales_contract`, `allocation_letter_pdf`; audit `sales.allocation.issued`, `sales.document.uploaded`; settings `allocation threshold %`); *Domain changes* (Allocation threshold).
- **Payments:** [payments-and-collections.md](../specs/payments-and-collections.md) says "% paid counts charges and rounds down, which Sales' activation and allocation threshold read". Payments slices 1–3 are merged, so receipts and opening positions already feed `subscriptionMoney`. **No payments slice has to ship with this one.** Payments adds one field and one SQL fragment to its seam (§4).
- **Journey:** J-SAL-07 step 1 (`docs/journeys/04-sales.md`, `draft`), plus a new step for the signed contract. Handover (steps 2–3) stays R4. Test: `apps/web/e2e/sales/allocation.spec.ts`. The journey currently names `allocation-handover.spec.ts`; handover gets its own file in R4.
- **Flags:** `sales` only (still `internal`). The import column (PR 4) also rides `platform.import`, as slice 5 does. No catalog change.
- **Branches:** one per PR (§9), stacked.
- **Migrations:** `0076_allocation_and_contracts.sql` (generated) and `0077_allocation_guards.sql` (custom). The latest on main is `0075_units_back_to_not_released_on_undo`.
- **Decision record (proposed):** **0049**, *An allocation is a record, and the unit's `allocated` follows it* (full text in §10).
- **Design boards:** [DocAllocation](../design/claude-design/DocAllocation.dc.html) (SCREENS row 135, the letter), plus the allocation parts of [SubscriptionDetail](../design/claude-design/SubscriptionDetail.dc.html) and [SubscriptionDetailMobile](../design/claude-design/SubscriptionDetailMobile.dc.html) (the confirm and the *Documents* card). The upload sheet (row 148) and the email (row 296) have no board: `pattern`. `AllocationLetter.dc.html` is an older draft and isn't used.
- **Written:** 15 Dec 2026 by the architect.

## 1. Summary

**The job.** Grace (sales manager) opens Home and sees "A-14 ready for allocation · 52% paid". She taps **Issue allocation letter** (1), and the subscription opens on the confirm "Allocate A-14 to Adaeze Okonkwo?", with what Adaeze has paid and "Email the letter to adaeze@…" on. She taps **Allocate A-14** (2). Toast: "Allocation letter AL-0031 emailed to Adaeze Okonkwo". That's 2 taps and under 10 seconds. In the same transaction A-14 becomes `allocated` and the letter's snapshot is frozen. The branded PDF is drawn and emailed right after commit, and **Share** sends it to WhatsApp from her phone.

Later Grace scans the contract of sale Adaeze signed at the lawyer's office. On the subscription's *Documents* card she taps **Upload signed contract**, picks the PDF and taps **Upload contract**. It becomes version 1. A corrected copy next month becomes version 2, and both are kept.

**Ships behind `sales` (still `internal`):**
- The **allocation threshold** (whole %, default 50) on Settings → Sales.
- **Ready for allocation**, worked out on read: the sale is `active` or `completed`; the unit is still `subscribed`; % paid (cleared money) is at or above the threshold; KYC is satisfied (the activation rule); nothing is overdue; the land isn't blocked; the project has real letter terms. It shows on Home's Sales queue (server-computed, no new code on Home's first load), as a chip on Subscriptions, and on the subscription page with the reason when the button is off.
- **Issue allocation letter**: a `unit_allocations` record, the letter `AL-0001` in `sales_documents`, and the unit set to `allocated`, all in one transaction. It is audited. The letter is branded from a snapshot with the letter of offer's patterns and footer fix (BODY_LINE). It is emailed to the buyer, and **Share** / **Download PDF** work.
- **Reissue allocation letter** (question 6): version 2 with a reason, same AL number, unit unchanged.
- **Signed contract of sale**: one per subscription with versions, PDF only, up to 25 MB, checked by content. It belongs to the sale's company. Seeing it needs Compliance view (question 8). A wrong upload is hidden, never deleted.
- **Imports:** an "Allocated on" column on the sales register (question 7, PR 4). Allocation and a signed contract each block the import's Undo by name.

**Not in this slice:**
- Withdrawing an allocation (question 5). Slice 7's cancel or default ends it.
- Handover and the deed of assignment (R4). Generating or e-signing the contract (Documents brick, R3).
- WhatsApp templates (`platform.whatsapp`).
- An approval on allocation: the spec (owner question 13) says none.
- Per-project thresholds.
- Allocation in the buyer portal.

**Codebase facts that shaped this:**
- `sales_document_kind` already has `allocation_letter` (0056). `sales_documents` has versions, `issued → superseded | void` and one issued letter per kind (`sales_documents_one_issued`). So the allocation letter needs no new document table.
- `units_status_moves` (0075) already allows `subscribed → allocated` and `allocated → handed_over | available` **with no condition**. Slice 6 ties `allocated` to a record (§3).
- `letter-delivery.ts` (352 lines) and `letters.ts` only handle letters of offer: `letterRef`, `letterOfOfferSnapshot`, `letter_of_offer_pdf`, the `kind` filter. `letter-of-offer.tsx` holds its own `Band`, `Footer`, `Void`, `Line`, `Heading`, `Terms`, page and body styles. PR 1 moves these into shared parts with no change in behaviour.
- `theme.ts` `BODY_LINE` (13.3 pt) sits on the body `View`, never on the `Page` or any ancestor of the `render` footer. `page-numbers.test.ts` checks every document, and the allocation letter joins it.
- `subscriptionMoney` has `percentPaid` (rounded down, charges counted) and `held` (AML-held cash, which counts on the balance). `depositPaidSql` and `receivedOnSql` show how payments hands Sales SQL fragments.
- `activation.ts` `kycNeed` is the KYC rule (verified, ID not expired, source of funds when due). Allocation uses the same rule.
- Slice 5's `undo.ts` already refuses when a subscription has any `sales_documents` row ("has a letter") or its unit moved off `subscribed`. So an issued allocation already blocks Undo. Only the wording and the contract check change.
- Home's first load is 199.1 of 200 KB. `showsSalesQueue` (in `features/shell/home-kpis.ts`, on Home's first load) only lets the queue show with `sales.applications`. The queue itself (`features/sales/home/sales-queue.tsx`) is in the lazy Sales chunk, and its data comes from `salesHome`.
- `land/documents-write.ts` `addVersion` is the versions pattern (numbered under the parent's lock, `attachFile` in the transaction, removed versions kept).

## 2. Domain model

**Allocation** (`unit_allocations`, new). Confirms that a sold unit is this buyer's. It belongs to the subscription's company and project.

```
(none) ──Issue allocation letter──▶ current ──(slice 7: cancel / default)──▶ ended
(none) ──sales register import "Allocated on"──▶ current ──import Undo──▶ (deleted, 0048)
```
- **Source:** `letter` (issued in Vento; names its `AL` document; records the % paid and threshold at issue) or `import` (an allocation made before Vento; no letter; carries `import_job_id`).
- **Current** = `ended_at is null`. Slice 7 sets `ended_at`/`ended_reason` in its ending transaction and voids the letter. This slice adds the columns and the guard, so slice 7 needs no migration.

**Unit** status moves:
```
subscribed ──allocate (a current allocation exists)──▶ allocated
allocated ──slice 7 ending (no current allocation left)──▶ available
allocated ──import Undo of its own allocation──▶ available | not_released
allocated ──handover (R4)──▶ handed_over
```
The subscription's status doesn't change: `active` and `completed` sales can both be allocated. A completed (fully paid) sale that was never allocated is **ready**.

**Ready for allocation** (worked out on read, never stored, decision 0049). For a sale in the viewer's scope, every one of these must hold:
1. Status is `active` or `completed`.
2. No current allocation, and the unit is `subscribed`.
3. **Cleared % paid ≥ threshold.** Cleared % = (received − held) ÷ contract total including charges, rounded down (question 1). Openings (imported paid to date) count.
4. KYC is satisfied: `kycNeed(...) === null`.
5. Nothing is overdue (question 2).
6. The parcels aren't blocked (question 3). The check is `unitBlockedSql`, and the transaction asserts it again.
7. The project's letter terms aren't the placeholder (question 4).
8. The project and its company aren't archived.

Each failing condition has one reason, shown in this order. The spec's example: "38% paid · allocation from 50%".

**Allocation letter** (`sales_documents`, kind `allocation_letter`):
- Number `AL-0001` per organization (counter `allocation_letter`), the same across versions.
- Version 1 at issue; a reissue makes version n+1 and supersedes the last (question 6).
- Voided only by slice 7 (`void_reason = 'ended'`).
- The snapshot is everything the PDF prints (§5).

**Signed contract of sale** (`sales_contract_versions`, new). One logical contract per subscription. Each upload is the next version (`version_no` 1, 2, …). The newest version that isn't removed is the **current** one.
- **Remove** (question 8) hides a wrong upload (removed by, at, reason). The file stays under `kept/` (0025 bucket lock), and the version number isn't reused.
- Allowed while the sale is `offered`, `active` or `completed`. Refused once it is `lapsed`, `cancelled` or `defaulted` ("This sale has ended, so its contract can't change."). The versions already there stay readable.
- At most 20 versions per subscription (service).
- Owned by the subscription's company (`entity_id`, non-negotiable 10).

**Invariants** (database and service):
- **One current allocation per unit, and one per subscription**: partial unique indexes `where ended_at is null`.
- **The unit is `allocated` exactly when a current allocation exists for it.** The unit guard checks it when the status moves in and out (§3). The allocation insert must be followed by the unit update in the same transaction, and a deferred constraint trigger checks the pair at commit.
- An allocation's unit is its subscription's unit, and its company is the subscription's company. Composite FKs `(org, subscription_id, unit_id)` and `(org, subscription_id, entity_id)` enforce this.
- A `letter` allocation names exactly one `allocation_letter` document of the same subscription, which no other allocation names. An `import` allocation has an import stamp and no letter. A `letter` allocation stores `percent_paid ≥ threshold_percent`.
- An allocation is only created on an `active` or `completed` subscription (guard). Allocations are never deleted, except an import's own during its Undo (0048's exception). All columns are frozen except `ended_*`, which can be set once.
- Contract versions are append-only. Only the removed fields can be set, once. Each file is used once, with purpose `sales_contract` (guard).
- `allocation_threshold_percent` is a whole number from 1 to 100.

**Lock order** (decision 0042): project → parcels FOR SHARE (`assertParcelsNotBlocked`) → unit → subscription → money read → KYC read.
- This is safe against receipts: a receipt on an `active` or `completed` sale locks only the subscription, because activation, the one receipt path that writes the unit, is `offered`-only.
- Two allocations of one sale serialise on the unit and the partial unique index.
- A reversal waits on the subscription lock and lands after. Allocation never moves back (§6).

## 3. Database

### `0076_allocation_and_contracts.sql` (generated)
- **Enums:**
  - `allocation_source` (`letter`, `import`);
  - `allocation_end_reason` (`cancelled`, `defaulted`), used from slice 7;
  - `file_purpose` gains `allocation_letter_pdf` and `sales_contract` (appended from `FILE_PURPOSE_KEYS`; safe).
- **`sales_settings.allocation_threshold_percent smallint not null default 50`**, with check `sales_settings_allocation_threshold_range` (1 to 100). Adding a column with a constant default is metadata-only. There's one row per organization.
- **`subscriptions`:** add `unique subscriptions_org_id_unit_unique (organization_id, id, unit_id)` (the target of the allocation's FK). The table is small before release; build the index normally.
- **`unit_allocations`:**
  - Columns: `id` (uuidv7), `organization_id`, `entity_id`, `project_id`, `unit_id`, `subscription_id`, `source allocation_source`, `allocated_on date` (Lagos), `letter_document_id uuid null`, `import_job_id uuid null`, `percent_paid smallint null`, `threshold_percent smallint null`, `allocated_by_user_id` (the issuer, or the importer), `ended_at timestamptz null`, `ended_reason allocation_end_reason null`, and the timestamps.
  - Keys:
    - `unique (organization_id, id)`;
    - FK `(org, subscription_id, unit_id) → subscriptions (organization_id, id, unit_id)`;
    - FK `(org, subscription_id, entity_id) → subscriptions (organization_id, id, entity_id)` (exists);
    - FK `(org, project_id, unit_id) → units (organization_id, project_id, id)`;
    - FK `(org, letter_document_id) → sales_documents (organization_id, id)`;
    - FK `(org, project_id, import_job_id) → import_jobs (organization_id, project_id, id)` (as subscriptions);
    - FK `allocated_by_user_id → user`.
  - Indexes:
    - partial unique `unit_allocations_one_current_per_unit (unit_id) where ended_at is null`;
    - partial unique `unit_allocations_one_current_per_subscription (subscription_id) where ended_at is null`;
    - unique `(letter_document_id)`;
    - `(organization_id, subscription_id)`;
    - `(organization_id, project_id, allocated_on desc)` (reports later, the project page);
    - partial `(organization_id, import_job_id) where import_job_id is not null`;
    - `(allocated_by_user_id)`.
  - Checks:
    - `(source = 'letter') = (letter_document_id is not null)`;
    - `(source = 'import') = (import_job_id is not null)`;
    - `source <> 'letter' or (percent_paid is not null and threshold_percent is not null and percent_paid between 0 and 100 and threshold_percent between 1 and 100 and percent_paid >= threshold_percent)`;
    - `(ended_at is null) = (ended_reason is null)`.
- **`sales_contract_versions`:**
  - Columns: `id`, `organization_id`, `entity_id`, `subscription_id`, `version_no smallint`, `file_id`, `signed_on date null`, `note text null`, `uploaded_by_user_id`, `removed_at timestamptz null`, `removed_by_user_id null`, `removed_reason text null`, and the timestamps.
  - Keys:
    - `unique (organization_id, id)`;
    - FK `(org, subscription_id, entity_id) → subscriptions`;
    - FK `(org, file_id) → files`.
  - Indexes:
    - unique `(subscription_id, version_no)`;
    - unique `(file_id)`;
    - `(organization_id, subscription_id, version_no desc)`;
    - `(uploaded_by_user_id)`;
    - `(removed_by_user_id)`.
  - Checks:
    - `version_no between 1 and 20`;
    - `note is null or char_length(note) between 1 and 300`;
    - removed triple together, with `char_length(removed_reason) between 3 and 300`.
- **Safety:**
  - Every change is additive: new tables, appended enum values, a defaulted column on a one-row-per-organization table, and one unique index on a small table.
  - No backfill. Every flag is `internal`.
  - Read the generated SQL before committing (`db-migration` skill); a later `ALTER TYPE … ADD VALUE` mustn't be used in the same migration as a comparison (the 0061 precedent: compare `::text`).

### `0077_allocation_guards.sql` (custom; every function pins `search_path` and raises `check_violation` with its CONSTRAINT name)
- **`units_status_moves`** (replaces 0075's), keeping every existing move and its import exceptions, except:
  - `subscribed → allocated` only when a current `unit_allocations` row exists for `NEW.id`;
  - `allocated → available` only when no current allocation exists (slice 7 ends it first, in the same transaction);
  - `allocated → available | not_released` also when that unit's allocation has `source = 'import'` and `import_undoing(org, its job)` (PR 4's Undo).
- **`unit_allocations_flow`** (BEFORE INSERT OR UPDATE):
  - Insert: the subscription is `active` or `completed`, `allocated_on` isn't after the Lagos date of `now()`, and a `letter` row's document is `kind = 'allocation_letter'` of the same subscription.
  - Update: every column frozen except `ended_at`, `ended_reason` (null → value, once) and `updated_at`.
- **`unit_allocations_unit_matches`** (deferred constraint trigger, AFTER INSERT): at commit, the row's unit is `allocated` while the row is current. A service that inserts and forgets the unit fails.
- **`unit_allocations_kept`** (BEFORE DELETE): refuses, except `source = 'import' and import_undoing(organization_id, import_job_id)` (0048).
- **`sales_contract_versions_flow`:**
  - Insert: the file's purpose is `sales_contract` and it's attached; `version_no` = the current max + 1 for the subscription (checked under the subscription lock the service holds).
  - Update: only the removed triple, null → value, once.
  - Delete: refused.
- **`sales_documents` file purpose:** a guard that the stored `file_id`/`void_file_id` has the purpose matching the kind (`letter_of_offer_pdf` or `allocation_letter_pdf`). It doesn't exist today; add it for both kinds.
- **TRUNCATE** is refused on both new tables.
- **Tests** in `sales.migration.test.ts`:
  - every guard refuses with its name;
  - `subscribed → allocated` without a row fails;
  - an allocation on an `offered` sale fails;
  - two current allocations fail;
  - deleting outside Undo fails;
  - a contract version with a `kyc_document` file fails.

## 4. Contract

**Shared** (`packages/shared`):
- `sales/catalog.ts`:
  - `allocationRef(n)` → "AL-0031";
  - `ALLOCATION_SOURCES`;
  - `DEFAULT_ALLOCATION_THRESHOLD_PERCENT = 50`;
  - `ALLOCATION_NOT_READY_REASONS` (`not_sold`, `allocated`, `below_threshold`, `held_cash`, `kyc`, `overdue`, `blocked`, `terms_placeholder`, `closed`);
  - `SUBSCRIPTION_CHIPS` gains `ready_to_allocate`;
  - `SALES_CONTRACT_VERSIONS_MAX = 20`.
- `sales/allocation-words.ts` (pure): `allocationReason(reason, facts)`, which turns a reason into its copy (§6). The web and the server both use it, so the refusal and the disabled line read the same.
- `sales/letters-schema.ts`: `allocationLetterSnapshot`, with `version: 1`:
  - `number`, `letterVersion`, `subscriptionNumber`, `issuedOn`, `issuedByName`;
  - `brand` and `company` (as the offer);
  - `buyer {name, address}`;
  - `unit {number, typeName, sizeSqm, block}`;
  - `project {name, location}`, `titleStage`;
  - `money {currency, contractPrice, contractPriceNgn, fx|null, contractTotal, received, percentPaid, balance, nextDue {dueOn, amount}|null, asAt}`;
  - `terms {body, isPlaceholder}`.
  
  The shared letterhead fields are factored into `letterHead` so both snapshots extend it.
- `payments/money-schema.ts`: `subscriptionMoney` gains **`clearedPercentPaid`** (int, rounded down, held cash left out). It is additive.
- `sales/schema.ts`: `salesSettings` and `updateSalesSettingsInput` gain `allocationThresholdPercent` (int 1–100; message "Enter a whole number from 1 to 100").
- `sales/subscriptions-schema.ts` (all additive):
  - `subscriptionLetter` gains `kind`;
  - `letterLinkInput` and `emailLetterInput` gain `kind` (default `letter_of_offer`);
  - `subscriptionRow` gains `allocated: boolean`;
  - `subscriptionDetail` gains:
    - `allocation: { state: 'allocated' | 'ready' | 'not_ready' | 'not_applicable', reason: AllocationNotReadyReason | null, reasonText: string | null, percentPaid, clearedPercentPaid, thresholdPercent, allocatedOn, allocatedByName, source, letterId }`;
    - `contract: { current: { id, versionNo, signedOn, uploadedAt, uploadedByName, sizeBytes } | null, versions: number } | null` (null without Compliance view: the card reads "Signed contract on file · v2" with no link);
    - `can` gains `allocate`, `reissueAllocation`, `uploadContract`, `seeContract`, `removeContract`.
- `sales/allocation-schema.ts` (new):
  - `allocateInput {id, expectedVersion, emailLetter}`;
  - `reissueAllocationInput {id, expectedVersion, reason: salesReason, emailLetter}`;
  - `allocateOutput {subscription: subscriptionDetail, letter: {number, emailed: 'sent'|'failed'|'skipped'}}`;
  - `contractVersion`;
  - `addContractInput {subscriptionId, fileId, signedOn?: isoDate, note?}`;
  - `contractLinkInput {id, disposition}`;
  - `removeContractInput {id, reason}`.
- `sales/home` output: `queue.allocations[]` `{subscriptionId, number, unitNumber, projectName, buyerName, percentPaid}` and `queue.allocationsMore`.
- `files/purposes.ts`:
  - `allocation_letter_pdf`: generated, `sales.view`, 25 MB, PDF;
  - `sales_contract`: feature `sales`, module `sales`, action `edit`, doing "upload signed contracts", 25 MB, kinds `['pdf']`, kindMessage "Upload the signed contract as one PDF, up to 25 MB.".

**Procedures** (`sales.subscriptions.*` and `sales.contracts.*`, all on `forFeature('sales')`, all through `subscriptionScope` (entity + project limits): outside it is NOT_FOUND):

| Procedure | Input → output | Errors |
|---|---|---|
| `subscriptions.allocate` | `allocateInput` → `allocateOutput`; email after commit (`sendAll`-style, never undoes) | NOT_FOUND; CONFLICT `stale`, `not_sold`, `already_allocated`, `below_threshold`, `held_cash`, `kyc_not_satisfied`, `overdue`, `sales_blocked`, `terms_placeholder`, `project_archived` (each message from `allocationReason`) |
| `subscriptions.reissueAllocation` | `reissueAllocationInput` → `allocateOutput` (version n+1, same AL number) | NOT_FOUND; CONFLICT `stale`, `not_allocated`, `import_allocation` ("This allocation was recorded from your sales register, so there's no letter to reissue.") , `terms_placeholder`, `letter_void` |
| `subscriptions.letterLink` | gains `kind` | as today; NOT_FOUND for a kind it doesn't have |
| `subscriptions.emailLetter` | gains `kind` | as today (`no_email`, `letter_void`, `terms_placeholder`) |
| `subscriptions.list` | chip `ready_to_allocate` | as today |
| `contracts.list` | `{subscriptionId}` → versions newest first (removed ones shown only to `sales.delete`, marked) | NOT_FOUND (also without Compliance view) |
| `contracts.add` | `addContractInput` → `contractVersion` | NOT_FOUND; CONFLICT `sale_ended`, `too_many_versions`; BAD_REQUEST `file_unavailable`, `signed_on_future`, `signed_on_before_sale` |
| `contracts.link` | `contractLinkInput` → `{url, expiresAt, fileName}` (5 minutes; audited `sales.file.link_issued`) | NOT_FOUND (removed, or no Compliance view) |
| `contracts.remove` | `removeContractInput` → `contractVersion` | NOT_FOUND; CONFLICT `already_removed` |

**Seam additions:**
- Payments (`modules/payments/seam.ts`, built by **payments**):
  - `clearedPercentPaid` in `moneyOf`;
  - `clearedPaidAtLeastSql(s: SQL, percent: number): SQL<boolean>`: `(received − held) × 100 ≥ total × percent` over the newest live rows. This is exact, and equals "rounded down ≥ percent" for a whole percent and total > 0. A parity test runs it against `percentPaid`.
  - `overdueSql(s, today)` (boolean): whether any live row is overdue, the twin of `instalmentStatusSql`.
- Sales: `kycSatisfiedSql(today, sourceOfFundsThreshold | 'always')`, the SQL twin of `kycNeed`, with a parity test.

## 5. Services

`apps/api/src/modules/sales/allocation/`:
- **`ready.ts`:**
  - `allocationState(tx, ctx, sub, money, kyc, facts, rules)`: the reason in §2's order, with the facts for its copy.
  - `allocationReadySql(ctx, today, threshold, sofRule)`: the same rule for lists and Home, made from `clearedPaidAtLeastSql`, `overdueSql`, `kycSatisfiedSql`, `unitBlockedSql`, the letter-terms join and the archived flags.
  - A parity test runs both over a fixture grid.
- **`allocate.ts`**, `allocate(ctx, input, { mailer })`. In one transaction, in lock order:
  1. `loadProject(lock)`;
  2. `assertParcelsNotBlocked`;
  3. unit `FOR UPDATE`;
  4. `lockSubscription`;
  5. check `expectedVersion` (`stale`);
  6. `subscriptionMoney`, `kycFactOf`, `salesRules` (threshold);
  7. `allocationState` must be `ready`, else the reason's CONFLICT;
  8. `nextNumber('allocation_letter')`;
  9. `allocationSnapshot`;
  10. insert the `sales_documents` row (v1);
  11. insert `unit_allocations` (`letter`, Lagos today, % and threshold);
  12. unit → `allocated`;
  13. subscription `version + 1` (so open pages see it changed);
  14. audit `sales.allocation.issued` (subscription, unit, AL number, percent, threshold; no amounts of the buyer beyond the percent) and `sales.document.issued` (kind, number, version).
  
  After commit, `deliverLetter(kind 'allocation_letter')` renders and emails it. A failed render or email is reported, never thrown.
- **`reissue.ts`:** the same locks. The sale must have a current `letter` allocation whose letter is `issued`. A new snapshot (today's money, the current branding and terms) is stored as v n+1, and the last version becomes `superseded`. The allocation row is unchanged (it keeps its original date and %). Audit `sales.document.issued` with `metadata.reason`.
- **`allocation-snapshot.ts`:** `allocationSnapshot(tx, ctx, sub, letter, money)`. It reuses `letters.ts`'s facts query (moved to `letter-facts.ts` in PR 1: project, company, buyer name and address only, unit, title stage, terms, `brandFor`) and adds the money block from `subscriptionMoney` at issue. It's parsed with `allocationLetterSnapshot` before storing.

**PR 1 refactor (no behaviour change):**
- `documents/pdf/letter-parts.tsx`: `Band`, `Footer` (the `render` page text stays a direct child of the `fixed` footer, a sibling of the body view, so BODY_LINE never reaches it), `Void`, `Line`, `Heading`, `Terms`, `letterPage` and `letterBody` styles, all typed on `LetterHead`.
- `letter-of-offer.tsx` imports them.
- `modules/sales/letter-kinds.ts` maps each kind to:
  - its ref function;
  - its snapshot schema;
  - its file purpose;
  - its document component;
  - its email template;
  - its file-name prefix.
- `letter-delivery.ts` takes `kind` everywhere (`storedFile`, `sendLetter`, `deliverLetter`, `letterOf`, `letterLink`, `emailLetter`).

**`documents/pdf/allocation-letter.tsx`** (DocAllocation, with the departures in §6), drawn from the snapshot only. One A4 page:
- `Band` (logo or wordmark on the primary colour, company, RC, TIN, tagline).
- "Letter of allocation", the AL number (and version when > 1), the SUB number, the date.
- The buyer's name and address. "Dear {name},".
- "Following your payments under {SUB-0142}, we confirm that the unit below is allocated to you."
- **The unit:** unit · type · size · block, project and location, title stage when granted.
- **Payments so far:** contract price (currency, with the NGN line and rate · source · date when foreign), total payable, paid to date with %, balance, next instalment.
- Three fixed clauses (spec copy; wording for the lawyers to confirm, question 9):
  - "This letter confirms which unit is yours. It does not transfer title; title passes by deed of assignment after full payment."
  - "If the contract of sale ends, this allocation is withdrawn."
  - "Keep this letter with your contract of sale."
- `Terms` (the project's letter terms).
- "Yours faithfully", issued by name, "For {company}".
- `Footer` "{AL-0031} v1 · Page 1 of 1" with the brand's contact line.
- `Void` when void.

The PDF is rendered after commit and stored once per version as `allocation_letter_pdf` (0037). A void re-render is drawn on the first download after voiding (slice 7).

**Email** (`email/templates/allocation-letter.ts`):
- Subject: "Vento Homes: your allocation letter for Unit A-14, Victoria Gardens Phase 2".
- First line: "Unit A-14 is allocated to you. You've paid ₦46,450,000.00 of ₦89,250,000.00 (52%)."
- Then "Your next instalment of ₦2,479,200.00 is due on 14 Jan 2027." when there is one, and "Your allocation letter is attached."
- From the company's name, reply-to the brand's email (0045), no Vento mark, tag `sales_letter`, PDF attached, to the buyer only.

**Contracts** (`modules/sales/contracts/contracts.service.ts`, `contracts-read.ts`):
- `add`:
  - lock the subscription;
  - check the status, the version cap, and `signed_on` (≤ Lagos today and ≥ `subscribed_on`);
  - `attachFile(tx, ctx, fileId, 'sales_contract')` (the caller's finished, unused upload; content already sniffed as PDF at completion by `files.service`);
  - insert `version_no = max + 1`;
  - audit `sales.document.uploaded` with `{subscriptionId, entityId, versionNo}` (never the file name, which may hold a person's name).
- `remove`: lock, set the removed triple, audit `sales.contract.removed` with the reason.
- `link`: `signDownload(purpose 'sales_contract', disposition)`, audited `sales.file.link_issued`.
- `list`: versions, uploader names, sizes.

**Reads changed:**
- `subscriptions-read.ts`: the detail's `allocation`, `contract` and `can`; the list's `allocated` and the chip, via `allocationReadySql`.
- `sales-home.service.ts`: `allocationQueue`. It runs only with `sales.edit` and returns the top 5 in scope (`?entity=`, `?project=`), oldest activation first, with a window count for `allocationsMore`. `clearedPercentPaid` comes from `subscriptionMoney` for the 5 shown only. It's added to the existing `runQueries` round trip.
- `sales-settings.service.ts`: the threshold in `rowOf`, `rulesOf` and update, audited before → after in the existing `sales.settings.updated`.

**Import Undo** (`register-import/undo.ts`, PR 3 and PR 4):
- The "has a letter" refusal names the kind: "SUB-0214 has allocation letter AL-0031 since the import, so this import can no longer be undone."
- New refusal: "SUB-0214 has a signed contract since the import, …".
- PR 4: the import's own `import` allocations are deleted first, then their units go back to `available` / `not_released` (the guard allows it only while undoing). The `moved` check counts a unit as unchanged when it is `allocated` by this job's own current allocation.

**Router:** `sales.router.ts` mounts `subscriptions.allocate`, `.reissueAllocation` and `contracts.*`. The letter procedures keep `letterLimit` (30 a person); `allocate` and `reissueAllocation` use it too (they render and email).

## 6. Permissions, UI and copy

| Procedure | Needs | Default roles |
|---|---|---|
| `subscriptions.allocate`, `.reissueAllocation` | `sales.edit` with access to the sale's company and project | Owner, Admin, Sales |
| `letterLink`, `emailLetter` (kind `allocation_letter`) | as for letters of offer: `sales.view` / `sales.create` | as today |
| `contracts.add` (and `files.start` for `sales_contract`) | `sales.edit` with access | Owner, Admin, Sales |
| `contracts.list`, `.link` | `sales.view` **and** `compliance.view`, with access (question 8) | Owner, Admin, Sales, Land & legal, PM, Finance, Viewer (not Facility) |
| `contracts.remove` | `sales.delete` with access | Owner, Admin |
| Settings → Sales threshold | `settings.edit` with every company (existing) | Owner, Admin |
| Home allocation queue | `sales.edit`, in scope | Owner, Admin, Sales |

Server-side in middleware (`requirePermission`), with the second permission (`compliance.view`) checked in the contract services. There's no approval (spec question 13). Every write is audited in its own transaction.

**Screens** (SCREENS rows; design status in brackets):
- **Allocation letter PDF and email**: row 135 [DocAllocation, approved] and row 296 [`pattern`, EmailReceipt layout]. Departures for CHANGES:
  - `AL-0031`, not "PV/AL/0102";
  - issued by one named person, with no e-signature or company secretary;
  - no "Verify this document at" line;
  - no "hand back this letter when you collect your keys" (handover R4);
  - no expected handover date or estate plan (R2/R4);
  - the clauses as above.
- **Subscription detail** (row 129, changed):
  - **Header:** **Issue allocation letter** (primary when ready). Off, it shows its reason underneath ("38% paid · allocation from 50%"). Once allocated, a chip "Allocated 15 Dec 2026".
  - `?allocate=1` opens the confirm (Home's link).
  - **Confirm** (lazy dialog, full screen on phones):
    - Title "Allocate A-14 to Adaeze Okonkwo?".
    - Body "Adaeze has paid 52% (₦46,450,000.00 of ₦89,250,000.00). This issues allocation letter AL-0031 and marks A-14 allocated. Ending the sale later voids it."
    - Switch "Email the letter to adaeze@…" (on; off and disabled with "No email on file. Share it after." when the buyer has none).
    - Buttons **Not now** · **Allocate A-14**.
  - **Documents card** (replaces *Letters*; board SubscriptionDetailMobile's "Documents"):
    - Letter of offer versions (as today).
    - Allocation letter "AL-0031 v1 · Issued 15 Dec 2026 by Grace Umeh" with **Download PDF**, **Share** (phones), **Email again**, ⋯ **Reissue letter** (asks "Why?").
    - "Allocation letter · Ready to issue" or the reason when not ready.
    - "Contract of sale · Signed · v2 · uploaded 3 Jan 2027" with **Download**, **Versions** (a disclosure listing each version, removed ones struck for Owner/Admin), **Upload new version**, ⋯ **Remove this version** (Owner, Admin).
    - Empty: "No signed contract yet." → **Upload signed contract**.
    - A recorded-from-register allocation reads "Allocated on 12 Mar 2025 · recorded from your sales register · no letter".
  - **Warning** (existing `warnings`): "Allocated at 52% paid. A reversal since leaves 38% paid." (reversal after allocation, §2).
- **Upload signed contract sheet** (row 148, `pattern`):
  - Title "Upload signed contract" · "Contract of sale · A-14 · Adaeze Okonkwo".
  - `components/file-drop.tsx`: "PDF, up to 25 MB. Scan every signed page into one file."
  - "Signed on" (optional date) and "Note" (optional).
  - Progress from `lib/upload/multipart-upload.ts`, with **Upload contract**.
  - Toasts "Signed contract uploaded · v1" / "v2".
  - Wrong type: the purpose's message. Offline: disabled with the offline banner. Leaving mid-upload asks first (`use-sheet-guard`).
  - Patterned on `features/land/home/upload-document-sheet.tsx` and `use-upload-document.ts`.
- **Sales home queue** (row 46, changed): "A-14 ready for allocation · 52% paid", with "Adaeze Okonkwo · Victoria Gardens Phase 2" under it, → **Issue allocation letter**. Below five, **Show all** goes to Subscriptions with the `ready_to_allocate` chip. Items leave when allocated (no tick-off).
- **Subscriptions list** (row 145, changed):
  - chip "Ready to allocate";
  - the Status cell reads "Active · Allocated";
  - empty chip "No sales are ready for allocation. They appear here once a buyer has paid 50% and their KYC is verified."
- **Settings → Sales** (row 262, changed):
  - "Allocation threshold" with a "%" suffix: "Allocation letters can be issued once a buyer has paid this much of the total and their KYC is verified."
  - Error "Enter a whole number from 1 to 100".
  - Read-only for others. "New allocations use it. Letters already issued don't change."
- **Excel import, sales register** (row 150, changed in PR 4): an "Allocated on" field in the Sale group; preview note "Allocated before Vento Real Estate · no letter".

**Refusal and disabled-reason copy** (`allocationReason`):
- "38% paid · allocation from 50%"
- "₦6,000,000.00 is held for AML review. It counts once cleared."
- "Verify Adaeze Okonkwo's KYC first." / "Chidi's passport expired on 3 Mar 2026. Add the new one." / "Add Chidi's source of funds first."
- "₦12,600,000.00 overdue since 1 Oct 2026. Allocation waits until it's paid."
- "Caveat on Plot 22 blocks allocation on Abuja Heights. Ask Land & legal."
- "Set Victoria Gardens Phase 2's letter terms first. Allocation letters go to buyers." (→ **Set letter terms**, for those with Documents edit)
- "A-14 is already allocated." / "Only sold units can be allocated."

**Toasts:**
- "Allocation letter AL-0031 emailed to Adaeze Okonkwo"
- "A-14 allocated · AL-0031" (no email) with **Share**
- "A-14 allocated. The letter wasn't emailed. Share it or try again."
- "Allocation letter reissued · AL-0031 v2"

**Routes:** none new. `apps/web/src/routes/_app/_shell/sales/subscriptions.{-$subscriptionId}.tsx` (the existing list-and-detail route) gains `allocate` in its search schema (`subscriptions-search.ts`).

**⌘K:** none new. Home, the chip and the detail are the entry points.

**Reused:**
- `StatusBadge`, `CARD`/`CARD_TITLE`, `PlaceholderNote`, `use-letter-actions.ts` (gains `kind`), `canShareFiles` / `lib/pdf-share.ts`;
- `HomeQueue` and `HomeQueueSkeleton`;
- the settings fields pattern in `features/sales/settings/sales-settings-fields.tsx`;
- `file-drop.tsx`, `use-upload-announcement.ts`;
- the land upload sheet pattern.

**States:** loading (skeleton), error with **Try again**, offline (actions disabled, cached page), 375 px (full-screen sheets, sticky primary), dark mode, axe. Every button on each new card and sheet is clicked in e2e (owner's rule).

## 7. Files

**PR 1 · `refactor/sales-letter-kinds` (backend, no behaviour change)**
- `apps/api/src/documents/pdf/letter-parts.tsx` (new): Band, Footer, Void, Line, Heading, Terms, page/body styles, `LetterHead`.
- `apps/api/src/documents/pdf/letter-of-offer.tsx`: use the parts.
- `apps/api/src/modules/sales/letter-facts.ts` (new): the facts query and `titleStageOf` / `locationOf` from `letters.ts`.
- `apps/api/src/modules/sales/letters.ts`: use `letter-facts.ts`.
- `apps/api/src/modules/sales/letter-kinds.ts` (new): the per-kind table (offer only for now).
- `apps/api/src/modules/sales/letter-delivery.ts`: take `kind`; split if it passes ~300 lines (`letter-files.ts` for `storedFile`/`letterBytes`).
- `packages/shared/src/sales/letters-schema.ts`: extract `letterHead`.
- Existing letter tests and `page-numbers.test.ts` stay green; the e2e for J-SAL-03 is untouched.

**PR 2 · `feat/sales-allocation-api` (backend + payments): settings, DB, allocate, letter, reads**
- `packages/shared/src/sales/catalog.ts`, `allocation-words.ts` (+test), `allocation-schema.ts`, `letters-schema.ts` (`allocationLetterSnapshot`), `subscriptions-schema.ts`, `schema.ts` (settings), `contract.ts` (procedures), `index.ts`.
- `packages/shared/src/payments/money-schema.ts`: `clearedPercentPaid`.
- `packages/shared/src/files/purposes.ts`: both purposes.
- `packages/shared/src/audit/actions.ts`, `labels.ts`: `sales.allocation.issued`, `sales.contract.removed` (plus labels for `sales.document.uploaded`).
- `apps/api/src/db/schema/sales.ts` (threshold), `subscriptions.ts` (unique), `allocations.ts` (new: `unitAllocations`), `sales-contracts.ts` (new: `salesContractVersions`), `index.ts`.
- `apps/api/drizzle/0076_allocation_and_contracts.sql`, `0077_allocation_guards.sql`, meta.
- `apps/api/src/lib/counters.ts`: `allocation_letter`.
- `apps/api/src/modules/payments/money-read.ts` (`clearedPercentPaid`, `clearedPaidAtLeastSql`, `overdueSql`), `seam.ts` (exports), `money-read.test.ts` (parity).
- `apps/api/src/modules/sales/allocation/{ready,allocate,reissue,allocation-snapshot}.ts`, `kyc-sql.ts` (`kycSatisfiedSql`).
- `apps/api/src/modules/sales/letter-kinds.ts`: the allocation entry.
- `apps/api/src/documents/pdf/allocation-letter.tsx`; `page-numbers.test.ts` adds it.
- `apps/api/src/email/templates/allocation-letter.ts` (+test).
- `apps/api/src/modules/sales/subscriptions-read.ts`, `sales-home.service.ts`, `sales-settings.service.ts`, `sales.router.ts`.
- `apps/api/src/modules/sales/register-import/undo.ts`: the letter wording by kind.
- Tests (§8): `allocation.service.test.ts`, `.concurrency.test.ts`, `.ready.parity.test.ts`, `.guards` in `sales.migration.test.ts`, `sales-home.service.test.ts`, `sales-home.perf.test.ts`, `allocation-letter.pdf.test.ts`.
- `apps/api/src/test/isolation.test.ts`, `permissions-matrix.test.ts`.
- `apps/api/src/db/seed-allocations.ts`, `seed-allocations-data.ts`, `seed-allocations.test.ts`; `seed.ts` (after receipts).
- `docs/decisions/0049-…md`, `docs/DOMAIN.md`.

**PR 3 · `feat/sales-contracts-api` (backend)**
- `apps/api/src/modules/sales/contracts/{contracts.service,contracts-read}.ts` and tests; router entries.
- `apps/api/src/modules/sales/register-import/undo.ts`: the signed-contract refusal.
- `apps/api/src/db/seed-allocations.ts`: Chidi's contract v1 (a fictional PDF made in the seed, as `seed-land-files.ts` does).
- The isolation and permissions-matrix rows.

**PR 4 · `feat/sales-import-allocated-on` (backend, with the small web mapping change)**
- `packages/shared/src/sales/register-import.ts` (field `allocatedOn`, synonyms "Allocated on", "Allocation date", "Date allocated", "Date of allocation"; not "Allocated", often a yes/no column), `register-check.ts` (problems `allocated_before_sale`, `allocated_after_import_day`, `date_future`; notes `allocated_before_vento`, `paid_before_allocation`), tests.
  - `allocated_after_import_day` (built, review of PR 4): an allocation on or after the import day is refused, the sale's own cutoff, because an import records what happened before Vento Real Estate and a later allocation goes through Allocate with its letter; a date after paid-as-at is only a note, since payments since then are recorded as receipts.
- `apps/api/src/modules/sales/register-import/commit.ts` (insert `import` allocations after the subscriptions, then the unit), `undo.ts` (delete them first; the `moved` exception), `summary.ts` (count).
- `apps/web/src/features/sales/register-import/register-fields.ts`, `register-words.ts`; `apps/web/e2e/fixtures/sales-register-sample.csv` (one allocated row).
- Tests: commit makes `import` allocations with units `allocated`; Undo removes them and the units go back; an allocation without the job undoing can't be deleted.

**PR 5 · `feat/sales-allocation-web` (frontend)**
- `apps/web/src/features/subscriptions/detail/`:
  - `documents-card.tsx` (replaces `letters-card.tsx`; keeps its tests);
  - `allocation-row.tsx`;
  - `allocate-dialog.tsx` and `allocate-dialog-lazy.tsx`;
  - `reissue-dialog.tsx`;
  - `subscription-header.tsx` (button, reason, chip);
  - `subscription-page.tsx` (`?allocate=1`);
  - `use-letter-actions.ts` (`kind`);
  - `use-allocate.ts`.
- `apps/web/src/features/subscriptions/subscriptions-search.ts`, `subscription-words.ts`, `list/*` (chip, "Active · Allocated").
- `apps/web/src/features/sales/home/sales-queue.tsx`, `sales-home-words.ts` (+tests).
- `apps/web/src/features/shell/home-kpis.ts`: `showsSalesQueue` is also true with `sales` and `sales.edit` (the only first-load change), `home-kpis.test.ts`.
- `apps/web/src/features/sales/settings/sales-settings-{fields,values,words}.ts(x)`.
- Component tests beside each.

**PR 6 · `feat/sales-contracts-web` (frontend), e2e, docs**
- `apps/web/src/features/subscriptions/detail/contract-row.tsx`, `contract-versions.tsx`, `upload-contract-sheet.tsx` and `upload-contract-lazy.tsx`, `use-upload-contract.ts`, `remove-contract-dialog.tsx`.
- `apps/web/e2e/fixtures/signed-contract.pdf` (fictional, two pages), `apps/web/e2e/sales/allocation.spec.ts`.
- `apps/web/e2e/sales/sales-register-import.spec.ts`: the allocated row and its Undo.
- Docs (§10).

**Seed (golden thread; `seed-allocations.ts`, idempotent, after `seed-receipts.ts`):**
- **Adaeze Okonkwo, A-14:** one more NGN receipt of ₦16,700,000.00 (bank transfer, recorded by Aisha). Received is ₦29,750,000.00 + ₦16,700,000.00 = ₦46,450,000.00 of ₦89,250,000.00 (₦85,000,000 + 5% legal fee), which is **52%**. KYC is verified and nothing is overdue, so she's the Home item "A-14 ready for allocation · 52% paid". The e2e allocates her.
- **Chidi Eze, Parkview B-02 (GBP):**
  - GBP receipts bringing cleared % paid to 65% (the board's figure; the seed test asserts the % from `subscriptionMoney`, whatever Parkview's charges);
  - **AL-0001** issued by Grace Umeh on 25 Nov 2026, through the real `allocate` service with a fixed clock, so the snapshot and the `letter` allocation are genuine, with B-02 `allocated`;
  - **signed contract v1** (a fictional one-page PDF made by the seed), signed on the sale's date (the seed dates sales on the seed day, so a fixed date would fall before the sale and be refused).
- **Kelechi Nwosu, C-04:** unchanged. His ₦6,000,000 held cash leaves him below the threshold with the held-cash reason (question 1).
- **Tunde Bakare, C-09:** unchanged. At 59% paid and 61–90 days overdue, he shows the overdue reason (question 2).
- **Abuja Heights:** one `active` sale on a blocked plot, if the Sales seed has none: an imported sale at 55% with verified KYC, to show the caveat refusal (question 3).
- **Settings:** the threshold stays at the default 50 (no row change).
- **Imported (PR 4):** `sales-register-sample.csv` gains one row with "Allocated on".

## 8. Tests

**Shared (Vitest):**
- `allocationReason` covers every reason and its copy.
- The snapshot schema refuses a snapshot without `money`.
- Settings input: 0, 101 and 50.5 are refused; 1, 50 and 100 are accepted.
- Purposes: `sales_contract` accepts only PDF, up to 25 MB; `allocation_letter_pdf` isn't uploadable.

**API (Vitest, real Postgres, `withRollback`):**
- **Readiness parity:** `allocationState` and `allocationReadySql` agree on a grid covering:
  - 49% / 50% / 51% at a 50 threshold, with charges;
  - held cash taking 52% down to 45% cleared;
  - an opening position;
  - KYC pending, flagged, ID expired, and source of funds missing above the rule;
  - overdue by one day;
  - blocked land;
  - placeholder terms;
  - completed (100%);
  - already allocated;
  - an archived project.
  
  `clearedPaidAtLeastSql` matches `percentPaid` rounding for 10,000 random totals (property test).
- **Allocate:**
  - In one transaction it writes the AL-0001 document v1 with its snapshot, the `letter` allocation with % and threshold, the unit `allocated`, the subscription version + 1, and both audits. No name, address or amount is in the audit beyond the percent.
  - It works for a completed sale.
  - The email goes after commit (memory mailer) with the PDF attached. A failed send keeps the allocation and returns `emailed: 'failed'`.
  - Every refusal code, from its condition.
  - `stale` on an old version.
  - A second allocate gives `already_allocated`.
  - After allocation, a receipt reversal leaves the allocation and shows the warning.
- **Reissue:** v2 with the same AL number, v1 `superseded`, the allocation row unchanged; refused on an `import` allocation.
- **Guards:** the `0077` list (§3).
- **Concurrency:**
  - two allocates at once: one wins, the other gets `already_allocated`;
  - allocate against a receipt reversal on the same sale: serialised, no deadlock (both orders);
  - allocate against a KYC flag: exactly one outcome is consistent (allocated before the flag, or refused after it);
  - allocate against an encumbrance being recorded on its parcel: serialised by the parcel lock.
- **Letter PDF:**
  - The text contains the unit, "does not transfer title", "52%" and the AL number.
  - Page numbers appear (`page-numbers.test.ts`: no `lineHeight` on a `render` text or its ancestors).
  - A GBP sale prints £ amounts with the NGN line.
  - It uses a company's own branding.
  - The snapshot is unchanged after a branding change.
- **Home:**
  - The queue shows only for `sales.edit`.
  - It follows `?entity=` and `?project=` and the member's company and project limits.
  - The top 5 come oldest activation first, with `allocationsMore`.
  - With `sales` unavailable it's empty.
- **Contracts:**
  - Versions 1 then 2.
  - A non-PDF, a 26 MB file, another person's upload or a used file is refused (`file_unavailable` / `file_type`).
  - Refused on a lapsed sale.
  - 21st version refused.
  - Remove hides the version from `list` for Sales and shows it marked to Owner/Admin; the link to it is NOT_FOUND.
  - Facility (no Compliance view) gets NOT_FOUND on `list` and `link`, and the detail's `contract` is null.
  - A member limited to another company gets NOT_FOUND everywhere.
  - The audit carries no file name.
- **Import Undo:** refused after an allocation letter ("has allocation letter AL-…") and after a contract upload ("has a signed contract"). PR 4 adds: Undo removes import allocations exactly (counts before and after equal).
- **Isolation:** another organization's subscription, letter or contract-version id gives NOT_FOUND on `allocate`, `reissueAllocation`, `letterLink` (kind), `emailLetter` (kind), `contracts.list/add/link/remove`. A file id from another organization in `contracts.add` is `file_unavailable`.
- **Permissions matrix:** the §6 rows for every built-in role.
- **Perf:** `salesHome` with 2,000 active sales (the import perf world) and 300 ready: p95 ≤ 200 ms locally. `EXPLAIN ANALYZE` of the queue and the chip query is pasted in the PR. Report the numbers.

**Web:**
- Component tests:
  - the confirm's copy and email switch (no email → off and disabled);
  - the header's disabled reason;
  - the Documents card per state (ready, allocated, import-allocated, void);
  - the upload sheet's type and size refusal before upload;
  - the queue row and **Show all**;
  - the settings field validation.

**E2E (`allocation.spec.ts`; desktop and 375 px; axe in light and dark):**
- Grace: Home shows "A-14 ready for allocation · 52% paid" → **Issue allocation letter** → confirm → **Allocate A-14** → toast "…emailed to Adaeze Okonkwo". The chip reads Allocated, the Documents card has AL v1, **Download PDF** works, and the unit grid tile for A-14 reads Allocated.
- Kelechi's sale: the button is off with "₦6,000,000.00 is held for AML review…".
- Tunde's sale: "…overdue… Allocation waits until it's paid." (question 2).
- An Abuja Heights sale on blocked land is refused with the caveat copy (seeded, question 3).
- Upload signed contract: pick a PDF → v1 → **Upload new version** → v2 → Versions shows both → Owner removes v1 with a reason.
- A Facility member sees "Signed contract on file" with no download. A Viewer has no buttons.
- Settings: Owner changes the threshold to 60 and Adaeze's item leaves Home, then back to 50.
- **Reissue letter** → v2.
- Phone: **Share** is offered.
- Click every button on every new card, sheet and dialog (owner's rule).

## 9. Build order

| # | PR (branch) | Built by | Depends on | Size | Reviews |
|---|---|---|---|---|---|
| 1 | Letter kinds refactor (`refactor/sales-letter-kinds`) | backend | main | ~1 day | reviewer; open a 2-page letter of offer |
| 2 | Allocation API, 0076–0077, decision 0049 (`feat/sales-allocation-api`) | backend + **payments** (seam field and SQL) | PR 1 | ~4 days | reviewer, **security** (guards, Home query scope) |
| 3 | Contracts API (`feat/sales-contracts-api`) | backend | PR 2 | ~1½ days | reviewer, **security** (file purpose, who sees contracts) |
| 4 | Register "Allocated on" (`feat/sales-import-allocated-on`) | backend | PR 3 | ~1½ days | reviewer, **security** (Undo exception) |
| 5 | Allocation web (`feat/sales-allocation-web`) | frontend | PR 2 | ~3 days | reviewer, **ui-designer**, tester click-through |
| 6 | Contracts web, e2e, docs (`feat/sales-contracts-web`) | frontend | PR 3, PR 5 | ~2½ days | reviewer, **ui-designer**, tester click-through |

- **Order:** one session at a time, so the PRs go 1 → 2 → 3 → 4 → 5 → 6, each stacked on the last still open. With two people, PR 5 can start once PR 2's contract is merged (the web codes against the shared schema), in parallel with PRs 3–4.
- If the owner declines question 7, PR 4 is dropped and `0076` keeps the `import` source unused (harmless); or remove it before PR 2 merges.
- **Release:** `sales` stays `internal`. Nothing in payments has to release with this slice beyond what's merged.

## 10. Docs (implementer commits)

- **J-SAL-07** (`04-sales.md`):
  - *Starts from*: Home "A-14 ready for allocation · 52% paid", the Subscriptions chip "Ready to allocate", or the subscription.
  - Step 1 as built: 2 taps, email and Share, and the reasons the button is off.
  - New step 1b: "Upload signed contract" (versions; Owner or Admin removes a wrong one).
  - *Watch for*: held cash, overdue, a blocked parcel, placeholder terms, a reversal after allocation (the warning), Undo of an import refused once allocated.
  - Test `e2e/sales/allocation.spec.ts`; **Status: built (slice 6), steps 2–3 draft (R4)**.
- **J-ONB-03:** "Allocated on" column; Undo refusals by name (PR 4).
- **Golden thread:**
  - Step 11: "Grace uploads Adaeze's signed contract of sale (R1); generating and e-signing it is R3 (J-DOC-01)."
  - Step 21: the allocation letter is issued once 50% is paid and KYC is verified (earlier, at step ~16), not at full payment; handover stays at full payment.
- **Help:** `docs/help/sales/issue-an-allocation-letter.md` (threshold, the reasons, email and Share, reissue, what ending a sale does) and `docs/help/sales/upload-a-signed-contract.md` (PDF, versions, who sees it, removing a wrong upload). Link both from `docs/help/README.md`.
- **SCREENS:**
  - row 135 → built, with the departures;
  - row 148 → built (`pattern`);
  - row 296 → allocation email built;
  - row 288 → allocation letter built, contract "uploaded, not generated (R3)";
  - row 129 (Documents card) changed;
  - row 145, the Subscriptions list chip;
  - row 262 → "allocation threshold with slice 6";
  - row 46 → the Sales queue item;
  - row 150 → "Allocated on".
- **CHANGES:** the DocAllocation departures (§6); SubscriptionDetail "Allocate B-02 & send for signature" becomes **Allocate A-14** with email and Share, and its 40% becomes 50%; SubscriptionDetailMobile "E-signed" becomes "Signed · v2 · uploaded"; *Letters* becomes *Documents*.
- **CHANGELOG:** "Issue allocation letters once a buyer has paid enough (50% by default): branded PDF by email or Share, unit marked allocated. Keep signed contracts of sale with every version."
- **DOMAIN.md:**
  - **Allocation (unit)**, new: "a record that a sold unit is this buyer's; issued by letter (`AL-0001`) or recorded from the sales register; one current per unit; ended only by ending the sale (slice 7)". Distinguish it from a receipt's *allocation* to instalments.
  - **Ready for allocation**, new: the eight conditions in §2.
  - **Allocation threshold**: "whole %, 1–100; compared with cleared % paid (held cash left out)".
  - **Signed contract of sale**, new: "uploaded PDF with versions, owned by the sale's company; seen with Compliance view".
  - **Unit**: `allocated` only with a current allocation.
- **Decision 0049 (full text):**

> # 0049 · An allocation is a record, and the unit's `allocated` follows it
>
> - **Date:** 2026-12-15
> - **Status:** accepted 15 Dec 2026 (Sales slice 6 plan, question 10)
>
> ## Context
> The unit status `allocated` has existed since 0046, and the guard lets any write move a sold unit there. Slice 6 issues allocation letters, slice 7 must undo allocations when a sale ends, and the sales register import must record allocations made before Vento Real Estate, which have no letter. We need to know who allocated, when, at what % paid and under which threshold. Whether a sale is *ready* depends on receipts, reversals, held cash, KYC, overdue rows, land blocks and a setting, all owned by different modules.
>
> ## Decision
> - An allocation is a row in `unit_allocations`: subscription, unit, company, date, source (`letter` with its `AL` document, or `import` with its import job), the % paid and threshold at issue, and who did it. One current row per unit and per subscription. Slice 7 ends it (`ended_at`, reason); it is never deleted, except an import's own during that import's Undo (0048).
> - The database ties the unit to it: `subscribed → allocated` only with a current allocation, and `allocated → available` only once it has ended.
> - Readiness is worked out on read, never stored. Payments gives a SQL fragment for "cleared % paid at least n" (held cash left out) beside `subscriptionMoney`, and Sales combines it with KYC, overdue, land and terms in one shared rule with a SQL twin. Both are tested for parity.
> - An allocation never moves back on its own. A receipt reversed afterwards shows a warning; only ending the sale withdraws it.
>
> ## Consequences
> - Slice 7 ends allocations and voids their letters in its ending transaction, with no migration.
> - Every reader that needs "ready" uses the shared rule (Home, the list chip, the detail). A new condition is added in one place, with its SQL twin.
> - Imports can record historical allocations without inventing letters.
>
> ## Alternatives considered
> - Allocation columns on `subscriptions`: no history if a unit is reallocated after an ending, and it widens the frozen-columns guard.
> - Derive "allocated" from an issued allocation letter: imports have no letter, and voiding a letter would silently free a unit.
> - A stored "ready" flag kept by `onMoneyChanged`, KYC and settings: three writers in two modules drift; the spec says readiness is worked out on read.

## 11. Risks

- **Home's first load (199.1 of 200 KB).** The only first-load change is one more condition in `showsSalesQueue`, a few bytes. Items, copy and actions are in the lazy Sales chunk, and the confirm lives in the subscription chunk (`?allocate=1`). PR 5 reports `pnpm --filter @vento/web bundle:check` before and after. The budget isn't raised; if the check fails, move `showsSalesQueue` into the lazy chunk behind `needsSalesHome`.
- **Home query cost.** Readiness joins money, KYC, land and terms for every candidate. Candidates are cut first by status, the unit being `subscribed` and KYC verified (cheap columns), then the money fragments run. They use 0073's `(organization_id, subscription_id, version)` index and the receipts' subscription index (check it exists; add `(organization_id, subscription_id)` on receipts only if `EXPLAIN` shows a scan). The perf test gates PR 2.
- **Signed contracts are files from outside the organization** (the buyer signed them), uploaded by staff. Ruled in the PR 3 review: they count, as staff-uploaded KYC documents do, so the malware scan (on `incoming/`, before `keepUpload`) is a release condition before `sales` leaves `internal` (RUNBOOK §14, 0025 amendment). Mitigations now: PDF only, content-sniffed, served from the bucket's domain as attachments only (KYC documents too), named by version and reference rather than the buyer, Compliance view to open.
- **Personal data:** the contract and the letter hold names and addresses. Neither goes into the audit trail or logs (redaction tests), and contract file names aren't audited.
- **Readiness parity.** The service rule and its SQL twin can drift. A parity test covers every condition; any new condition must add a fixture row.
- **Placeholder terms refuse allocation** (question 4). Projects without terms can't allocate until Documents edit sets them, which may surprise sales. The refusal links to **Set letter terms**.
- **The overdue rule (question 2)** keeps Tunde Bakare (59% paid, 61–90 days behind) out of the queue. If the owner prefers the spec's plain rule, it's one condition removed from the shared rule and its SQL twin.

## Questions for the owner

Answered 15 Dec 2026: all as recommended.

1. **Held AML cash and the threshold.** *Recommended:* cash held for AML review doesn't count towards the threshold until someone clears it ("₦6,000,000.00 is held for AML review. It counts once cleared."). *Why:* an allocation letter is a firm promise to the buyer, and the held cash may never be cleared. Payments counts held cash on the balance so the sale isn't punished, but allocating on it is a different decision.
2. **Buyers who are overdue.** *Recommended:* allocation is not offered while any instalment is overdue ("₦12,600,000.00 overdue since 1 Oct 2026. Allocation waits until it's paid."). *Why:* developers don't allocate to buyers in arrears, and slice 7 would soon have to void the letter on a default. This adds a condition the spec doesn't state.
3. **Land under a caveat or court order.** *Recommended:* refuse allocation while the unit's parcel is blocked ("Caveat on Plot 22 blocks allocation on Abuja Heights. Ask Land & legal."). The sale keeps collecting (0027). *Why:* the letter confirms a specific unit to a buyer; issuing it on disputed land increases the developer's exposure. Imported allocations on blocked land are recorded, as imported sales are.
4. **Placeholder letter terms.** *Recommended:* refuse allocation until the project's letter terms are set, rather than allocating and holding the email as letters of offer do. *Why:* otherwise a unit would be allocated with a letter that can't go to the buyer.
5. **Undoing an allocation.** *Recommended:* no undo or withdraw in slice 6. The confirm says so; a receipt reversed afterwards shows a warning on the sale; slice 7's **Cancel subscription** / **Mark as defaulted** (with its approvals) ends the allocation and voids the letter. *Why:* the letter has usually been emailed, so an undo would contradict what the buyer holds. The only realistic mistake (allocating just before a reversal) is rare and is caught by the warning.
6. **Reissue the allocation letter.** *Recommended:* yes. **Reissue letter** (Sales edit, with a reason) makes version 2 with the same AL number, today's figures and the current terms, supersedes version 1 and leaves the allocation unchanged. *Why:* buyers' names and addresses get corrected, and lawyers update terms. It reuses the letter-of-offer versioning.
7. **"Allocated on" in the sales register import.** *Recommended:* add it (PR 4). It records an allocation made before Vento Real Estate, with no letter, and sets the unit to allocated; the import's Undo removes it. *Why:* without it, every imported sale above 50% fills Home with "ready for allocation" for units allocated on paper years ago. Slice 5's question 4 deferred it to this slice.
8. **Who sees and manages signed contracts.** *Recommended:*
   - uploading needs Sales edit (spec);
   - opening needs Sales view **and** Compliance view, which leaves out Facility;
   - only Owner and Admin can remove a wrong upload, with a reason (hidden, never deleted);
   - company and project limits apply.

   *Why:* a signed contract carries the buyer's identity and address like KYC (NDPA: only those who need it), and removal must exist for an upload attached to the wrong buyer.
9. **What the allocation letter says.** *Recommended:*
   - follow DocAllocation without the e-signatures, company secretary, "verify" link, expected handover date and estate plan;
   - issued by name;
   - three fixed clauses ("does not transfer title…", "withdrawn if the contract ends", "keep with your contract") followed by the project's letter terms.

   Your lawyers should confirm the clause wording before `sales` leaves `internal`. *Why:* e-signature is R3 and handover is R4; the spec asks for "does not transfer title" and terms.
10. **Decision 0049.** *Recommended:* accept it. Allocations become a record that the unit's `allocated` status follows, and readiness is worked out on read from a payments SQL fragment. *Why:* slice 7 and the import both need to end or remove allocations safely, and the database can then prove a unit is never `allocated` without one.
