# Plan: Sales & CRM, slice 2 (buyers and KYC)

- **Status:** approved (owner, 7 Dec 2026: all 14 questions in *Questions needing the owner's decision* answered as recommended; decision 0041 accepted)
- **Spec:** [docs/specs/sales-and-crm.md](../specs/sales-and-crm.md) (approved 7 Dec 2026). This plan uses the slice 2 row; *How it works* for buyers, contacts, duplicates and KYC; the slice 2 acceptance criteria; *Permissions* (KYC uses the Compliance module); *UI copy*; *Seed data*; *Departures*; *Domain changes*; and owner answers 10, 11 and 12.
- **Journeys:** J-SAL-09 *Add a buyer* (new, built by this slice), J-CMP-01 *Verify a buyer's KYC* (rewritten to the manual path, built by this slice), J-SAL-03 step 2 (buyer step; text only), golden thread step 10.
- **Branches:** `feat/sales-buyers-api` (PR 1) and `feat/sales-buyers-web` (PR 2), both from `main` once #46 (web plus `0048`) has merged.
- **Migrations:** `0049_buyers.sql` (generated) and `0050_buyers_guards.sql` (custom), both in PR 1. `0048_parcel_status_retire` is the latest. If another branch lands a migration first, renumber by journal position before merging.
- **Decision records:** **0041** *Encrypted personal IDs* (§2), accepted and written with this plan; PR 1 marks it built. *The Sales–payments seam* stays with slice 3.
- **Written:** 7 Dec 2026 by the architect.

## 1. Summary

**The jobs:**
- **Grace (sales manager) adds a buyer on her phone in under 30 seconds.** Sales → **Buyers** → **Add buyer** (1) → person or company, full name, phone (WhatsApp) with the country code, email, country of residence. Picking "United Kingdom" shows "Diaspora · UK". Once the phone number is complete, the sheet checks it: "This phone number belongs to Chidi Eze (buyer since 12 Oct)." → **Use Chidi Eze** or **Create anyway** (which asks why). **Save buyer** (2). Toast "Ifeoma Nnaji added as a buyer".
- **She captures KYC at the site office.** Buyer's page → **Add KYC** (1) → ID type (NIN, passport, driver's licence), ID number, expiry (passport and licence), a photo of the ID taken with the phone and re-encoded without location data, residential address, occupation, source of funds, PEP. **Save KYC** (2). The status is "Pending verification".
- **Ngozi (land & legal) verifies once a week.** Buyers → **KYC: Pending** chip → buyer → she opens the scan (a 5-minute link, audited) → **Verify KYC** (1) → confirm (2). The card then reads "Verified by Ngozi Adeyemi, 12 Nov 2026". Or **Flag** with a note.
- **Anyone with Sales view** opens **Contacts** (a new sidebar item) and sees one list of every person and company whose roles they're allowed to see. A contractor's director who also bought a unit is one contact with two roles.

**What slice 2 ships (behind `sales`, still `internal`):**
- **Contacts:**
  - The `contact_role` enum gains `buyer`.
  - Contacts gain country of residence, an optional city, a time zone and a worked-out segment.
  - A normalised phone key and an email index support the duplicate check across all contacts.
- **New tables:**
  - `buyer_profiles` (the role);
  - `buyer_kyc` (one KYC record per buyer, with the ID number encrypted);
  - `buyer_kyc_documents` (the ID scan and CAC certificate, with history);
  - `buyer_kyc_reviews` (an append-only record of each verify and flag);
  - `organization_data_keys` (one wrapped data key per organization, decision 0041).
- **One new file purpose,** `kyc_document`.
- **One statutory rule,** `aml.source_of_funds_threshold`. Because a naira value can't fit in `statutory_rules.value`, that column is widened (§3).
- **About 15 procedures** on `forFeature('sales')`, an `apps/api/src/pii/` module (encryption, keyed hash, masking) and the `pnpm pii` CLI commands to rewrap and rotate keys.
- **Web:** the Contacts directory and contact profile (one profile for every contact; a buyer's profile carries the KYC card), the Buyers tab, the Add or edit buyer sheet with the duplicate check, the KYC sheet, the Verify and Flag dialogs, and ⌘K entries. **Home doesn't change.**

**Not in this slice:**
- KYC created by imports (`not_collected` from the sales register) is slice 4.
- The "KYC to verify" Home queue item, the verify-by-agent refusal with real data, and the source-of-funds check against a contract price all need subscriptions (slice 3).
- e-KYC, NIMC checks and date of birth (R2).
- A contact archive or merge tool, NDPA export and erasure screens (Data protection), WhatsApp conversations, leads (R2), and AI risk.

**Codebase facts that shaped the design:**
- **`statutory_rules.value` is `numeric(9,4)`**, so the largest value it holds is 99,999.9999. A naira threshold such as ₦5,000,000 doesn't fit, even though the `naira` unit already exists. **The spec can't be built as written without widening it** (§3, risk 1).
- **`updateVendor` overwrites `contacts.roles`** with the vendor sheet's value, and `createVendorInput.roles` is `z.array(contactRole)`. Once `buyer` joins `CONTACT_ROLES`:
  - a vendor edit would drop `buyer` from a contact (the new guard would turn that into a 500);
  - the vendor form would accept `buyer` as a role.

  PR 1 must restrict vendor roles to `VENDOR_ROLES` and merge the edited roles with the contact's other roles (risk 2).
- **Vendors' edit version is `vendor_profiles.version`**, and `vendorChangedBy` reads only vendor events. Decision 0036's review notes require any module that edits shared contact fields to bump the vendor profile's version too, and to take `lockVendorNames` when the name changes (§2 *Shared fields*).
- **Vendor phones are stored as typed** ("0803 000 4101"). An exact duplicate check needs a normalised key that the database computes for every row, old and new (§2 *Duplicates*).
- **The audit `redact()` only drops secret-like keys.** The convention that personal details never become audit values (`changedFields`, `PERSONAL_KEYS` in `vendors-access.ts`) is followed per module, not enforced. KYC adds a second, key-based guard (§2, decision 0041).
- **What already protects personal data:**
  - request logs carry the path only (`app.ts`);
  - database errors are logged by code and constraint (`lib/error-summary.ts`);
  - oRPC's `RPCLink` uses POST, so inputs never appear in URLs;
  - there is no analytics, Sentry or persisted query cache in the web.

  These are the properties decision 0041 relies on, and tests pin them.
- **The site-photo re-encoder** (`apps/web/src/features/site-diary/photos/resize.ts`) and `rejectMetadata` (`files.service.ts`) already strip and refuse camera metadata on JPEGs. KYC photos reuse both, so a buyer's home location never reaches storage.
- **`coversEntitySql` and `isOrganizationWideSql`** (`approvals/eligibility.ts`) already answer "who else could do this in that company". The verify fallback uses them.
- **Home's first load is 196.8 of 199.8 KB.** Each route adds its preload list and parser to the entry, so slice 2 adds two routes (§8), and Home itself is unchanged.
- **Ownership:** contacts, buyers and KYC are organization-wide, not owned by a company (decision 0036). Company limits reach buyers through their reservations and subscriptions in slice 3 (§5 *Scope*).

---

## 2. Data model

### Contact (`contacts`, changed)
- **New columns:**
  - `country char(2)`: country of residence, ISO 3166-1 alpha-2. It is null for vendors that never gave one, and required while the contact has a buyer profile (guard).
  - `city text` (optional, up to 60 characters).
  - `time_zone text`: an IANA zone, set from the country and asked for only where the country has several zones (question 7).
- **Generated columns (stored, so no write path can forget them):**
  - `segment text`: `contact_segment(country)` gives `local` (NG), `diaspora_uk` (GB), `diaspora_us` (US), `diaspora_ca` (CA), `diaspora_uae` (AE), `other` (anywhere else), or null when there is no country.
  - `phone_key text`: `contact_phone_key(phone)` gives the digits of the E.164 number (rules below).
- **Phone for buyers:** E.164, entered as a country code plus the national number, stored "+447911123456" and shown grouped. Vendors keep their loose format. `phone_key` makes both comparable.
- **Who may edit shared fields** (name, phone, email, address, country, city, time zone, RC number): see *Shared fields* below.

### Duplicate check (owner answer 11)
- **Match keys:**
  - **Phone:** `phone_key`. In order:
    1. keep only digits;
    2. a leading `+` means the digits are the number;
    3. a leading `00` is dropped;
    4. `0[789][01]` followed by 8 digits becomes `234` plus the number without its first 0;
    5. `[789][01]` followed by 8 digits becomes `234` plus the number;
    6. any other number with fewer than 7 digits gives null.

    It is an SQL `IMMUTABLE` function with a TS twin `phoneKey()` in shared, kept equal by a parity test (the `price-sql` precedent).
  - **Email:** `lower(email)` (already lowercased on write by `contactEmail`).
  - **RC number** (company buyers): the existing `contacts_org_rc_unique` index. A match can't be created anyway, so it offers only **Use existing**.
- **Scope of the check:** every contact in the organization (vendors, contractors, buyers, archived roles included), up to 5 matches.
- **What a match shows:** the name, which key matched, the roles the viewer may see, "buyer since …", whether the buyer role is archived, and whether the viewer can open it.
- **What a match offers:**
  - **Use {name}**: adds the buyer role to that contact, or opens it when it's already a buyer.
  - **Create anyway**: asks "Why?" (3–300 characters) and is audited `sales.buyer.duplicate_overridden` with the matched contact ids and the reason, never the phone or email.
- **The server re-checks on every create and every phone or email change**, under a per-organization advisory lock (`contact-keys:<org>`). Matches without an override return CONFLICT `possible_duplicate` with the matches, so a race or a skipped UI is still caught.
- **Use existing never overwrites the existing contact's details.** It only fills blanks (country, city, time zone, email) and says which values it kept (question 13).
- **No merge** (spec).

### Buyer (`buyer_profiles`)
- One per contact that holds the `buyer` role (`unique (organization_id, contact_id)`, the vendor-profile pattern). Slices 3–4 point subscriptions and reservations at it.
- **Fields:** `version`, `created_by_user_id`, and the archive pair (`archived_at`, `archived_by_user_id`). "Buyer since" is `created_at`.
- **Required on the contact for a buyer:** name, phone and country (service and guard). Email is optional now; slice 3 needs it to email the letter.
- **Archive the buyer role** (`sales.delete`) only with no open reservation or subscription: always allowed in slice 2, because those tables don't exist yet, and slice 3 adds the check. KYC records stay. **Restore** has Undo.
- **Kind:** `individual` or `company`. A company buyer gives its RC number on the contact.
- **Worked out, never stored:**
  - **segment label:** "Local", "Diaspora · UK", …, "Diaspora · other";
  - **default currency:** NGN for NG, GBP for GB, EUR for the eurozone, USD otherwise (shared `defaultCurrency(country)`, used by slice 3 and shown as a hint);
  - **local time:** shown only when the buyer is abroad, as "13:04 in Manchester", or "13:04 in the United Kingdom" without a city.

### Shared fields across roles (question 8)
- **The buyer sheet may change shared fields only when the editor could edit every other role the contact holds.** For `vendor` and `contractor`, that means `projects.edit`, every company and project (vendors' decision B) and `projects.procurement` available.
- **Otherwise those fields are read-only in the buyer sheet,** with "Lawal Electricals Ltd is also a vendor. Change its name and phone from Vendors." The service refuses with CONFLICT `shared_fields_locked`.
- **Versions:** the buyer sheet's version is `contacts.version`. Every write to shared fields (buyer or vendor) bumps `contacts.version` and, when they exist, `vendor_profiles.version`, so either open sheet goes stale.
- **"Who changed it":** a new `contactChangedBy` reads both `projects.vendor.*` and `sales.buyer.*` events for the contact id, and replaces `vendorChangedBy` in both modules.
- **A name change on a contact that is also a vendor** takes `lockVendorNames` and `assertVendorNameFree` (0036 notes).

### KYC (`buyer_kyc`, owner answer 12)
- **One row per buyer,** created with the buyer profile as `not_collected`. It is reused across all of that buyer's subscriptions.
- **Subject:**
  - For an individual, the buyer.
  - For a company, one director: `director_name` plus the director's ID. The company's RC number is on the contact, and the CAC certificate is a document.
- **Fields:**
  - `id_type` (`nin`, `passport`, `drivers_licence`);
  - `id_issuing_country` char(2), for passports only (question 14);
  - the ID number, encrypted (`id_number_ciphertext bytea`, `id_number_key_id` → `organization_data_keys`);
  - `id_number_hash bytea` (32 bytes, keyed);
  - `id_number_last4` (4 characters, for the mask);
  - `id_expires_on date`, for passport and licence;
  - `occupation` (individual, up to 80 characters);
  - `source_of_funds` (`employment`, `business`, `savings_investments`, `gift_inheritance`, `sale_of_property`, `other`) and `source_of_funds_note`, required for `other`;
  - `pep boolean` and `pep_note`, required when yes (question 11);
  - `saved_at`, `saved_by_user_id`;
  - the latest review: `decided_at`, `decided_by_user_id`, `decision_note`;
  - `version`.
- **Residential address:** the contact's `address` (one address per contact; for a company, its registered address). The KYC sheet edits it in place, under the shared-field rule.
- **ID number rules** (shared `validateIdNumber`; spaces and dashes removed, then uppercased):
  - NIN: 11 digits. "NIN has 11 digits. This one has 9."
  - Passport: 6–12 letters or digits. "Enter the passport number as printed, 6 to 12 letters and digits."
  - Driver's licence: 5–20 letters or digits.
  - Expiry: required for passport and licence and must be a real date. A past date is accepted (the record can be saved and the buyer asked for a new ID), but verification refuses it.
- **Status and state machine:**
```
create buyer ─▶ not_collected ──Save KYC (complete)──▶ pending
pending ──Verify KYC──▶ verified          pending ──Flag (note)──▶ flagged
flagged ──Verify KYC (note required)──▶ verified
verified ──Save KYC (any field changed)──▶ pending      "Changing verified details sends KYC back for verification."
verified ──Flag (note)──▶ flagged          flagged ──Save KYC──▶ flagged (a save never clears a flag)
expired ID: worked out on read ("Expired"); Verify refused; slice 3 moves it back to pending at the buyer's next subscription
```
- **Save** accepts partial details. Status becomes `pending` only when the record is complete; otherwise it stays `not_collected`, and `missing[]` lists what's left in the form's words. Complete means:
  - an individual has ID type, number, expiry when needed, issuing country for a passport, an ID scan, an address, an occupation and a PEP answer;
  - a company has a director's name, the director's ID as above, the RC number on the contact and a CAC certificate.

  Source of funds can be required too; see *Verify* below.
- **Verify** (`compliance.edit`):
  - The record must be complete: CONFLICT `kyc_incomplete` with the missing list.
  - The ID must not be expired on the Lagos date: CONFLICT `id_expired`, "Chidi's passport expired on 3 Mar 2026. Add the new one."
  - Source of funds must be present when `sourceOfFundsRequired()`: CONFLICT `source_of_funds_needed`.
  - **Not the sale's agent:** FORBIDDEN `verifier_is_agent`, "You sold this unit, so someone else verifies the buyer." In slice 2 the agent list is empty (the seam `salesAgentsOf(tx, buyerId)` returns `[]`); slice 3 fills it from subscriptions.
  - **Not whoever last saved the details** (maker-checker, question 3): FORBIDDEN `verifier_is_maker`, "You entered these details, so someone else verifies them."
  - **Unless nobody else can:** "Someone else" is an active member, other than the excluded people, whose role has `compliance.edit` and `sales.view` and whose company access covers the companies of the buyer's subscriptions (slice 2: organization-wide or any company). If nobody else qualifies, verification is allowed, the review records `no_other_verifier = true`, and the card and audit read "No one else could verify".
  - **A note** is required when the record is `flagged` or PEP is yes. Otherwise it is optional (up to 500 characters).
- **Flag** (`compliance.edit`, anyone including the agent) needs a note (3–500 characters). A flagged buyer's sales can't go live (slice 3 reads the status).
- **Same ID number on another buyer** (question 4): `id_number_hash` is compared under the advisory lock `kyc-ids:<org>`.
  - The same number already on another live buyer's **own** KYC is refused: CONFLICT `id_number_taken`, "This NIN is already on Chidi Eze's KYC. Open Chidi Eze."
  - A company director's ID that matches an individual buyer, or another company's director, is allowed.
- **Source of funds and the statutory rule** (`sourceOfFundsRequired(rule, contractPriceNgn | null)`):
  - with no rule, or an unverified one, it is **always required** (spec: "asked on every sale");
  - with a verified rule and no contract price (slice 2), it is not required;
  - slice 3 passes the contract price and requires it at or above the rule's value.

### KYC documents (`buyer_kyc_documents`) and reviews (`buyer_kyc_reviews`)
- **Documents:**
  - `kind` is `id_scan` or `cac_certificate`, and the file must be a `kyc_document` upload (guard).
  - Replacing one sets `replaced_at` and `replaced_by_user_id` on the old row. Nothing is deleted, so earlier evidence is kept for AML.
  - The current document per kind is the row that hasn't been replaced (partial unique).
  - When the ID number is replaced, the old scan stays as history, and the form asks for a new scan.
- **Reviews:** append-only rows `{ outcome: verified | flagged, note, decided_by, decided_at, no_other_verifier }`. They are the AML evidence trail; the KYC row keeps only the latest review for fast reads.

### File purpose `kyc_document` (decision 0025)
- **Definition:** `feature 'sales'`, `module 'compliance'`, `action 'edit'`, doing "add KYC documents", `maxBytes 10 MiB`, `kinds ['pdf', 'jpeg']`, `rejectMetadata: true`. The kind message is "Upload a PDF or a photo (JPG). Photos are prepared on your phone."
- **Photos are re-encoded on the device** with the site-photo resizer (long edge 2,400 px so the print stays legible, no metadata). HEIC is converted on devices that can decode it (question 12).
- **Download links:** 5 minutes, issued only through `sales.kyc.fileLink` after checks, audited `sales.file.link_issued`. Who may open them is question 2.

### Keys (`organization_data_keys`)
- **One active data key per organization** for personal IDs (`purpose 'pii'`), stored wrapped. The first encryption creates it (`insert … on conflict do nothing`, then select, so it's race-safe).
- **Never returned by a procedure.** Never deleted, except by Vento when an organization's data is erased (decision 0041).

### Decision record 0041
Accepted and written as [0041](../decisions/0041-encrypted-personal-ids.md): ID numbers are encrypted at rest with one data key per organization, matched by a keyed hash, shown only as the last four, and never returned whole.

---

## 3. Tables and migrations

Every new table is organization-scoped: `id()` (uuidv7), `organization_id` NOT NULL FK restrict, `unique (organization_id, id)`, composite same-organization FKs (decision 0012) and `...timestamps`. Schema files are `apps/api/src/db/schema/contacts.ts` (changed), a new `buyers.ts` and a new `pii.ts`.

### `contacts` (changed)
- **New columns:** `country char(2)` null, `city text` null, `time_zone text` null.
- **Generated stored columns:** `segment text` (`contact_segment(country)`), `phone_key text` (`contact_phone_key(phone)`). Both functions are `IMMUTABLE PARALLEL SAFE`, created in 0049 before the columns. Drizzle: `.generatedAlwaysAs(sql\`…\`)`.
- **Checks:**
  - `country ~ '^[A-Z]{2}$'`;
  - `char_length(city) between 1 and 60`;
  - `time_zone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+)*$'` and up to 60 characters (the service checks it against `Intl.supportedValuesOf('timeZone')`);
  - `time_zone is null or country is not null`.
- **Indexes:**
  - `contacts_org_phone_key_idx (organization_id, phone_key) where phone_key is not null`;
  - `contacts_org_email_idx (organization_id, lower(email)) where email is not null`;
  - `contacts_org_segment_idx (organization_id, segment) where segment is not null`.

### `buyer_profiles`
- **Columns:** `contactId`, `version`, `createdByUserId`, `archivedAt`, `archivedByUserId`.
- **Keys:**
  - `unique (organization_id, contact_id)` (what KYC and, later, subscriptions reference);
  - FK `(organization_id, contact_id) → contacts`.
- **Indexes:** `(organization_id, created_at) where archived_at is null` (list default sort); `archived_by_user_id`; `created_by_user_id`.
- **Checks:** archived-by only when archived; version ≥ 1.

### `buyer_kyc`
- **Columns:**
  - `contactId`;
  - `status kyc_status` default `not_collected`;
  - `directorName`;
  - `idType kyc_id_type` null, `idIssuingCountry char(2)` null;
  - `idNumberCiphertext bytea` null, `idNumberKeyId uuid` null, `idNumberHash bytea` null, `idNumberLast4 text` null;
  - `idExpiresOn date` null;
  - `occupation`, `sourceOfFunds kyc_source_of_funds` null, `sourceOfFundsNote`;
  - `pep boolean` null, `pepNote`;
  - `savedAt`, `savedByUserId`;
  - `decidedAt`, `decidedByUserId`, `decisionNote`;
  - `version`.
- **FKs:**
  - `(organization_id, contact_id) → buyer_profiles (organization_id, contact_id)`;
  - `(organization_id, id_number_key_id) → organization_data_keys`.
- **Checks:**
  - the ID number columns are all null or all set (`num_nonnulls(...) in (0,4)`);
  - `octet_length(id_number_hash) = 32`;
  - `id_number_last4 ~ '^[A-Z0-9]{4}$'`;
  - `id_issuing_country` only for `passport` (required then);
  - `id_expires_on` required for `passport` and `drivers_licence`, null for `nin`;
  - `source_of_funds_note` required iff `other`; `pep_note` required iff `pep`;
  - `status in ('verified','flagged')` ⇒ decided at, by and the ID columns set;
  - `status <> 'not_collected'` ⇒ `id_type`, the ID columns, `saved_at` and `pep` set;
  - text lengths: director 2–120, occupation 2–80, notes 3–500.
- **Indexes:**
  - `unique (organization_id, contact_id)`;
  - `(organization_id, status)` (Buyers chips);
  - `(organization_id, id_number_hash) where id_number_hash is not null`;
  - `id_number_key_id` (rotation batches);
  - `saved_by_user_id`, `decided_by_user_id`.

### `buyer_kyc_documents`
- **Columns:** `contactId`, `kind kyc_document_kind`, `fileId`, `addedByUserId`, `replacedAt`, `replacedByUserId`.
- **FKs:** `(organization_id, contact_id) → buyer_kyc (organization_id, contact_id)`; `(organization_id, file_id) → files`.
- **Indexes:** `unique (file_id)`; partial unique `(organization_id, contact_id, kind) where replaced_at is null`; the user ids.
- **Checks:** replaced fields set together.

### `buyer_kyc_reviews`
- **Columns:** `contactId`, `outcome kyc_review_outcome` (`verified`, `flagged`), `note` null, `noOtherVerifier boolean` default false, `decidedByUserId`.
- **FK:** `(organization_id, contact_id) → buyer_kyc`.
- **Index:** `(organization_id, contact_id, created_at desc)`.
- **Check:** a note is required for `flagged`.

### `organization_data_keys`
- **Columns:** `purpose data_key_purpose` (`pii`), `wrappedKey bytea`, `kekId text`, `status data_key_status` (`active`, `retired`), `retiredAt`.
- **Indexes:** partial unique `(organization_id, purpose) where status = 'active'`.
- **Checks:** `octet_length(wrapped_key) = 60` (12 + 32 + 16); `kek_id ~ '^k[0-9]{1,4}$'`.

### `statutory_rules` (changed)
`value numeric(9,4)` → **`numeric(18,4)`**. It is an `ALTER COLUMN TYPE` that only raises precision with the same scale. The table holds a few rows, and the row triggers don't fire on DDL. `StatutoryRule.value`'s comment follows.

### Enums
- From shared constants: `kyc_status`, `kyc_id_type`, `kyc_source_of_funds`, `kyc_document_kind`, `kyc_review_outcome`, `data_key_purpose`, `data_key_status`.
- `contact_role` gains `buyer`; `file_purpose` gains `kyc_document`. Both append only.

### Migrations
- **`0049_buyers.sql`** (`pnpm db:generate --name buyers`; the two SQL functions are added by hand at the top of the generated file, before the columns that use them, and reviewed):
  - enum values, the new enums, the contacts columns and indexes, the five tables, the `statutory_rules` widen.
  - Read the SQL: no drops, and the generated columns are not turned into drop-and-add.
- **`0050_buyers_guards.sql`** (`--custom`). Every guard raises `check_violation` naming itself (added to `GuardName`). Roles and purposes are compared as **text**, because the enum values were added in the same migration run (0041's note). The guards:
  - `buyer_profiles_never_deleted`, `buyer_kyc_never_deleted`, `organization_data_keys_kept`:
    - no delete and no move of `organization_id` or `contact_id`;
    - `wrapped_key` and `kek_id` may change only together (a rewrap);
    - `status` only `active → retired`.
  - `contacts_roles_kept` extended: a `buyer_profiles` row needs the `buyer` role, and the role can't be removed while the profile exists (the vendor branch is unchanged).
  - `contacts_buyer_identity`: a contact with a buyer profile keeps a non-null `phone` and `country`.
  - `buyer_kyc_documents_append_only`: only `replaced_at` and `replaced_by` may change, once; the file must be a `kyc_document` upload.
  - `buyer_kyc_reviews_append_only`: no update or delete.
  - `buyer_kyc_status_moves`: allowed moves are those of §2's machine, plus `* → not_collected` only from the future erasure command (not built: refused for now).
  - TRUNCATE is refused on the five new tables (`projects_no_truncate()`).
  - **Data:** `aml.source_of_funds_threshold` (§6), idempotent like 0041's VAT insert.
- **Safety:**
  - Additive: two enum values, new enums and tables, nullable columns, and two generated columns. The generated columns rewrite `contacts`, which holds vendors only (small) and is taken under a short lock.
  - Old app instances during the deploy never write `buyer` and ignore the new columns.
  - Test `pnpm db:migrate` from a database at `0048` with seeded vendors: their `phone_key` values equal `phoneKey()`.

---

## 4. oRPC contract (`packages/shared/src/sales/buyers-schema.ts`, `kyc-schema.ts`; `contract.ts` gains `contacts`, `buyers`, `kyc`)

Every procedure is on `forFeature('sales')`. Inputs are `strictObject`. Dates are `isoDate`. Lists use `paginationInput` / `paginated`.

**Shapes (sketch):**
- **`contactRow`:** `{ id, name, kind, roles (visible only), phone, email, country|null, segment|null, updatedAt }`.
- **`contactDetail`:**
  - `{ id, name, kind, roles (visible), phone, email, address, rcNumber, country, city, timeZone, segment, version, createdAt }`;
  - `buyer: { since, archivedAt, can { edit, archive, restore }, sharedFieldsLocked: string|null } | null`;
  - `vendor: { trades, archivedAt } | null` (only with projects.view and `projects.procurement`);
  - `can { addBuyerRole }`.
- **`buyerRow`:** `{ id, name, kind, phone, email, country, segment, since, archivedAt, kyc: { status, idExpired } | null }`. `kyc` is null without compliance.view.
- **`match`:** `{ id, name, kind, matchedOn: ('phone'|'email'|'rc_number')[], roles (visible), buyerSince|null, buyerArchived, canOpen, canCreateAnyway }`.
- **`kycDetail`:**
  - `{ contactId, status, directorName, idType, idIssuingCountry, idMasked ("•••••3921")|null, idExpiresOn, idExpired }`;
  - `idScan` and `cacCertificate`: `{ fileId, name, contentType, sizeBytes, addedAt } | null`;
  - `{ address, occupation, sourceOfFunds, sourceOfFundsNote, pep, pepNote, savedAt, savedBy { name } }`;
  - `decision { outcome, by { name }, at, note, noOtherVerifier } | null`, `reviews[] (last 5)`;
  - `{ sourceOfFundsRequired, missing: string[], version }`;
  - `can { save, verify, flag, openFiles }`, `refusals { verify?: string }`.

| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `sales.contacts.list` | `paginationInput.extend({ q? ≤ 60, role?: 'buyer'\|'vendor'\|'contractor', sort: 'name'\|'updated', dir })` | `paginated(contactRow)` | – (a role the viewer can't see gives an empty list) |
| `sales.contacts.get` | `{ id }` | `contactDetail` | NOT_FOUND (also a contact with no visible role) |
| `sales.contacts.activity` | `{ id, page, pageSize }` | `paginated(timelineEvent)` (visible target types only; `sales.kyc.*` needs compliance.view) | NOT_FOUND |
| `sales.contacts.match` | `{ phone?, email?, rcNumber?, excludeId? }` (at least one) | `{ matches: match[] ≤ 5 }` | TOO_MANY_REQUESTS (60 a minute per member) |
| `sales.buyers.list` | `paginationInput.extend({ q?, kyc?: KycStatus\|'expired', segment?, archived?: boolean, sort: 'name'\|'since'\|'updated', dir })` (also ⌘K, pageSize 5) | `paginated(buyerRow).extend({ counts: { notCollected, pending, verified, flagged } \| null })` | BAD_REQUEST when `kyc` is used without compliance.view |
| `sales.buyers.create` | `{ contactId }` **or** `{ kind, name, phone (E.164), email?, address?, rcNumber? }`, plus `{ country, city?, timeZone?, duplicateOverride?: { reason, contactIds[] } }` | `contactDetail` | CONFLICT `possible_duplicate` (with matches), `already_buyer` ("Chidi Eze is already a buyer. Open Chidi Eze."), `rc_number_taken`, `name_taken` (vendor name, when the contact is a vendor and the name changes); BAD_REQUEST `time_zone_needed`, `phone_invalid` |
| `sales.buyers.update` | `{ id, expectedVersion, name?, phone?, email?, address?, rcNumber?, country?, city?, timeZone?, duplicateOverride? }` | `contactDetail` | CONFLICT `stale` (names who), `shared_fields_locked`, `possible_duplicate`, `buyer_archived`, `rc_number_taken`, `name_taken` |
| `sales.buyers.archive` / `restore` | `{ id }` (idempotent, Undo-safe) | `buyerRow` | NOT_FOUND |
| `sales.kyc.get` | `{ contactId }` | `kycDetail` | NOT_FOUND |
| `sales.kyc.save` | `{ contactId, expectedVersion, directorName?, idType?, idIssuingCountry?, idNumber?: string (only when typed or replaced), idExpiresOn?, idScanFileId?, cacFileId?, address?, occupation?, sourceOfFunds?, sourceOfFundsNote?, pep?, pepNote? }` | `kycDetail` | CONFLICT `stale`, `id_number_taken`, `buyer_archived`, `shared_fields_locked` (address); BAD_REQUEST `id_number_invalid` (per-type message), `file_unavailable`, `id_number_needed` (type changed without a new number) |
| `sales.kyc.verify` | `{ contactId, expectedVersion, note? }` | `kycDetail` | CONFLICT `stale`, `kyc_incomplete`, `id_expired`, `source_of_funds_needed`, `already_verified`; BAD_REQUEST `note_required`; FORBIDDEN `verifier_is_agent`, `verifier_is_maker` |
| `sales.kyc.flag` | `{ contactId, expectedVersion, note }` | `kycDetail` | CONFLICT `stale`, `kyc_not_collected` ("Save the KYC details before flagging them.") |
| `sales.kyc.fileLink` | `{ contactId, fileId }` | `{ url, expiresAt }` | NOT_FOUND (a file not on this buyer's KYC) |

**Changes to other contracts:**
- `projects.vendors.create` / `update`: `roles` becomes `z.array(z.enum(VENDOR_ROLES))`; the service merges it with the contact's other roles.
- `files.start` accepts `kyc_document` through the purposes registry.
- `common/errors.ts` adds:
  - CONFLICT `possible_duplicate`, `already_buyer`, `shared_fields_locked`, `buyer_archived`, `id_number_taken`, `kyc_incomplete`, `id_expired`, `source_of_funds_needed`, `already_verified`, `kyc_not_collected`;
  - BAD_REQUEST `phone_invalid`, `time_zone_needed`, `id_number_invalid`, `id_number_needed`, `note_required`;
  - FORBIDDEN `verifier_is_agent`, `verifier_is_maker`;
  - `stale`, `rc_number_taken`, `name_taken` and `file_unavailable` already exist.
- `STATUTORY_CODES` gains `aml.source_of_funds_threshold` (its `MISSING` entry: "…has no source-of-funds threshold yet, so source of funds is asked every time.").

**Shared pure functions** (`packages/shared/src/contacts/phone.ts`, `geo/countries.ts`, `sales/kyc.ts`):
- `phoneKey` (SQL twin), `toE164(country, national)`, `formatPhone(e164)`;
- `COUNTRIES` (alpha-2, dial code, zones with the primary first; names come from `Intl.DisplayNames`), `segmentOf` (SQL twin), `segmentLabel`, `defaultCurrency`, `zonesFor`, `needsTimeZone`;
- `normaliseIdNumber`, `validateIdNumber(type, raw)` → message, `maskIdNumber(last4)`;
- `kycMissing(kyc, kind)`, `sourceOfFundsRequired(rule, price|null)`, `KYC_STATUS_LABELS` ("Not collected", "Pending verification", "Verified", "Flagged").

---

## 5. Permissions

| Procedure | Module × action ("Only … can ___") | Default roles |
|---|---|---|
| `contacts.list`, `contacts.get`, `contacts.activity`, `buyers.list` | sales.view ("see buyers and contacts") | Owner, Admin, Sales, Finance, Land & legal, PM, Facility, Viewer |
| `contacts.match`, `buyers.create` | sales.create ("add buyers") | Owner, Admin, Sales |
| `buyers.update` | sales.edit ("edit buyers"), plus the shared-field rule (§2) | Owner, Admin, Sales |
| `buyers.archive`, `buyers.restore` | sales.delete ("archive buyers") | Owner, Admin |
| `kyc.get` | sales.view + compliance.view ("see KYC") | Owner, Admin, Sales, Land & legal, Finance, PM, Viewer |
| `kyc.save` | sales.view + compliance.edit ("record KYC") | Owner, Admin, Sales, Land & legal |
| `kyc.verify`, `kyc.flag` | sales.view + compliance.edit ("verify KYC"); verify also excludes the sale's agent and the person who saved the details, unless nobody else can | Owner, Admin, Land & legal, Sales (another person) |
| `kyc.fileLink`, upload `kyc_document` | sales.view + compliance.view per the spec; **recommended: compliance.edit** (question 2) | as the row above if accepted |

- **Two permission checks** (`.use(view).use(complianceView)`): a custom role with Compliance but no Sales can't reach a buyer, and the reverse can't reach KYC.
- **KYC status needs compliance.view** (question 10). Without it, the Buyers list has no KYC column or chips and the profile has no KYC card.
- **The spec's table omits PM, but PM has Compliance view by default** (`default-roles.ts`). PM would see masked IDs, and scans unless question 2 is accepted.
- **Scope:**
  - Contacts and buyers are organization-wide (0036).
  - Company and project limits reach buyers through `buyerScope(ctx)`, one SQL fragment used by every buyer and KYC read and write. **In slice 2 it is `true`**, because no buyer has a reservation or subscription yet ("or none yet", spec). Slice 3 replaces its body with "has no reservation or subscription, or has one in a project in `projectScope(ctx)`" and adds its tests.
  - Vendor rows in Contacts follow vendors' existing visibility (projects.view and `projects.procurement`).
  - Another organization's ids get NOT_FOUND.
- **Maker-checker:** verification is the checker for KYC capture (question 3). Buyers are reversible and audited. No approval-engine action.
- **Rate limit:** `contacts.match` is capped at 60 a minute per member (`context.rateLimiter`), so phone numbers can't be enumerated.
- **Tests:** `permissions-matrix.test.ts` covers every procedure × nine roles, plus Funmi and Halima; `procedure-guard.test.ts` is automatic.

---

## 6. Audit and the statutory rule

**Audit actions** (`audit/actions.ts`; labels in `audit/sales-labels.ts`):
- **Target `{ type: 'buyer', id: contactId, label: name }`:**
  - `sales.buyer.created` (`metadata.existingContact`, roles before and after);
  - `.updated` (before and after for name, kind, country, segment, city, time zone and RC number; phone, email and address as "Added", "Changed" or "Removed", reusing `changedFields` / `PERSONAL_KEYS`, moved to `modules/contacts/contact-audit.ts`);
  - `.duplicate_overridden` (`metadata { reason, matchedContactIds, matchedOn }`);
  - `.archived`, `.restored` (missing from the spec's list; added).
- **Target buyer, KYC events:**
  - `sales.kyc.saved`: `after` maps each field name to a marker ("Added", "Changed", "Removed"), with `statusBefore` and `statusAfter`; documents as "ID scan added" and "CAC certificate replaced". Never a value, not even the ID type or the last four.
  - `sales.kyc.verified` and `.flagged`: `metadata { reviewId, noOtherVerifier }`. The note stays in `buyer_kyc_reviews`; the audit row says only that a note was added.
  - `sales.file.link_issued`: `metadata { fileId, kind }`.
- **Never in audit:** phone, email or address values, any KYC value, or the review note.
- **Backstop:** `redact()` gains a `PII_KEY` pattern (decision 0041), and `audit.service.test.ts` covers it.
- **Activity:** buyer events appear in `contacts.activity` and are hidden in the general audit log's filters from people without sales.view, the slice 1 precedent. KYC events need compliance.view.

**Statutory rule `aml.source_of_funds_threshold`** (0050 data, decision 0005):
- **The row:** code `aml.source_of_funds_threshold`, `NG`, `5000000.0000`, unit `naira`, effective from `2026-01-01`, `verified_at` null.
- **Source text:** "Money Laundering (Prevention and Prohibition) Act 2022 (Act No. 14 of 2022) leaves customer due diligence thresholds to regulations; starting point ₦5,000,000 (the individual cash limit commonly cited from the Act), to be confirmed by compliance against current SCUML regulations".
- **Until compliance confirms it** (`verified_at` set by a later data migration, like VAT), source of funds is required on every verification (§2). The value is shown nowhere. The KYC sheet shows "Asked for every buyer until the threshold is confirmed." to compliance editors.
- **Whether the threshold is law or the developer's policy is question 5.** The Act sets cash limits; CDD thresholds come from regulations.
- **`sales` must not leave `internal` while the rule is unverified.** This is added to the release checklist.

---

## 7. Role homes, checklist, ⌘K

- **Home:** no change in slice 2. The spec puts "KYC to verify · Chidi Eze → Verify KYC" in the Sales queue in slice 3, with the rest of the queue. Until then the Buyers list's **Pending verification** chip is the queue. `home-doors.tsx`, `home-kpis.ts` and `sales-home` are untouched.
- **Setup checklist:** no item. Buyers arrive with sales.
- **⌘K** (`features/sales/sales-commands.tsx`, already lazy, stays at most 5 KB):
  - "Go to Buyers", "Add buyer" (sales.create), "Go to Contacts";
  - buyer search "Chidi Eze · Diaspora · UK" on `buyers.list({ q, pageSize: 5 })`, matching name, phone or email (at least 2 characters, debounced 200 ms).
  - ID numbers are never searchable from ⌘K.
- **Nav:** a new `contacts` entry in `features/shell/nav.ts`: flag `sales`, module `sales`, `sub: true`, label "Contacts", icon `Contact`, path `/contacts`. It shows wherever Sales does and is absent from the workspace grid (question 9).

---

## 8. Web

**Routes** (`apps/web/src/routes/_app/_shell/`):
- **`contacts.{-$contactId}.tsx`:** the directory at `/contacts` and the profile at `/contacts/<id>`. One route with an optional id, like vendors, because each route adds to Home's entry.
  - `staticData { module: 'sales', orgWide: true }`, `moduleGuard('contacts')`, `codeSplitGroupings [['loader','component']]`;
  - `validateContactsSearch`: `q`, `role`, `sort`, `dir`, `page`, `sheet=edit|kyc|add-role`, `from=buyers`.
- **`sales/buyers.tsx`:** the Buyers tab, with `validateBuyersSearch`: `q`, `kyc`, `segment`, `archived`, `sort`, `dir`, `page`, `sheet=add`.
- **`sales-layout.tsx`:** tabs Units · Price lists · **Buyers**.

**Screens**

| Screen | Board (approved?) | Build from |
|---|---|---|
| Contacts directory `/contacts` | – (ContactProfile covers the profile only; `pattern`) | `PageHeader` "Contacts", subtitle "Everyone your company deals with: buyers, vendors and contractors"; `FilterChips` All · Buyers · Vendors · Contractors (visible roles only); `SearchField` "Search names, phones or emails"; `DataTable` Name (kind) · Roles (chips) · Phone · Email · Country; 50 a page; cards on phones. Empty: "No contacts yet. Buyers and vendors you add appear here." Filtered: "No contacts match these filters." → **Clear filters**. A row opens the profile. |
| Contact profile `/contacts/<id>` (also the buyer's page) | ContactProfile (+Mobile), approved; KYC card from BuyerProfile, approved | Header: name, role chips, segment chip, "+44 7911 123 456 · chidi.eze@gmail.com · Manchester (13:04 there) · buyer since 12 Oct 2026"; **WhatsApp** (a `wa.me` link, no provider), **Call** (`tel:`), **Edit** (sales.edit), ⋯ **Archive buyer** / **Restore** (sales.delete), **Add as buyer** for a non-buyer contact (sales.create). **Details** card (address, RC, TIN for companies). **Relationships:** Buyer (since, archived state; "Subscriptions appear here once you sell to Chidi." until slice 3); Vendor (trades, **Open vendor** with projects.view). **KYC card** (compliance.view): status badge; masked ID "Passport •••••3921 · expires 3 Mar 2030"; issuing country; scan tile with **View** (5-minute link); occupation; source of funds; PEP answer; "Verified by Ngozi Adeyemi, 12 Nov 2026" or "Flagged by …: note"; actions **Add KYC** / **Edit KYC**, **Verify KYC**, **Flag**, with refusals in place ("You entered these details, so someone else verifies them."). **Activity** (`TimelineItem`, paginated). Back link "← Buyers" with `from=buyers`, else "← Contacts". |
| Buyers list (Sales → Buyers) | – (`pattern`, SCREENS row exists) | `PageHeader` "Buyers", **Add buyer**; chips KYC: All · Not collected · Pending verification · Verified · Flagged · Expired ID (compliance.view only, with counts); Segment `NativeSelect`; "Show archived" toggle; `DataTable` Buyer (name, kind) · Phone · Country (segment) · KYC · Since; sort by name, since or updated; 50 a page; cards on phones. Empty: "No buyers yet. Add the people and companies who buy your units." → **Add buyer**. |
| Add / edit buyer sheet | AddLead (duplicate panel only), approved | `SheetFrame`, full screen on phones, sticky **Save buyer**. Fields: Person / Company (segmented), Full name (or Company name and RC number), Phone (WhatsApp) as a country-code select plus the national number, Email, Country of residence (searchable select; "Diaspora · UK · usually pays in GBP"), City (optional), Time zone (only for multi-zone countries), Address (optional). **Duplicate panel** after the phone or email field is complete (valid and blurred): "This phone number belongs to Chidi Eze (buyer since 12 Oct)." → **Use Chidi Eze** / **Open Chidi Eze** · **Create anyway** → "Why?" textarea. Shared fields locked with the vendor message. Stale gives **Check the latest**. Input kept on error; unsaved changes ask; off offline. |
| KYC sheet | BuyerProfile (KYC part) and NewSubscription (KYC fields), approved; manual departures | `SheetFrame`; a privacy line under the title: "The law asks us to keep these details (MLPPA 2022). Only people who handle KYC can see them." Individual: ID type (segmented NIN · Passport · Driver's licence), ID number (`autocomplete="off"`, `spellcheck=false`, `inputMode="numeric"` for NIN; once saved shows "•••••3921" with **Replace number**), Issuing country (passport), ID expires (passport, licence), **Photo or scan of the ID** (upload with progress; phone camera; resized, no metadata), Residential address, Occupation, Source of funds (+ "Tell us more" for Other; "Asked for every buyer until the threshold is confirmed."), PEP yes/no (+ note). Company: Director's full name, the director's ID as above, CAC certificate upload, RC number (from the contact). **Save KYC**; "Changing verified details sends KYC back for verification." when verified. The ID number field is cleared on close and never kept in a draft. |
| Verify / Flag dialogs | BuyerProfile (decision row) | `ConfirmDialog`. Verify: "Verify Chidi Eze's KYC?" with a checklist (ID, scan, address, occupation, source of funds, PEP), a note (required when flagged or PEP; else optional), **Verify KYC**. Flag: note required, **Flag**. Toasts "Chidi Eze's KYC is verified" / "Chidi Eze's KYC is flagged". |

**Reused:**
- `PageHeader`, `FilterChips`, `SearchField`, `DataTable`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `UnsavedChangesDialog`, `NativeSelect`, `TimelineItem`;
- `SheetFrame` (`features/team/sheet-frame.tsx`), `useOverlayHistory`, `lib/connection.ts`, `lib/upload/use-file-upload.ts`;
- the site-diary `photos/resize.ts` (moved to `lib/upload/resize-photo.ts`, so Sales doesn't import a Projects feature folder);
- vendors' `pick-chips`, `focus-problem.ts` and `registration-card` (the file tile pattern);
- `lib/use-debounced-value.ts`.

**KYC status colours** (DESIGN-NOTES): Not collected slate, Pending amber, Verified emerald, Flagged rose, Expired ID rose outline. The words are always written.

**Budget:**
- **The entry gains:**
  - two route definitions (≈ 0.2 KB);
  - two hand-written search parsers, `features/contacts/contacts-search.ts` and `features/sales/buyers/buyers-search.ts`, which import nothing from shared catalogs (≈ 0.3 KB);
  - the nav entry (≈ 0.05 KB).
- **Target ≤ +0.5 KB (≤ 197.3 KB).** PR 2 reports before and after; over 199.8 KB blocks the merge.
- `bundle-check.mjs`: FORBIDDEN adds `features/contacts/` and `packages/shared/src/geo/`; ALLOWED adds the two parsers.
- **Chunk budgets (gzip, `CHUNK_BUDGETS`):**
  - Contacts directory and profile ≤ 30 KB;
  - Buyers list ≤ 25 KB;
  - buyer sheet ≤ 18 KB, including `COUNTRIES`, which loads only here;
  - KYC sheet ≤ 20 KB, including the upload and the resizer;
  - Verify and Flag ride in the profile chunk.
- The profile formats local time with `Intl.DateTimeFormat` and the API's `timeZone`, so it doesn't load the country table.

**States:** content-sized skeletons; inline **Try again**; cached reads offline with writes off; 375 px with no sideways scroll; dark mode on tokens; axe in light and dark; 44 px targets.

---

## 9. Seed (golden thread): `apps/api/src/db/seed-buyers.ts` and `seed-buyers-data.ts`

- **How it runs:** called from `seed.ts` after `seed-sales.ts`, through the real services. Grace adds buyers and saves KYC; Ngozi verifies and flags. Scans use `sample-files.ts` specimen images marked "SPECIMEN".
- **Idempotent:** it skips a buyer whose phone key already exists.
- **ID numbers are clearly fictional:** NINs start with `000`.
- **Dates are relative to the seed day.**

| Buyer | Contact | KYC |
|---|---|---|
| **Adaeze Okonkwo** | Person, +234 803 412 7781, NG (Local), Lekki | NIN •••••3921, architect, employment, PEP no; saved by Grace, **verified by Ngozi** 25 days ago |
| **Chidi Eze** | Person, +44 7911 123 456, GB (Diaspora · UK), Manchester, Europe/London | Passport (NG) •••••4921, expires in 3 years, engineer, source of funds `employment`; **verified by Ngozi** 12 days ago |
| **Ifeoma Nnaji** | Person, +44 7700 900 123, GB, London | Passport saved by Grace yesterday: **Pending verification** (Ngozi's work) |
| **Tunde Bakare** | Person, +234 805 118 2290, NG, Ikeja | NIN, trader, business; **verified** |
| **Bola Ade** | Person, +234 809 771 0042, NG | **Not collected** (slice 3's discount request needs his KYC later) |
| **Ebube Holdings Ltd** | Company, RC 1567234, +234 1 270 4455, NG | Director Ebube Nwosu, NIN; CAC certificate; **Flagged** by Ngozi: "Name on the CAC certificate doesn't match the RC search. Asked for the certified copy." |

- **Duplicate demo:** the e2e uses BUA Distributors Ltd's seeded vendor phone (0803 000 4101). Typing +234 803 000 4101 in **Add buyer** shows "This phone number belongs to BUA Distributors Ltd (vendor)".
- **Checks:** `seed-buyers.test.ts` asserts the six buyers, the statuses, the reviews, that no audit row holds a seeded ID number, and Ifeoma in the Pending chip.
- **Local key:** the seed needs `PII_KEKS`, which falls back to the local placeholder outside production.

---

## 10. File-by-file change list, in build order

**PR 1: buyers and KYC API, encryption, vendor fix, seed (no screens)**
- **Docs:** mark decision 0041 built (written with this plan); `RUNBOOK.md` (`PII_KEKS`, KEK backup, `pii rewrap` / `rotate-data-key`, deploy note for 0049–0050); `.env.example` (`PII_KEKS` with the generation command `openssl rand -base64 32`).
- **`packages/shared/src/`:**
  - `contacts/catalog.ts` (`buyer` role, `VENDOR_ROLES`), `contacts/phone.ts` (+ test), `contacts/schema.ts` (E.164 phone and country fields);
  - `geo/countries.ts` (+ test), `geo/index.ts`;
  - `sales/kyc.ts` (+ test), `sales/buyers-schema.ts`, `sales/kyc-schema.ts` (+ tests), `sales/contract.ts`, `sales/index.ts`;
  - `files/purposes.ts` (`kyc_document`);
  - `statutory/codes.ts`;
  - `common/errors.ts`;
  - `audit/actions.ts`, `audit/sales-labels.ts`;
  - `projects/vendors-schema` roles (wherever `createVendorInput` lives).
- **`apps/api/src/env.ts`:** `PII_KEKS` (parsed, each 32 bytes, required in production, the local placeholder refused there).
- **`apps/api/src/pii/`:**
  - `keyring.ts` (KEKs from env, DEK load, create, unwrap and a per-process cache);
  - `crypto.ts` (AES-256-GCM with additional data);
  - `id-numbers.ts` (`sealIdNumber`, `openIdNumber` (CLI only), `idHash`);
  - `pii.test.ts`.
- **`apps/api/src/platform/cli/pii.ts`** (`rewrap`, `rotate-data-key`) and its registration in `change-commands.ts` (+ test).
- **`apps/api/src/db/schema/`:** `contacts.ts`, `buyers.ts`, `pii.ts`, `statutory.ts` (18,4), `index.ts`.
- **`apps/api/drizzle/`:** `0049_buyers.sql`, `0050_buyers_guards.sql`, `meta/`; `apps/api/src/lib/errors.ts` (`GuardName`).
- **`apps/api/src/modules/contacts/`** (new, shared by vendors and buyers):
  - `contact-audit.ts`: `changedFields` and `PERSONAL_KEYS` moved from `vendors-access.ts`;
  - `contact-match.ts` (+ test): match and the `contact-keys` lock;
  - `contact-edit-rights.ts`: the shared-field rule;
  - `contact-changed-by.ts`.
- **`apps/api/src/modules/sales/`:**
  - `buyer-access.ts`: `buyerScope`, `loadBuyer({ lock })`, targets;
  - `buyers.service.ts` (+ test);
  - `buyers-read.ts`: list and counts;
  - `contacts-read.ts`: list, get, activity, role visibility;
  - `kyc.service.ts` (+ test): save, verify, flag;
  - `kyc-read.ts`;
  - `kyc-verifiers.ts` (+ test): `salesAgentsOf` (returns empty), `otherVerifierExists`;
  - `kyc-files.ts`: link;
  - `sales.router.ts`;
  - `buyers.test-world.ts`, `buyers.guards.test.ts`, `buyers.concurrency.test.ts`, `kyc.redaction.test.ts`.
- **`apps/api/src/modules/projects/`:** `vendors.service.ts` (role merge, `VENDOR_ROLES`, bump on shared fields), `vendors-access.ts` (imports from `modules/contacts`), tests.
- **`apps/api/src/modules/audit/audit.service.ts`:** the `PII_KEY` backstop (+ test).
- **`apps/api/src/platform/statutory.ts`:** `MISSING` entry and the comment.
- **`apps/api/src/test/`:** `factories.ts` (`createBuyer`, `saveKyc`, `createDataKey`), `isolation.test.ts`, `permissions-matrix.test.ts`, `setup-env.ts` (test KEK), `e2e-fixtures.ts` (a `buyers` command with a fresh vendor phone).
- **`apps/api/src/db/`:** `seed.ts`, `seed-buyers.ts`, `seed-buyers-data.ts`, `seed-buyers.test.ts`.
- **`docs/`:** `DOMAIN.md`, `ARCHITECTURE.md` (`pii/`, `modules/contacts`, `phone_key` and `segment`).

**PR 2: Contacts and Buyers web, sheets, ⌘K, e2e, docs**
- `apps/web/src/features/shell/nav.ts` (+ test), `nav-paths.ts`.
- `apps/web/src/features/contacts/`: `contacts-search.ts` (+ test), `contacts-queries.ts`, `contacts-pages.tsx`, `contacts-pages-impl.tsx`, `contacts-table.tsx`, `contacts-cards.tsx`, `contact-page.tsx` (+ test), `contact-header.tsx`, `relationships.tsx`, `contact-activity.tsx`, `contact-words.ts` (+ test), `local-time.ts` (+ test).
- `apps/web/src/features/sales/buyers/`: `buyers-search.ts` (+ test), `buyers-queries.ts`, `buyers-page.tsx` (+ test), `buyers-table.tsx`, `buyers-cards.tsx`, `buyer-sheet.tsx` (+ test), `buyer-sheet-lazy.tsx`, `buyer-values.ts` (+ test), `phone-field.tsx` (+ test), `country-field.tsx`, `duplicate-panel.tsx` (+ test), `use-duplicate-check.ts` (+ test).
- `apps/web/src/features/sales/kyc/`: `kyc-card.tsx` (+ test), `kyc-sheet.tsx` (+ test), `kyc-sheet-lazy.tsx`, `kyc-values.ts` (+ test), `id-number-field.tsx` (+ test), `kyc-file-tile.tsx`, `verify-dialog.tsx` (+ test), `flag-dialog.tsx`, `kyc-words.ts` (+ test).
- `apps/web/src/lib/upload/resize-photo.ts` (moved from `features/site-diary/photos/resize.ts`; site diary imports updated).
- `apps/web/src/features/sales/sales-layout.tsx` (Buyers tab), `sales-commands.tsx` (+ test).
- Routes: `apps/web/src/routes/_app/_shell/contacts.{-$contactId}.tsx`, `sales/buyers.tsx`.
- `apps/web/scripts/bundle-check.mjs` (FORBIDDEN, ALLOWED, CHUNK_BUDGETS).
- `apps/web/e2e/sales/buyers.spec.ts`, `e2e/compliance/kyc.spec.ts`, `e2e/sales/accessibility.spec.ts` (new screens), `e2e/support/buyers.ts`.
- Docs (§12).

---

## 11. Tests

**Shared:**
- **`phoneKey`:** "0803 000 4101", "+234 803 000 4101", "2348030004101", "00234…", "+44 7911 123456", "07911 123456" (national UK without a country stays its own digits; the form always sends E.164), short and blank inputs.
- **`toE164` and `formatPhone`:** round trips.
- **`segmentOf` and `defaultCurrency`:** every listed country, a eurozone member, "other".
- **`needsTimeZone`:** US, CA, AU yes; GB, NG no.
- **`validateIdNumber`:** NIN 9 digits gives "NIN has 11 digits. This one has 9."; letters in a NIN; spaces and dashes stripped; passport and licence bounds.
- **`maskIdNumber`:** always five dots.
- **`kycMissing`:** individual and company.
- **`sourceOfFundsRequired`:** none, unverified, verified with null price, verified above and below.

**Encryption (`pii.test.ts`):**
- seal and open round trip;
- the additional data binds organization, contact and field (a ciphertext moved to another row, organization or field fails);
- a fresh IV each time (same input, different ciphertext);
- the hash is stable within an organization and differs across organizations;
- the KEK rewrap keeps every value readable and changes no `buyer_kyc` row;
- DEK rotation re-encrypts and re-hashes every row and retires the old key;
- a missing or wrong KEK fails loudly, without the value;
- the local placeholder KEK is refused with `NODE_ENV=production`.

**Redaction (`kyc.redaction.test.ts`):** plant NIN `00012345678` and passport `B04774921`, then run save, replace, verify, flag, link and every read as owner, sales and viewer. Neither string, nor any 6-character run of either, appears in:
- every `audit_events` row (whole row as text) or the audit CSV export;
- every captured logger line, including a forced database error;
- every procedure response (JSON);
- every error body (validation, conflict, a forced 500).

**Services (real Postgres, `withRollback`):**
- **Buyers:**
  - create a person and a company; segment from the country; a time zone is required for US;
  - a phone match on a vendor gives `possible_duplicate` with the match, the vendor name and roles filtered by viewer;
  - an override with a reason creates the buyer and audits `.duplicate_overridden` with ids only;
  - Use existing adds the role and profile to the vendor contact, fills blanks only, and audits `existingContact`;
  - an RC match can't be overridden;
  - `already_buyer`;
  - shared fields locked for a sales member on a vendor contact, editable for an all-company admin with projects.edit;
  - the vendor sheet's version goes stale after a buyer edit and names the buyer editor (and the reverse);
  - a name change on a vendor contact checks vendor names;
  - archive and restore are idempotent; the KYC row survives archive.
- **Vendor fix:** a vendor edit keeps `buyer` in roles; `buyer` is refused in the vendor input; the guard refuses removing `buyer` while its profile exists.
- **KYC:**
  - a partial save stays `not_collected` with `missing`; a complete save becomes `pending`;
  - a verified record edited goes back to `pending`; a save on a flagged record stays `flagged`;
  - replacing the number keeps the old scan as history;
  - `id_number_taken` for another buyer's own ID; allowed for a director;
  - a scan that isn't a `kyc_document` upload or isn't the caller's gives `file_unavailable`;
  - verify refuses incomplete, expired (Lagos date at 23:30 UTC), missing source of funds while the rule is unverified, and the person who saved;
  - with nobody else holding compliance.edit, verify is allowed with `noOtherVerifier`, shown "No one else could verify";
  - a member limited to another company doesn't count as "someone else" when the slice 3 stub returns a company (tested through the stub);
  - flag needs a note;
  - every review is appended;
  - `sales.kyc.saved` holds markers only.
- **Link:** compliance.view vs edit per question 2; a file id on another buyer gives NOT_FOUND; audited.
- **Statutory:** 0050's row exists, is unverified, and is read by `findRuleOn`; widening keeps VAT's value; a direct update of the value is still refused.

**Guards (`buyers.guards.test.ts`):** every trigger in 0050 (no delete or move; the roles link both ways; buyer identity kept; documents and reviews append-only; status moves; data keys only rewrap or retire; TRUNCATE) and every check in 0049 (ID columns all or none, issuing country only for passports, expiry rules).

**Concurrency (`buyers.concurrency.test.ts`):**
- two creates with the same phone at once: the second gets `possible_duplicate`;
- two first encryptions in a new organization create one DEK;
- verify vs save of the same KYC: one is stale;
- two saves with the same NIN on different buyers: one gets `id_number_taken`.

**Cross-cutting:**
- `isolation.test.ts`: every id-taking procedure (contacts get and activity, buyers update, archive and restore, `buyers.create({ contactId })`, kyc get, save, verify, flag and link, a foreign `fileId` in save) gets NOT_FOUND or `file_unavailable`, with no writes.
- `permissions-matrix.test.ts`.
- Feature off: every procedure is NOT_FOUND, the purpose's upload is NOT_FOUND, and `/contacts` is a 404.
- Migration: 0049–0050 from 0048 with seeded vendors (parity of `phone_key` with `phoneKey()`), and VAT unchanged after the widen.
- `EXPLAIN ANALYZE` for the Buyers list and `contacts.match` in PR 1; p95 ≤ 200 ms on 5,000 contacts.

**Web unit:**
- the search parsers;
- the phone field (country code plus national number gives E.164);
- the duplicate check fires only on a complete value and debounces;
- the duplicate panel's actions per match;
- buyer and KYC values (a dirty ID number, clearing on close);
- the masked ID field and **Replace number**;
- the verify dialog's note rules;
- the KYC card per `can` and `refusals`;
- local time with and without a city;
- nav visibility.

**e2e (desktop and 375 px; axe light and dark):**
- **`sales/buyers.spec.ts` (J-SAL-09):**
  - Grace adds Ifeoma-like "E2E Buyer" in the UK: segment shown, saved;
  - types BUA's phone: the panel shows → **Create anyway** → Why → saved;
  - types a seeded buyer's email: **Use** opens them;
  - edits a buyer; archives as owner → Undo;
  - Contacts directory chips;
  - ⌘K "Add buyer".
- **`compliance/kyc.spec.ts` (J-CMP-01, manual):**
  - Grace saves KYC with a NIN of 9 digits (error copy), then 11 digits and a photo → Pending;
  - Grace's **Verify KYC** shows "You entered these details…";
  - Ngozi (second context) opens the scan, verifies → "Verified by Ngozi Adeyemi";
  - Ngozi flags Ebube Holdings' with a note;
  - the masked number never shows more than the last four (the page text is asserted).
- **Thorough testing rule:** the tester and ui-designer click every button on every new screen.
- **CI:** `pnpm bundle:check` stays ≤ 199.8 KB with no FORBIDDEN leak.

---

## 12. Docs in the same PRs

- **Decision 0041** (§2): PR 1 writes it once the owner accepts, marked built.
- **DOMAIN.md** (PR 1):
  - **Contact:** country of residence, city, time zone, segment worked out, phone key, "roles: `vendor`, `contractor`, `buyer`"; shared fields editable only by someone who could edit every role.
  - **Buyer:** merge the two Buyer rows (27 and 85) into one: required name, phone and country; Use existing fills blanks only; archive the role.
  - **KYC / CDD:** merge rows 86 and 129. The old row's `pending → verified → flagged` is replaced by the machine in §2. Add the director for companies, issuing country, verify and flag rules, "No one else could verify", reviews, documents, and ID numbers encrypted (0041).
  - **Statutory rule:** the threshold row and its unverified behaviour; `value` widened.
  - **File:** add the `kyc_document` purpose.
  - New term **Data key**.
- **SCREENS.md** (PR 2):
  - **Contacts directory and contact profile:** `built (slice 2)`, ContactProfile; a new `pattern` row for the directory.
  - **Buyers list:** `built (slice 2)`.
  - **Add / edit buyer sheet with duplicate check:** `built`, AddLead (duplicate panel).
  - **Buyer KYC and e-KYC verification:** `built (manual part)`, BuyerProfile; e-KYC still `todo`.
  - **WhatsApp conversation on contact:** stays `todo`.
- **CHANGES.md** departures:
  - ContactProfile: no BVN row (never stored, NDPA), no consent line (KYC rests on legal obligation; marketing consent arrives with leads), relationships only for visible roles (spec), no money tables until slice 3 and payments.
  - BuyerProfile: no e-KYC, NIMC, date of birth, AI risk, conversation or Record receipt.
  - AddLead: Use, Open or Create anyway only (no "Add as a note").
  - Buyer phones in E.164 with a country picker.
  - Photos re-encoded on the phone.
- **DESIGN-NOTES.md:** KYC status colours; masked IDs always "•••••" + 4.
- **Journeys:**
  - `04-sales.md` gains **J-SAL-09 · Add a buyer** (status `built (slice 2)`, test `e2e/sales/buyers.spec.ts`).
  - J-SAL-03 step 2 points to it.
  - `08-compliance-and-documents.md` **J-CMP-01** rewritten to the manual path: no provider, no proof-of-address upload, one director instead of UBOs, no consent step (legal-obligation basis), verifier not the maker or agent. Status `built (manual, slice 2)`, test `e2e/compliance/kyc.spec.ts`.
  - The golden thread step 10 adds "Ngozi verifies".
- **Help:** `docs/help/sales/add-a-buyer.md`, `docs/help/sales/record-and-verify-kyc.md`; index.
- **CHANGELOG.md:** "Sales (early access): add buyers with a duplicate check, see every contact in one place, and record and verify KYC with ID numbers kept encrypted."
- **ARCHITECTURE.md:** `pii/` and `PII_KEKS`, `modules/contacts`, the two generated contact columns, the Contacts route. **RUNBOOK:** keys and the deploy note.

---

## 13. Risks and open questions

1. **Spec vs code: the threshold doesn't fit.** `statutory_rules.value numeric(9,4)` caps at 99,999.9999. 0049 widens it to `numeric(18,4)` (precision only, a tiny table). Every reader keeps the text form.
2. **Spec vs code: vendors overwrite roles.** Without the PR 1 fix, the first vendor edit on a buyer contact either drops `buyer` or (with the guard) fails with a 500. The fix and its test come before any buyer can exist.
3. **Spec vs code: the verify-by-agent rule can't be exercised in slice 2.** There are no subscriptions, so no agent. The seam and the "no one else" query are built and unit-tested through a stub; slice 3 adds the real case to its tests.
4. **Spec wording: `not_collected` "imports only".** A buyer added without KYC is in the same state, so it is used for both (question 6).
5. **Spec gap: local time.** "13:04 in Manchester" needs a city, and the US and Canada need a zone. Optional city and a zone asked only where needed (question 7).
6. **Law vs spec: the threshold's nature.** The MLPPA 2022 leaves CDD thresholds to regulations, so the number may be the developer's risk policy rather than law (question 5). `sales` stays `internal` until it is confirmed.
7. **Permissions vs NDPA.** Compliance view is broad (PM, Viewer, Finance; it also covers permits), and a scan shows the whole ID number the spec says nobody sees (question 2).
8. **Generated columns.** `contact_segment` and `contact_phone_key` must be truly `IMMUTABLE`. If drizzle-kit can't express a generated column using a custom function, fall back to plain columns written by the service plus a trigger, and keep the parity test either way.
9. **Key loss.** Losing `PII_KEKS` makes every ID number unreadable. The RUNBOOK's separate backup of the KEK is a pre-launch requirement.
10. **Enumeration.** `contacts.match` tells a sales member that a phone number belongs to someone. It is inside one organization, rate-limited, and shows only names and visible roles.
11. **DOMAIN duplicates.** Buyer and KYC each appear twice, with conflicting statuses; PR 1 merges them.
12. **Home budget.** +0.5 KB is an estimate (two routes, two parsers). If it overruns, the Buyers tab reuses `contacts-search.ts` with a role preset and drops its own parser. Slice 3 still needs headroom for subscriptions.
13. **Lagos midnight for ID expiry.** Expiry is compared with `lagosTodayIso()`; tested at 23:30 UTC.

---

## 14. Size and split

About **8 developer-days**, in two PRs behind `sales` (still `internal`):

| PR | Contents | Size | Backend / frontend parallelism |
|---|---|---|---|
| 1 · Buyers and KYC API, `pii/`, vendor fix, seed | §10 PR 1 | ~4 days, ~2,600 lines | The shared commit comes first: phone, countries, KYC rules, schemas, contract. The frontend starts the buyer sheet, duplicate panel and KYC sheet against it the same day with fixture tests. `pii/` and the migrations proceed in parallel with the services. The vendor fix is its own commit, before any buyer write. |
| 2 · Contacts and Buyers web, sheets, ⌘K, e2e, docs | §10 PR 2 | ~4 days, ~2,700 lines | The bundle-check entries, nav item and routes come first (they gate merging). The Contacts pages and the Buyers list proceed in parallel with the KYC card and sheets. The tester writes both e2e specs from J-SAL-09 and J-CMP-01 alongside. |

- PR 1 needs a **security** review: decision 0041's implementation, the key handling in env and CLI, the redaction test, `buyerScope`, the shared-field rule, the scan links.
- PR 2 needs the **ui-designer** for the buyer sheet at 375 px, the duplicate panel, the KYC sheet and card, and the Contacts list.
- **Follow-ups (not planned):** "KYC to verify" on Home (slice 3); a contact archive and merge tool; NDPA export and erasure (Data protection, using 0041's erasure rule); search by ID number for compliance (the hash supports it); an audited Reveal for NFIU filings; a KMS-backed keyring.

---

## Questions needing the owner's decision (decided)
The owner accepted every recommendation on 7 Dec 2026.

1. **Decision 0041, *Encrypted personal IDs*:** accept AES-256-GCM envelope encryption (a KEK in the environment, one data key per organization), a keyed hash for matching, last four shown as "•••••3921", and the CLI rotation? *Recommended:* yes. It uses Node's built-in crypto with no new dependency, rotates cheaply, and one organization's IDs can be erased by deleting its key.
2. **ID scans:** the spec lets Compliance view open them, which includes PM, Viewer and Finance by default, yet a scan shows the whole number the spec says nobody sees. Masked details stay at Compliance view, scans move to Compliance edit, and no Reveal in v1? *Recommended:* yes. NDPA minimisation, and people who capture or verify KYC are the only ones who need the image.
3. **Maker-checker on KYC:** the verifier must also not be the person who saved the details, with the same "No one else could verify" fallback? *Recommended:* yes. Non-negotiable 12, and it matches the spec's Grace-captures, Ngozi-verifies flow.
4. **Same ID number on two buyers:** refuse when it's another buyer's own ID ("Open Chidi Eze"), and allow it as a company's director? *Recommended:* yes. A NIN match is the same person, and with no merge tool a duplicate would be permanent.
5. **Source-of-funds threshold:** seed `aml.source_of_funds_threshold` unverified at a ₦5,000,000 starting point and ask for source of funds every time until compliance confirms it, keeping it a statutory rule (no per-organization setting) for now? *Recommended:* yes. The Act leaves CDD thresholds to regulations, so a human must confirm, and a stricter company policy can come later.
6. **Buyers added without KYC** show "Not collected", the same state imports will use (the spec said imports only)? *Recommended:* yes. It is the same fact, and one state is simpler.
7. **City and time zone:** add an optional city, and ask for a time zone only where the country has several? *Recommended:* yes. "13:04 in Manchester" needs a city, and the US or Canada can't give one time otherwise.
8. **Shared details of a contact who is also a vendor:** editable from Sales only by someone who could edit the vendor (Projects edit, every company), otherwise read-only with a pointer to Vendors? *Recommended:* yes. It keeps vendors' decision B, so a limited agent can't change a contractor's phone.
9. **Contacts in the sidebar:** "Contacts" under Sales' flag needs Sales view and lists roles the viewer may see, and a buyer's page is the contact profile (no separate buyer page)? *Recommended:* yes. One profile per person, two routes instead of three, and Home's budget is nearly spent.
10. **KYC status visibility:** status and details need Compliance view, so PM, Facility and Viewer without it see no KYC column? *Recommended:* yes. The spec says KYC is never shown without these rights.
11. **PEP "Yes":** verify needs a note on the enhanced checks done, with no extra approver in v1? *Recommended:* yes. It records the decision lightly, and an approval rule can follow if pilots ask.
12. **ID photos:** PDF or JPG only, with phone photos re-encoded on the device without location data (HEIC converted)? *Recommended:* yes. A photo's location data would reveal a buyer's home, which we don't need (NDPA).
13. **Use existing:** it never overwrites the existing contact's details, only fills blanks, and says what it kept? *Recommended:* yes. A sales agent can't silently change a vendor's or another buyer's phone.
14. **Passport issuing country** (a new KYC field; a company gives one director's name and ID)? *Recommended:* yes. A passport number means nothing without its country, and the same number can exist in two countries.

---

## Later slices at a glance

**Slice 3 · Reserve and subscribe (with payments' first slice).**
- `buyerScope` gains the company and project rule.
- `salesAgentsOf` reads subscriptions.
- `sourceOfFundsRequired` gets the contract price.
- An expired ID moves KYC back to `pending` at the next subscription.
- Activation needs `verified`.
- "KYC to verify" joins the Sales queue.
- Decision record *The Sales–payments seam*.

**Slice 4 · Sales register import:** buyers matched by `phone_key` and email, KYC `not_collected` unless the verified columns are filled. **Slices 5–6** as in slice 1's plan. **Slices 7–8 (R2):** leads reuse contacts' country, segment and duplicate check.
