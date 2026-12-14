# Plan: Sales & CRM, slice 4 (buyer application form)

- **Status:** approved by the owner, 14 Dec 2026: all five questions answered as recommended. Next: PR 1 (backend).
- **Spec:** [docs/specs/sales-and-crm.md](../specs/sales-and-crm.md): the slice 4 row in *Slices*, *Buyer application form*, *Application form options*, the J-SAL-11 flow (3 taps to send, 2 to accept), the slice 4 acceptance criteria, *Behind the scenes* (tables, file purposes, public application route, jobs, audit, ⌘K), *Permissions* (rows for send, see, accept and options), *Role homes* (queue item 4), *UI copy* (four rows), *Seed data* (Applications), *Departures* (NewSubscription), *Screens*, and owner questions 17 and 18.
- **Journey:** J-SAL-11 (`docs/journeys/04-sales.md`, status `draft`). Test: `apps/web/e2e/sales/application-form.spec.ts`.
- **Flag:** `sales.applications`, which requires `sales` and starts at `internal`. It can't leave `internal` until the security audit is done and questions 3 and 4 are settled.
- **Branches:** one per PR (§15), each stacked on the PR before it.
- **Migrations:** `0065_applications.sql` and `0066_applications_guards.sql` (PR 1). The latest on main is `0064_sales_default_finish_state`.
- **Decision records (proposed, question 1):** **0046** *The application form is an API page that works without JavaScript and is improved by one small script* (amends 0044 for this page). **0047** *Application files are held for review where they can be erased, and the ID number is re-sealed on Accept* (amends 0025 and 0041).
- **Design boards:** none for the six screens. [AddLead](../design/claude-design/AddLead.dc.html) covers only the duplicate panel, and [BuyerProfile](../design/claude-design/BuyerProfile.dc.html) sets the card style for "From their application". The ui-designer writes `docs/design/application-form.md` (public page, thank-you and used-link pages, blank PDF) before PR 2's templates are written, as `price-sheet.md` was written for slice 3.
- **Written:** 14 Dec 2026 by the architect.

## 1. Summary

**The jobs:**
- **Grace sends Adaeze a form in 3 taps:** Buyers → **Send application form** (1) → project (remembered), "Adaeze", her phone, optionally A-14 and the 24-month plan → **Create link** (2) → **Share** (3) to WhatsApp. Toast: "Application link ready for Adaeze. It works once and expires on 28 Dec."
- **Adaeze, in London, fills it in on her phone in about 5 minutes** over a weak connection. She sees Vento Homes' band and intro, then one step at a time. Her passport photo is re-encoded on the phone, so no location data leaves it. She ticks the declaration, types her name and taps **Submit application**. She sees "Thank you, Adaeze. Vento Homes has your application and will be in touch." Nothing is kept in her browser.
- **On an old Android with Opera Mini and no JavaScript,** the same form still works as one long page. Field errors come back from the server with everything kept except the ID number and the file. For safety the page asks for those two again.
- **Grace reviews on Home:** "Application from Adaeze Okonkwo to review" → **Review** (1). She sees everything, with the ID masked and the duplicate panel. **Accept** (2) makes Adaeze a buyer with KYC "Pending verification". **Reserve A-14** is offered as a separate action. Ngozi verifies later.
- **A walk-in gets paper:** **Print form** gives the blank branded PDF. A returned paper form is typed in through **Add buyer** and the KYC sheet, as today.
- **Aisha (Land & legal, Documents edit)** goes to Settings → **Application form** → Victoria Gardens Dev. Ltd → turns on *Next of kin* and *How did you hear about us?*, edits the declaration → **Save form**.

**What slice 4 ships (behind `sales.applications`, `internal`):**
- **Tables:** `sales_applications` (link, lifecycle and review, with no applicant data), `sales_application_details` (everything the applicant typed: one row, deleted when erased) and `application_form_options` (one per company). `files` gains the *held for review* state (decision 0047).
- **About 14 oRPC procedures** on `forFeature('sales.applications')`.
- **The public route `/apply/<token>`** on the API: the form, prefill, logo and submit. It follows 0044's rules, plus single use, expiry, honeypot, upload checks, encryption on arrival and the 10-refusal lock.
- **`apply.js`:** a script of at most 12 KB gzip, built by the web app as the service worker is.
- **The blank form PDF.**
- **`sales sweep` additions:** expiry and erasure.
- **The first item of the Sales home queue.**
- **Web:** Send sheet, Applications tab and review, Decline, Accept done panel, Application form settings, "From their application" on the buyer page, ⌘K entries, and the unit sheet's ⋯ entry.

**Not in this slice:** an open link posted publicly (leads, R2), saving part-way, more than two uploads, a form builder, reading paper forms (AI add-on), e-signature (R3), APP-number search in ⌘K, e-KYC lookup, a malware scanner (question 3), and any email to the prospect.

**Codebase facts that shaped the design:**
- **The public route pattern is in place.** `apps/api/src/public/price-sheet.routes.ts` is mounted in `app.ts` before Better Auth. It checks shape, then rate limits, then one hash lookup, then live checks, sends one neutral page for every dead state, and `loggedPath()` redacts the token. `TOKEN_SHAPE` and `hashToken` come from `modules/sales/price-sheet-links.ts`. The application route copies this order and these headers.
- **The price sheet page has no JavaScript (0044), but this form needs some.** On-phone re-encoding (`apps/web/src/lib/upload/prepare-photo.ts` with `ID_PHOTO_SIZE`, `jpeg-clean.ts`), validation on blur and showing one step at a time all need a script. The web already builds a second plain bundle, `vite.sw.config.ts` → `sw.js`. A third config builds `apply.js` the same way and reuses `prepare-photo.ts`, which has no React.
- **Files assume a signed-in uploader.** `files.uploaded_by_user_id` is NOT NULL. Attached files live under `kept/`, which the guards, the driver (`assertDeletable`) and the R2 bucket lock never let anyone delete. So the 90-day erasure can't work on kept files, and that drives decision 0047.
- **ID sealing is bound to a contact.** `pii/id-numbers.ts` seals with the additional data `org|contactId|id_number`, and an application has no contact yet. `pii/sealed-values.ts` seals by row and field, so the application's copy uses it. Accept re-seals for the contact inside `pii/`.
- **KYC saving lives in one function.** `kyc.service.ts#saveKyc` locks, seals, runs `assertIdFree`, adds documents, works out the status, records makers (`makerUserIds`) and audits, all in one body. It gets split into `saveKycCore` so the sheet and Accept share every rule.
- **Duplicate matching exists.** `contacts/contact-match.ts#findMatches` checks the phone key, email and RC number. `buyers.service.ts` has `createNew` and `addRoleToContact` (fill blanks), `assertNoDuplicate` and `duplicateOverride`.
- **There is no Sales home queue yet** (CHANGES 13 Dec: "no sales queue"). `features/shell/home-queue.tsx` (`HomeQueue`) is the shared component the PM and Land homes use.
- **The Sales role has `settings: none` and `documents: edit`.** The settings layout lets everyone in, and each section has its own guard (`features/settings/sections.ts`). So *Application form* becomes its own section, guarded by Sales view, and Settings view isn't needed.
- **Home's first load is 198.5 KB** against a 199.8 KB ceiling (commit 08a944b).

---

## 2. Domain model

### Application (`sales_applications`)
- **Owned by the project's company.** `entity_id` is frozen when the form is sent, through the FK `(organization_id, project_id, entity_id) → projects`, as subscriptions do. Numbered `APP-0001` per organization (`record_counters`, kind `application`).
- **Link:** `token_hash` only (SHA-256 of 16 random bytes, base64url, 22 characters, no sealed copy, per 0044 for single-use links). The token is returned once, by `send` or `resend`. `expires_at = sent + 14 days`. `sent_by_user_id`.
- **Prefill (personal, erasable):** `prefill_name`, `prefill_phone`. Never used for matching, never written into the page's HTML (§9), only handed to the script. **Prefill interest (not personal):** `prefill_unit_id` or `prefill_unit_type_id`, and `prefill_plan_template_id`.
- **Form snapshot:** `form_snapshot jsonb` (questions on, intro and declaration, with the options' version) and `opened_at`. Both are set by the first GET. This is how "a link uses the options in force when it's opened, and a submitted application keeps what it was answered under" is met. A POST with no earlier GET takes the snapshot then.
- **Abuse:** `refused_submits smallint` (0–10).
- **Review:** `decided_at`, `decided_by_user_id`, `decline_reason` (`incomplete`, `duplicate`, `not_a_fit`, `asked_to_stop`, `other`), `decline_note` (required for `other`, 3–300 characters), `contact_id` (set on Accept).
- **End states:** `withdrawn_at`, `withdrawn_by_user_id` (null when the system locked the link), `withdrawn_reason` (`person`, `replaced`, `locked`). `replaces_application_id` points from a re-sent link to the one it replaced. `erased_at`.
- **State machine:**
```
send ─▶ sent ──Submit (public, once)──▶ submitted ──Accept──▶ accepted
 │                                          └──Decline (reason)──▶ declined ──90 days──▶ declined + erased_at (System)
 ├──expires_at passed, not submitted──▶ expired (sweep; read as expired before it runs)
 ├──Withdraw link (person) / Send again (replaced)──▶ withdrawn
 └──10th refused submit──▶ withdrawn (locked; the sender is emailed)
```
- **Rules:**
  - At most **500 `sent` links** per organization (CONFLICT `too_many_open_links`).
  - **Send again** creates a new application with the same prefill and `replaces_application_id`, and withdraws the old one in the same transaction. It also works from an expired link and from one a person withdrew (PR 5); never from one locked after 10 refused submits, an erased one, or one already sent again (the newer one is the one to send again).
  - A submitted application can only be accepted or declined.
  - Nothing here reserves a unit or reads or writes a price.

### Applicant details (`sales_application_details`, one per submitted application)
- **Kind:** `individual` or `company`.
- **About you:** `name`, `phone` (E.164), `email`, `country` (residence), `address`. A company also gives `rc_number` and `director_name`.
- **ID** (a company gives its director's): `id_type`, `id_issuing_country` (passport), `id_expires_on` (passport and licence), `id_number_ciphertext` and `id_number_key_id` (`sealValue`, field `application_id_number`, bound to the application's id), `id_number_hash` (`idHashWith`: the same HMAC input as `buyer_kyc`, so the hashes compare directly), `id_number_last4`.
- **Work and funds, public office:** `occupation` (individuals), `source_of_funds`, `source_of_funds_note`, `pep`, `pep_note`.
- **Optional answers:** `answers jsonb`, checked by the shared `applicationAnswers` schema (v1): next of kin, employer, preferred contact, how they heard about us, joint applicant. The joint applicant is information only. It never becomes a contact, buyer or KYC.
- **Interest:** `interest_unit_id` or `interest_unit_type_id`, and `interest_plan_template_id`.
- **Declaration:** `declaration_name` (typed signature) and `declared_at`.
- **Files:** `id_scan_file_id` and `cac_file_id` (company only), both `application_document`.
- **Source of funds is required** (`sourceOfFundsRequired`, `aml.source_of_funds_threshold` on the submission's Lagos date) when:
  - the rule is unverified;
  - no unit was chosen; or
  - the chosen unit's current list price reaches the threshold. A chosen type counts at its highest sellable list price, the cautious reading of "the chosen unit".
- **On Accept:** the ciphertext, key id and hash are cleared, because the number now lives sealed on `buyer_kyc`. `last4` stays for the record, and the file ids are cleared because the files are released (below). The answers stay, since they're shown on the buyer page.
- **On erasure (declined after 90 days):** the row is deleted and the files are released.

### Application files (decision 0047)
- **New purpose `application_document`:** JPEG (and PDF, see question 2), up to 10 MB, `uploadable: false`, so the member upload procedures refuse it.
- **Written only by the public submit**, straight to `review/org/{org}/{fileId}` as `ready` and attached, with `uploaded_by_user_id` null.
- **JPEGs are cleaned on the server** before they're stored: metadata segments (Exif, XMP, IPTC, comments, MPF) are dropped, a port of the web's `cleanJpeg`. So location never reaches storage, even with no script.
- **On Accept:** the review object is copied to `kept/` as a **new** `kyc_document` file row (uploaded by the accepter, who counts as having saved the KYC). The review file is then **released** (`deleting`), and `files sweep` deletes the object and the row.
- **On erasure:** the same release.

### Application form options (`application_form_options`)
- One per company: `ask_next_of_kin`, `ask_employer`, `ask_preferred_contact`, `ask_heard_from`, `ask_joint_applicant` (each off by default), `intro` (up to 600 characters, optional), `declaration` (up to 3,000), `version`, `updated_by_user_id`.
- **No row** means all questions off, no intro, and the default declaration (question 4).
- Kept by Documents edit with access to that company, modelled on `letter-terms.service.ts`. KYC questions aren't columns, so they can't be turned off.

---

## 3. Tables and migrations

Organization-scoped as always: `id()`, `organization_id` NOT NULL FK restrict, `unique (organization_id, id)`, composite same-organization FKs (0012) and `...timestamps`. Schema file: `apps/api/src/db/schema/applications.ts` (new). `files.ts` changes.

### `sales_applications` (0065)
- **FKs:**
  - `(org, project_id, entity_id) → projects (organization_id, id, entity_id)`;
  - `(org, project_id, prefill_unit_id) → units`;
  - `(org, prefill_unit_type_id) → unit_types`;
  - `(org, prefill_plan_template_id) → payment_plan_templates`;
  - `(org, contact_id) → buyer_profiles (organization_id, contact_id)`;
  - `(org, replaces_application_id) → sales_applications`;
  - user ids → users.
- **Checks:**
  - `octet_length(token_hash) = 32`;
  - `expires_at > created_at and expires_at <= created_at + interval '14 days 1 minute'`;
  - `refused_submits between 0 and 10`;
  - at most one of the prefill unit and the prefill type;
  - `submitted_at` set if and only if status is `submitted`, `accepted` or `declined`;
  - `decided_at` and `decided_by_user_id` set if and only if `accepted` or `declined`;
  - `decline_reason` set if and only if `declined`, with the note required for `other` (3–300 characters);
  - `contact_id` set if and only if `accepted`;
  - `withdrawn_at` and `withdrawn_reason` set if and only if `withdrawn`, with `withdrawn_by_user_id` null if and only if the reason is `locked`;
  - `erased_at` only for `declined`, `expired` or `withdrawn`, and then both prefill columns null;
  - `prefill_name` up to 120 characters.
- **Indexes:**
  - unique `(token_hash)`;
  - unique `(organization_id, number)`;
  - `(organization_id, entity_id, status, submitted_at desc)` for the list, chips and the Home queue;
  - `(organization_id, project_id, created_at desc)`;
  - `(status, expires_at) where status = 'sent'` (expiry sweep across organizations);
  - `(status, decided_at) where status = 'declined' and erased_at is null` (erasure sweep);
  - `(organization_id, contact_id) where contact_id is not null` (buyer page);
  - `(organization_id, status) where status = 'sent'` (the 500 cap);
  - the user ids.

### `sales_application_details` (0065)
- **FKs:** `(org, application_id) → sales_applications` (unique), `(org, id_number_key_id) → organization_data_keys`, `(org, id_scan_file_id)` and `(org, cac_file_id) → files`, and the interest FKs as above.
- **Checks:**
  - ciphertext, key id and hash are all set or all null; `octet_length(id_number_hash) = 32`; `last4` is 1–4 characters;
  - `id_expires_on` set if and only if the type is passport or licence; `id_issuing_country` set if and only if passport;
  - a company has an RC number, a director and a CAC certificate file (until it's released); an individual has an occupation;
  - `pep ⇒ pep_note`; `source_of_funds = 'other' ⇒ note`;
  - `declaration_name` is 2–120 characters; `jsonb_typeof(answers) = 'object'`;
  - length limits as in slice 2's contact and KYC schemas.
- **Index:** unique `(organization_id, application_id)`.

### `application_form_options` (0065)
- FK `(org, entity_id) → entities`. Unique `(organization_id, entity_id)`.
- Checks: intro 1–600 characters or null; declaration 20–3,000; version ≥ 1.

### `files` (0065, changed; decision 0047)
- `uploaded_by_user_id` **drops NOT NULL**, with check `files_uploader_or_application`: `uploaded_by_user_id is not null or purpose = 'application_document'`.
- `files_object_key_layout` is replaced: `case when attached_at is null then 'incoming/' when purpose = 'application_document' then 'review/' else 'kept/' end || 'org/' || organization_id || '/' || id`. It's added `NOT VALID` and then `VALIDATE CONSTRAINT` in the same migration, so the scan doesn't hold an exclusive lock.
- Enum `file_purpose` gains `application_document`.

### Enums
`application_status`, `application_withdrawn_reason`, `application_decline_reason`, `applicant_kind` (or the existing `contact_kind`). `CounterKind` gains `application`.

### Guards (`0066_applications_guards`)
- **`sales_applications`:**
  - no DELETE or TRUNCATE;
  - `token_hash`, `number`, project, entity, `sent_by`, `expires_at` and prefill interest frozen;
  - status moves only as in §2's state machine;
  - `form_snapshot` and `opened_at` set once;
  - `refused_submits` only goes up;
  - `erased_at` set once, which also nulls the prefill;
  - the decision fields set once.
- **`sales_application_details`:**
  - INSERT only while its application is `submitted`, in the submitting transaction (deferred check);
  - UPDATE allowed for three things only: clearing the ID ciphertext, key and hash when the parent is `accepted`; re-sealing ciphertext, key and hash with `last4` unchanged (rotation); and clearing the file ids;
  - DELETE only when the parent is `declined` and has `erased_at`.
- **`application_form_options`:** no DELETE; `version` goes up by 1 on every update.
- **`files` (0019's functions replaced):**
  - `files_attached_kept` allows deleting an attached file only when the purpose is `application_document` and the status is `deleting`;
  - `files_ready_fixed` allows `ready → deleting` for an attached `application_document`;
  - the key may change only `incoming/ → kept/` as today; `review/` keys never change.
- Every guard raises `check_violation` naming itself (`GuardName` in `lib/errors.ts`).

### Migration safety
- Additive: three new tables, enum values appended, one NOT NULL dropped (instant), one check swapped (`NOT VALID` then `VALIDATE`).
- Test `pnpm db:migrate` from 0064 with the seed.
- `buyers.migration.test.ts`-style checks for the files layout on existing rows.

---

## 4. Services

**`apps/api/src/modules/sales/applications/`** (a folder, since the slice is large):
- **`application-access.ts`:** `applicationScope(ctx)` = `entityScope(entity_id)` + `projectScope`; `loadApplication(tx, ctx, id, { lock })` returns NOT_FOUND outside scope; `liveStatus(row, now)` shows `expired` for a `sent` row past `expires_at`.
- **`send.service.ts`:**
  - `sendApplication`: lock the project as writable (`lockWritableProject`), refuse a closed project or company, check the prefill interest is on that project and sellable (`price-sql.ts` fragments), apply the 500 cap under `pg_advisory_xact_lock(org:applications)`, take the number, insert, audit `sales.application.sent` (project and interest only; never the prefill), and return `{ row, url }`.
  - `resendApplication` and `withdrawApplication`.
- **`form-options.service.ts`:** get, save (Documents edit with access to `entityId`, `expectedVersion`, audit `sales.application_form.updated` with markers such as "Next of kin on" and "Declaration changed", never the text) and `optionsFor(db, orgId, entityId)`.
- **`public-model.ts`:**
  - `liveApplication(db, tokenHash, now)`: one indexed read joined to project and company, then checks the status is `sent`, it hasn't expired, the project isn't archived, the company is active, and the organization has `sales.applications` (as `liveLink` does).
  - `formModel(...)`: brand via `brandFor`, the snapshot (taken here on first open), interest options from `loadPriceSheet(..., publicReader(...))` (sellable units, types and plan cards), and the source-of-funds rule state.
- **`submit.ts`** is the one writer for a submission. Steps:
  1. Parse fields with the shared `applicationSubmission` schema (the same messages as the KYC sheet) and check them against the snapshot.
  2. Check the files: at most two named parts, sniffed (`storage/sniff.ts`), up to 10 MB, kind against the purpose, JPEG cleaned (`modules/files/jpeg-clean.ts`, new), then `jpegMetadataProblem` must find nothing.
  3. **Put the objects first** under fresh ids (`files.records#putForReview`).
  4. In one transaction: lock the application (`for update`), re-check it's live; on a lost race, delete the objects just put (review keys are deletable) and answer with the used-link page.
  5. Still in the transaction: `lockKycIds`, seal and hash (`pii/application-ids.ts`), insert the file rows, insert the details, set the application `submitted`, audit `sales.application.submitted` (actor `{ userId: null, name: 'Application form' }`, metadata `{ kind, hasInterest, filesCount }`, no values).
  6. Return the thank-you facts (first name, company).
- **`refusals.ts`:** `countRefusal(db, applicationId)` in its own small transaction. On the 10th refusal it withdraws the link (`locked`), audits `sales.application.link_locked` and returns the email to the sender (`email/templates/application-link-locked.ts`), sent after commit with `sendAll`.
- **`review-read.ts`:**
  - `list` (chips, q on `coalesce(details.name, prefill_name)` and number, a `toReview` count for the tab badge) and `get`;
  - **`applicationMatches(tx, ctx, details)`:** `findMatches` on phone, email and RC; plus the ID hash against `buyer_kyc.id_number_hash` for individuals, joined to live buyer profiles as in `assertIdFree`, shown only with Compliance view.
  - `scanLink`: Compliance edit, `signDownload` on the review file, audit `sales.file.link_issued`.
- **`accept.ts`, `acceptApplication(ctx, input)`:**
  1. Load and lock the application (`submitted`, version).
  2. Copy the review scans to `kept/` **before** the transaction (`files.records#keepReviewCopy`, as `keepUpload` does).
  3. In one transaction, lock contact keys (`lockContactKeys`), then the KYC ids (`lockKycIds`), then the application.
  4. **New** (`mode: 'new'`): refuse when the ID hash is on another individual's own KYC (CONFLICT `id_number_taken`: "This ID is already on Chidi Eze's KYC. Use Chidi Eze, or decline."); `assertNoDuplicate` on phone, email and RC (a `duplicateOverride` with Why? is allowed); then `buyers.service#createBuyerCore`.
  5. **Existing** (`mode: 'existing'`): `addRoleToContactCore` (fills blanks; already a buyer is fine), or nothing if already a buyer.
  6. Then `kyc.service#saveKycCore(tx, ctx, b, k, changes, { sealed: resealForContact(...), documents: [{ kind: 'id_scan', fileId }, { kind: 'cac_certificate', fileId }] })`. That gives the same status rule (`not_collected → pending`, a verified KYC goes back to `pending` when details change, a flag stays), the accepter added to `makerUserIds` so someone else verifies, and the `sales.kyc.saved` markers.
  7. Set the application `accepted` with `contact_id`, clear the details' ID columns and file ids, and release the review files (`files.records#releaseReviewFiles`).
  8. Audit `sales.application.accepted` (`metadata.mode`, `contactId`).
  9. Return the done-panel facts, including whether the named unit is still sellable.
- **`decline.ts`:** `declineApplication`: Sales edit; reason and note; audit `.declined` (reason code only).
- **`erase.ts`:** `eraseApplications(db, now)`, batched at 100 per transaction, run by the sweep, as System.
  - For each declined application with `decided_at < now − 90 days`: lock it, release its files, delete the details row, set `erased_at` and null the prefill, and audit `sales.application.erased` (no values).
  - Expired and withdrawn links: the same for their prefill, if the owner agrees (question 5).
- **`for-buyer.ts`:** `applicationsForBuyer(ctx, contactId)` returns accepted applications' answers, interest and declaration for the buyer page, within `buyerScope`.
- **`blank-pdf.ts`:** `blankFormPdf(ctx, { projectId } | { entityId, draft? })` renders `documents/pdf/application-form.tsx` from options, brand and logo under `PDF_RENDER_SLOTS`. It isn't stored (no personal data).
- **`preview.ts`:** `previewForm(ctx, { entityId, draft })` returns the public renderer's HTML filled with specimen values, for a sandboxed iframe. Rate-limited to 60 a minute per member, as `branding.preview` is.

**Changes elsewhere:**
- **`kyc.service.ts`:** split `saveKyc` into `saveKycCore(tx, ctx, b, k, changes, { sealed?, documents })` plus the sheet's wrapper. `addDocument` takes a file already attached by the caller.
- **`buyers.service.ts`:** export `createBuyerCore(tx, …)` and `addRoleToContactCore(tx, …)`, taking an open transaction.
- **`pii/application-ids.ts` (new):**
  - `sealApplicationId(tx, orgId, applicationId, id)` returns `{ ciphertext, keyId, hash, last4 }`;
  - `resealForContact(tx, orgId, applicationId, sealed, contactId, idFacts)` returns a `SealedIdNumber`. The plaintext exists only inside this function (decision 0047).
- **`pii/rotation.ts`:** `rotateDataKey` also re-seals and re-hashes `sales_application_details` rows that still hold a number, under the same lock.
- **`modules/files/`:**
  - `files.records.ts` gains `putForReview`, `keepReviewCopy`, `releaseReviewFiles`;
  - `sweep.ts` pass 1 also takes attached `application_document` rows in `deleting` (bucket, then row);
  - `storage/driver.ts#assertDeletable` allows `review/`;
  - `jpeg-clean.ts` (new) shares the segment walk with `jpeg-segments.ts`.
- **`settle.ts#sweepSales`:** expire `sent` links past `expires_at` (audit `.expired`, System), and the daily part calls `eraseApplications`.
- **`sales-home.service.ts`:** `queue.applications` (submitted, in scope, oldest first, up to 5, plus `more`).
- **`audit/actions.ts`, `audit/sales-labels.ts`:** the new actions.
- **`lib/counters.ts`:** `application`.

**Lock order:** project → application → (Accept) contact keys → KYC ids → contact → KYC row. Accept never locks a unit.

---

## 5. oRPC contract and the public route

**Shared** (`packages/shared/src/sales/`):
- `applications-schema.ts`: inputs, `applicationRow`, `applicationDetail`, `applicationSubmission` (the multipart fields after parsing), `applicationAnswers` v1, `formSnapshot`;
- `application-form-schema.ts`;
- `applications.ts`: pure helpers with no zod, so `apply.js` can import them: `APPLICATION_LINK_DAYS = 14`, `APPLICATION_ERASE_AFTER_DAYS = 90`, `MAX_OPEN_APPLICATION_LINKS = 500`, `MAX_REFUSED_SUBMITS = 10`, status labels and chip words, `applicationSofRequired(rule, interestPrice)`, `firstName`, `APPLICATION_WORDS`;
- `contract.ts` gains `applications` and `applicationForm`.

These are product settings, not statutory values.

**Features:** `features/catalog.ts` adds `'sales.applications': feature('Buyer application form', ['sales'])` at `internal`, and `FEATURE_RECORD_COUNTERS` gains applications. **Files:** `files/purposes.ts` adds `application_document` (feature `sales.applications`, module `sales`, action `view`, 10 MB, `['jpeg', 'pdf']` or `['jpeg']` for ID scans, see question 2; `uploadable: false`; new flag `heldForReview: true`). **Errors:** `common/errors.ts` adds the codes below.

| Procedure | Input (sketch) | Output | Errors |
|---|---|---|---|
| `sales.applications.send` | `{ projectId, prospect?: { name?, phone? }, interest?: { unitId } \| { unitTypeId }, planTemplateId? }` | `{ application: applicationRow, url, expiresOn }` | NOT_FOUND; CONFLICT `project_closed`, `too_many_open_links` ("You have 500 open application links. Withdraw some first."); BAD_REQUEST `interest_invalid`, `phone_invalid` |
| `sales.applications.resend` | `{ id }` | as send | CONFLICT `not_sent` |
| `sales.applications.withdraw` | `{ id }` | `applicationRow` | CONFLICT `not_sent` |
| `sales.applications.list` | `paginationInput.extend({ chip?: 'to_review'\|'sent'\|'accepted'\|'declined'\|'expired', q?, projectId?, entityId?, sort: 'submitted'\|'sent'\|'applicant', dir })` | `{ items, page, pageSize, total, toReview }`; row: number, applicant name (null once erased), project, interest label, sent, submitted, status, `replacedBy?`, `sentBy` | – |
| `sales.applications.get` | `{ id }` | `applicationDetail`: header, applicant, `kyc` (null without Compliance view, then `kycHidden: true`), files (kind only), answers, interest `{ label, sellable }`, declaration (the text it was answered under, typed name, date), `matches[]` (`on`: phone, email, rc, id; the id only with Compliance view; `inScope`), `can { accept, decline, resend, withdraw, scan }`, `refusals`, `erasedAt` | NOT_FOUND |
| `sales.applications.scanLink` | `{ id, kind: 'id_scan'\|'cac_certificate' }` | `{ url, expiresAt }` | NOT_FOUND (released or erased) |
| `sales.applications.accept` | `{ id, expectedVersion, as: { mode: 'new', duplicateOverride? } \| { mode: 'existing', contactId } }` | `{ contactId, name, kycStatus, interest: { unitId?, unitLabel?, sellable } \| null }` | CONFLICT `not_submitted`, `stale`, `id_number_taken`, `possible_duplicate`, `buyer_archived`, `rc_number_taken`; FORBIDDEN `compliance_needed` ("Only people who handle KYC can accept applications."); NOT_FOUND (contact out of `buyerScope`) |
| `sales.applications.decline` | `{ id, expectedVersion, reason, note? }` | `applicationDetail` | CONFLICT `not_submitted`, `stale`; BAD_REQUEST `note_required` |
| `sales.applications.forBuyer` | `{ contactId }` | `{ items: [{ id, number, submittedAt, answers, interest, declaration }] }` | NOT_FOUND |
| `sales.applications.blankPdf` | `{ projectId } \| { entityId, draft? }` | `File` (application/pdf) | CONFLICT `pdf_failed`; TOO_MANY_REQUESTS |
| `sales.applicationForm.get` | `{ entityId }` | `{ entityId, companyName, questions, intro, declaration, isDefaultDeclaration, version, updatedBy, can { edit } }` | NOT_FOUND |
| `sales.applicationForm.save` | `{ entityId, expectedVersion, questions, intro, declaration }` | as get | CONFLICT `stale`; BAD_REQUEST lengths |
| `sales.applicationForm.preview` | `{ entityId, draft? }` (no draft: the saved form) | `{ html }` | FORBIDDEN `permission` (a draft without Documents edit); TOO_MANY_REQUESTS |
| `sales.applicationForm.pdf` | `{ entityId, draft? }` | `File` (application/pdf) | as preview; CONFLICT `pdf_failed` |
| `sales.applications.toReviewCount` (PR 5) | `{ projectId?, entityId? }` | `{ count }`: the To review chip's count in the list's scope, for the tab badge | – |

**The public route** is not oRPC. It lives in `apps/api/src/public/application.routes.ts` and is mounted in `app.ts` beside `priceSheetRoutes`, before Better Auth (decision 0046):
- **Paths:**
  - `GET /apply/:token`: the form;
  - `GET /apply/:token/prefill`: JSON `{ name?, phone? }`, only to the script, so link-preview crawlers (WhatsApp fetches every link) never receive a prospect's name or phone;
  - `GET /apply/:token/logo`;
  - `POST /apply/:token`: `multipart/form-data`. It answers HTML for no-JS clients and JSON for the script (`Accept: application/json`: `{ status: 'submitted', thanks }` or `{ status: 'invalid', errors: { field: message } }` or `{ status: 'gone', message }`).
- **Order:**
  1. Shape (`TOKEN_SHAPE`, known sub-path, method).
  2. Rate limits on the in-memory limiter. Views: 20 a minute per IP and 120 an hour per token. Submits: 5 a minute per IP and 10 an hour per token. The token's counter is touched only after the IP check passes, as `limited()` does.
  3. For POST: `Origin` must equal `WEB_ORIGIN` when present; `bodyLimit` 21 MB; a semaphore of 4 submits at once per instance, otherwise 429.
  4. Then the one indexed read and the live checks.
  5. Honeypot (`website`, hidden by CSS, `tabindex=-1`, `autocomplete=off`). If it's filled, answer a generic thank-you, store nothing and leave the link usable.
  6. Validate, then the refusal counter, then `submit.ts`.
- **Headers on every response** (200, 404 and 429): 0044's set, with this CSP: `default-src 'none'; script-src 'self'; style-src 'nonce-…'; img-src 'self' blob:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`. Also `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `nosniff`, and no `Set-Cookie`.
- **Dead links:** an unknown token gets the neutral page ("This application link has already been used or has expired. Ask the developer for a new one."). A known link that is used, expired, withdrawn, on an archived project, or whose feature is off gets the same words naming the company ("…Ask Vento Homes for a new one."), with status 404 and no personal data.
- **`loggedPath`** also redacts `/apply/<redacted>`. Bodies are never logged. `onError` logs the error name only.
- **Dev:** `vite.config.ts` proxies `'/apply/'` (with the trailing slash) to the API. A small dev plugin maps `/apply.js` to `/src/apply/main.ts`.
- **Production:** the reverse proxy sends `/apply/*` to the API, and `/apply.js` is served by the web host with `no-cache` (RUNBOOK, 0009's list).

---

## 6. Permissions, approvals, audit

| Procedure | Module × action ("Only … can ___") | Default roles | Scope |
|---|---|---|---|
| `send`, `resend`, `withdraw`, `blankPdf` (by project) | sales.create ("send application forms") | Owner, Admin, Sales | project in `projectScope` |
| `list`, `toReviewCount`, `get` | sales.view ("see applications"); KYC part needs compliance.view | everyone with Sales view | `applicationScope` (entity + project) |
| `scanLink` | sales.view + compliance.edit ("open ID scans") | Owner, Admin, Land & legal, Sales | as above |
| `accept` | sales.create + compliance.edit (service check, FORBIDDEN `compliance_needed`) | Owner, Admin, Sales | as above; an existing contact in `buyerScope` |
| `decline` | sales.edit ("decline applications") | Owner, Admin, Sales | as above |
| `forBuyer` | sales.view | everyone with Sales view | `buyerScope` |
| `applicationForm.get`, and `preview` and `pdf` of the saved form (PR 5) | sales.view | everyone with Sales view | the company in the member's entity access |
| `applicationForm.save`, `preview` and `pdf` of a draft | documents.edit with access to that company ("change the application form") | Owner, Admin, Land & legal, Sales | that company |
| `/apply/*` | none (public, rate-limited, single use) | – | the token's application |

- **Entity scoping:** applications belong to the project's company. The Applications tab follows `?entity=` (0014) within the member's limits. Contacts stay organization-wide.
- **Feature gate:** every procedure above is on `forFeature('sales.applications')`, so NOT_FOUND when it's off. The public route checks availability itself on each request.
- **Maker-checker:** no new approval action. Accept writes KYC as `pending` and makes the accepter a maker, so verification by someone else (slice 2's rule) is the check. Decline is reversible by sending a new link.
- **Audit actions** (labels in `audit/sales-labels.ts`; never an ID number, KYC value, phone, email or address, and the prefill isn't audited):
  - `sales.application.sent`, `.submitted` (actor "Application form"), `.accepted` (`mode`, `contactId`), `.declined` (reason code), `.withdrawn` (`reason`), `.expired` (System), `.erased` (System), `.link_locked` (System);
  - `sales.application_form.updated` (markers only);
  - existing `sales.buyer.created` and `sales.kyc.saved` from the shared cores, with `metadata.via = 'application'`;
  - `sales.file.link_issued`.
- **Public views aren't audited.**

---

## 7. Role homes, checklist, ⌘K

- **Sales home:** the first queue items. "Application from Adaeze Okonkwo to review" · "Victoria Gardens Phase 2 · submitted 9 Dec" → **Review**.
  - Tone: slate when new, amber after 3 days, rose after 14.
  - Built with `features/shell/home-queue.tsx` in `features/sales/home/sales-queue.tsx` (lazy, inside the Sales home chunk). The data comes in the existing `salesHome` query (`queue.applications`, up to 5, plus "Show all" to the *To review* chip).
  - Follows `?entity=` and project limits. Absent when `sales.applications` is unavailable.
  - Other queue items from the spec stay with their slices.
- **Buyers tab badge:** "Applications 2" (`applications.toReviewCount`, PR 5: the list's `toReview` without reading a row).
- **Setup checklist:** none. The form works with the defaults, and the settings page warns while the default declaration is in use.
- **⌘K** (`features/sales/sales-commands.tsx`, kept lazy): "Send application form" (opens the send sheet) and "Go to Applications". No APP search this slice.

---

## 8. Web

**Routes** (`apps/web/src/routes/_app/_shell/`), each with `codeSplitGroupings [['loader','component']]` and a hand-written search parser in its own chunk:
- **`sales/applications.{-$applicationId}.tsx`:** list at `/sales/applications`, review at `/sales/applications/<id>`. Search: `chip`, `q`, `project`, `sort`, `dir`, `page`, `sheet=send|decline`, `unit`, `type`, `plan`. It follows the company switcher (not `orgWide`). **The Send sheet lives here.** Buyers, the unit sheet's ⋯ and ⌘K navigate to it with `sheet=send&project=…&unit=…`, and `useOverlayHistory` returns them on close.
- **`settings/application-form.tsx`:** a new section in `features/settings/sections.ts` (`key: 'application-form'`, label "Application form", after *Sales*). Its `can` is Sales view plus `sales.applications`. Search `company=`.
- **No public route in the SPA.** `/apply/<token>` belongs to the API. **`apps/web/src/apply/`** holds the page's script: `main.ts`, `steps.ts`, `validate.ts`, `photo.ts` and `submit.ts`, plus tests. `vite.apply.config.ts` builds it to `dist/apply.js` as one ES file. It imports only `lib/upload/prepare-photo.ts`, `jpeg-clean.ts` and `resize-photo.ts`, plus pure shared files by path (`packages/shared/src/sales/kyc.ts`, `applications.ts`, the phone helpers). **Never zod or React.** `scripts/bundle-check.mjs` fails the build over 12 KB gzip or if zod appears.

**Screens:**

| Screen | Board | Build from |
|---|---|---|
| Send application form sheet | – (`pattern`; SCREENS row 153) | `SheetFrame`, full screen on phones: Project (`NativeSelect`, remembered), "Their name (optional)", "Their phone (optional)" (slice 2's `phone-field.tsx`), "Interested in (optional)" (sellable units and types of the project), "Plan (optional)", the line "The link works once and expires in 14 days.", sticky **Create link**. Then the link with **Share** (`navigator.share` on phones), **Copy link**, **Print form** (`blankPdf` through `lib/pdf-share.ts`), and the toast. A warning while the company uses the default declaration, with **Set it up** for Documents editors. |
| Public application form | – (row 154; design `application-form.md` from the ui-designer) | API HTML (§9). |
| Applications list | – (`pattern`, row 155) | A tab strip "Buyers · Applications" shared with the Buyers page (`features/sales/buyers/buyers-tabs.tsx`); `PageHeader` with **Send application form**; `FilterChips` To review · Sent · Accepted · Declined · Expired; `SearchField`; `DataTable` Applicant · Project · Interest · Sent · Status; cards on phones; 50 a page; the empty and filtered copy from the spec. Erased rows read "Details erased 9 Mar 2027". |
| Application review | AddLead (duplicate panel only), approved | Header "APP-0031 · Adaeze Okonkwo · submitted 9 Dec 2026, 21:14". Cards: About you; ID (masked "Passport •••••3921 · expires 3 Mar 2030", scan tile **View** through `scanLink`, reused from `features/sales/kyc/kyc-file-tile.tsx`; "Ask someone who handles KYC to see the ID." without Compliance view); Work and funds; Public office; More about you; Interest; Declaration (the text it was answered under, collapsed). The duplicate panel reuses `duplicate-panel.tsx` (**Use {name}**, **Open {name}**, **Accept anyway** → Why?), and an ID match shows "This ID is already on Chidi Eze's KYC." with only **Use Chidi Eze** and **Decline**. Sticky **Accept** / **Decline**. |
| Decline dialog | – | Reason (radio), note (required for Other), **Decline application**. |
| Accept done panel | – | "Adaeze Okonkwo is a buyer. KYC is waiting for verification." **Open buyer** · **Reserve A-14** / **Start subscription** (only when `sellable`). |
| Application form settings | – (`pattern`, row 156) | Company picker at the top; "Optional questions" as five switches; Intro (counter 600); Declaration (counter 3,000, placeholder "for your lawyers to replace", "Default wording" badge); the fixed-KYC note; **Preview** (sandboxed `srcdoc` iframe from `preview`, debounced 400 ms, lazy) and **Preview PDF**; **Save form**; read-only without Documents edit in that company; `UnsavedChangesDialog`. |
| "From their application" card | BuyerProfile (card style), approved | On the buyer page (`features/contacts/contact-cards.tsx` buyer section): answers, joint applicant marked "For information only", interest, "Declared by Adaeze Okonkwo on 9 Dec 2026", **APP-0031**. Lazy, only when `forBuyer` has items. |
| Blank application form PDF | – (row 297) | §9. |

- **Reused:** `PageHeader`, `FilterChips`, `SearchField`, `DataTable`, `StatusBadge`, `EmptyState`, `ConfirmDialog`, `UnsavedChangesDialog`, `NativeSelect`, `SheetFrame`, `useOverlayHistory`, `lib/pdf-share.ts`, `lib/connection.ts`, slice 2's `phone-field.tsx`, `country-field.tsx`, `duplicate-panel.tsx`, `use-duplicate-check.ts`, `kyc-file-tile.tsx`, `kyc-words.ts` (ID masks and labels), `features/shell/home-queue.tsx`, and the unit sheet's `unit-actions-bar.tsx` (⋯ → **Send application form**).
- **Status colours** (DESIGN-NOTES): Sent slate, To review amber, Accepted emerald, Declined rose, Expired and Withdrawn slate. Words are always written.
- **Budget:** the entry gains two route definitions and parsers (about 0.3 KB). The target is ≤ 198.8 KB against the 199.8 KB ceiling, and each web PR reports before and after.
  - Chunks (gzip): list ≤ 18 KB, review ≤ 22 KB, send sheet ≤ 10 KB, settings ≤ 12 KB, buyer card ≤ 4 KB, `apply.js` ≤ 12 KB.
  - `bundle-check.mjs` FORBIDDEN adds `features/sales/applications/` and `packages/shared/src/sales/applications-schema`.
- **States:** content-sized skeletons; inline **Try again**; cached reads offline with writes off; 375 px with no sideways scroll; dark mode on tokens (the public page and PDF are light by design, 0044 and 0045); axe light and dark; 44 px targets; sticky primary actions on phones.

---

## 9. PDFs and the public page

| Output | Drawn | Stored | Branding | Notes |
|---|---|---|---|---|
| Public form `/apply/<token>` | on request, HTML | no | live (`brandFor` the project's company) | one column, light only, system fonts, ≤ 30 KB HTML gzip + `apply.js` |
| Thank-you and used-link pages | on request | no | the thank-you is branded; dead links are neutral | no personal data except the first name in the thank-you |
| Blank form PDF | on request | no | live | `PDF_RENDER_SLOTS` (2 at once) |
| Form preview | on request, HTML | no | the draft | sandboxed iframe, specimen values |

- **The page** (`public/application-html.ts`, sharing band, CSS variables and `colour()` with `price-sheet-html.ts` through an extracted `public/page-frame.ts`):
  - Band with logo or wordmark (0045: only the developer's brand), "{Company} · Application to buy", intro, and "Have your ID ready. This takes about 5 minutes."
  - Seven `<fieldset>` steps in order, with country and phone code `<select>`s.
  - File inputs `accept="image/jpeg,application/pdf"` with `capture` left off, so phones offer both camera and files.
  - The ID number field has `autocomplete="off"` and `inputmode` by type.
  - The honeypot, the declaration with its tick and typed name, and **Submit application**.
  - **Without JS:** all steps on one page. Errors are re-rendered beside each field, the values kept **except the ID number and the files** ("Type your ID number again and add the photo again. We don't keep them until you submit.").
  - **With `apply.js`:**
    - one step at a time with "Step 2 of 7", **Back** and **Next**, validation on blur and on Next, using the same pure functions as the server;
    - photos re-encoded with `preparePhotoFile(file, ID_PHOTO_SIZE)` and swapped into the input (`DataTransfer`);
    - the PDF and size checks done before upload;
    - submit by XHR with progress ("Sending… 64%"), keeping input on failure, with **Try again**;
    - the prefill fetched from `/prefill`;
    - the source-of-funds step shown or hidden as the interest changes;
    - nothing written to storage of any kind.
- **The blank PDF** (`documents/pdf/application-form.tsx`):
  - A4, 15 mm margins, Inter, the branded `Letterhead`.
  - Intro, then every field of the online form as labelled writing lines, including the company's optional questions.
  - The ID number as 11 boxes for a NIN with a longer row for passport and licence, plus ID type tick boxes.
  - The interest lines, the declaration text, signature and date lines.
  - Footer with the company name, RC and "Page n of N". No personal data, no link.
  - **Every text of 12 pt or more sets its own `lineHeight`** (commit 8fe9013).
  - Section headings use `minPresenceAhead` so they stay with their first lines.

---

## 10. Seed (golden thread): `apps/api/src/db/seed-applications.ts` (+ `-data.ts`, test)

Seeded through the real services with `now` passed, after `seed-subscriptions.ts`:
- **Options:** Victoria Gardens Dev. Ltd asks next of kin and how they heard about us, with a specimen intro and declaration.
- **Emeka Obi:** submitted for review on Victoria Gardens Phase 2, interested in C-07 with the 12-month plan. A NIN is sealed, and a specimen ID photo (`sample-files.ts`, marked "SPECIMEN") is put to `review/`.
- **One sent and unopened**, for "Tolu Adebayo".
- **One expired:** sent 20 days ago and moved by the sweep.
- **Token printing:** the seed prints the sent link's token to the console for the demo, never stored in plain.
- **`seed-applications.test.ts`:**
  - statuses are right;
  - Emeka's details hold no plain ID;
  - the review file has a `review/` key;
  - the Home queue shows Emeka;
  - running the seed again changes nothing.

---

## 11. File-by-file change list

**PR 1 · Applications API: tables, send, options, list, decline, blank PDF (backend)**
- **Shared:** `sales/applications.ts`, `applications-schema.ts`, `application-form-schema.ts` (+ tests); `sales/contract.ts`; `features/catalog.ts`; `files/purposes.ts`; `common/errors.ts`; `audit/actions.ts`, `audit/sales-labels.ts`.
- **API:**
  - schema: `db/schema/applications.ts`, `files.ts`, `index.ts`; `drizzle/0065_applications.sql`, `0066_applications_guards.sql`; `lib/counters.ts`, `lib/errors.ts` (guard names);
  - services: `modules/sales/applications/application-access.ts`, `send.service.ts`, `form-options.service.ts`, `review-read.ts` (list and get without matches), `decline.ts`, `blank-pdf.ts`, `preview.ts` (with a stub renderer until PR 2), `applications.router.ts`; `sales.router.ts`; `settle.ts` (expiry); `sales-home.service.ts` (queue);
  - files: `modules/files/files.records.ts` (`releaseReviewFiles`), `sweep.ts`, `storage/driver.ts`;
  - PDF: `documents/pdf/application-form.tsx`;
  - wiring: `router.ts`; `platform/usage.ts` (`FEATURE_RECORD_COUNTERS`).
- **Tests:** `applications.service.test.ts`, `applications.guards.test.ts`, `form-options.service.test.ts`, `blank-pdf.test.ts`, `files` layout and guard tests, `test/isolation.test.ts`, `permissions-matrix.test.ts`, `procedure-guard.test.ts`, `module-boundaries.test.ts`.
- **Seed:** `seed-applications.ts` (sent and expired only; the submitted one arrives in PR 2).

**PR 2 · The public form and submit (backend, plus frontend for `apply.js`)**
- **API:**
  - `public/application.routes.ts`, `public/application-html.ts`, `public/page-frame.ts` (extracted; `price-sheet-html.ts` adopts it);
  - `modules/sales/applications/public-model.ts`, `submit.ts`, `refusals.ts`;
  - `modules/files/jpeg-clean.ts` (+ test), `files.records.ts` (`putForReview`);
  - `pii/application-ids.ts` (seal; + test);
  - `email/templates/application-link-locked.ts`;
  - `app.ts` (mount, `loggedPath`);
  - `public/application.routes.test.ts`, `submit.test.ts`, `refusals.test.ts`, `submit.concurrency.test.ts`.
- **Web:** `apps/web/src/apply/*` (+ tests), `vite.apply.config.ts`, `vite.config.ts` (`/apply/` proxy, `/apply.js` dev mapping), `package.json` build script, `scripts/bundle-check.mjs`.
- **Seed:** Emeka's submission.
- **Docs:** decision 0046 marked built; RUNBOOK (proxy routes, `apply.js` caching).

**PR 3 · Review, accept and erasure API (backend)**
- **API:**
  - `modules/sales/applications/review-read.ts` (matches, `scanLink`), `accept.ts`, `for-buyer.ts`, `erase.ts`;
  - `kyc.service.ts` (`saveKycCore`), `buyers.service.ts` (cores);
  - `pii/application-ids.ts` (`resealForContact`), `pii/rotation.ts`;
  - `files.records.ts` (`keepReviewCopy`);
  - `settle.ts` (erasure);
  - tests `accept.test.ts`, `erase.test.ts`, `accept.concurrency.test.ts`;
  - `kyc.redaction.test.ts` (planted number through submit and accept), `pii` rotation test, the existing `kyc.service.test.ts` and `buyers.service.test.ts` kept green.
- **Docs:** decision 0047 marked built; RUNBOOK (`review/` prefix credentials, erasure in `sales sweep`).

**PR 4 · Send, list and settings web (frontend)**
- `routes/_app/_shell/sales/applications.{-$applicationId}.tsx` (list part);
- `features/sales/applications/` (`applications-search.ts`, `applications-queries.ts`, list, cards, toolbar, states, `send-sheet.tsx`, `send-values.ts`, words, fixture, tests);
- `features/sales/buyers/buyers-tabs.tsx`, `buyers-page.tsx`;
- `routes/_app/_shell/settings/application-form.tsx`, `features/sales/application-form/*` (page, fields, preview frame, words, tests), `features/settings/sections.ts`;
- unit sheet ⋯, `sales-commands.tsx`;
- `bundle-check.mjs`;
- e2e `sales/application-form.spec.ts` (send and settings parts).

**PR 5 · Review and accept web, Home and buyer page (frontend)**
- `features/sales/applications/review/*` (page, cards, duplicate panel wiring, decline dialog, done panel, tests);
- `features/contacts/` buyer card `application-card.tsx`;
- `features/sales/home/sales-queue.tsx`, `sales-home-words.ts`;
- e2e `sales/application-form.spec.ts` (the whole of J-SAL-11, including the public page), `sales/accessibility.spec.ts`.

---

## 12. Tests

**Shared:**
- `applicationSofRequired`: rule unverified gives always; verified with a unit below gives no; at the threshold gives yes; a type uses its highest price; no unit gives yes.
- `firstName`.
- `applicationSubmission`: NIN 9 digits gives "NIN has 11 digits. This one has 9." without echoing the number; an expired passport; a company without an RC number; the joint applicant only when asked.
- Answers v1 round-trip.

**Services (real Postgres, `withRollback`):**
- **Send:** row, number, 14-day expiry; interest must be sellable on that project; the 501st open link is refused; Send again withdraws the old one (`replaced`) and makes a new number; withdraw; a closed project is refused.
- **Options:** save and version; stale; Documents edit in another company gives NOT_FOUND or FORBIDDEN; a snapshot taken at first open survives a later change; KYC can't be switched off (no such field).
- **Submit:**
  - one transaction: the application `submitted`, details sealed (ciphertext opens only with the application's additional data), hash equal to a `buyer_kyc` hash for the same number, files under `review/` with no uploader, the audit without values;
  - a JPEG with Exif GPS is stored without it;
  - a PNG renamed `.jpg` is refused by content;
  - 11 MB is refused;
  - a third file part is refused;
  - an expired, withdrawn, used or feature-off link gives the used-link page with nothing stored.
- **Two submits at once on one link:** one row; the loser's objects are deleted from `review/`.
- **Abuse:** the 6th submit in a minute from one IP gives 429 **before any query** (spy on the db); the honeypot stores nothing and the link stays `sent`; the 10th refused submit locks the link and emails the sender after commit. An API test proves none of these stores anything beyond the counter (row counts on details and files, bucket listing).
- **Review and accept:**
  - matches on phone, email and RC show for Sales view; the ID match only with Compliance view;
  - **Accept new:** contact with role `buyer`, KYC `pending` with the scan as a kept `kyc_document` (new row, uploaded by the accepter), `makerUserIds` includes the accepter, who then can't verify; the application `accepted`; details' ID columns cleared; review files `deleting`; no unit reserved and no price touched (unit and price rows unchanged);
  - an ID on another individual's KYC refuses `new` with the copy;
  - **Use existing:** fills only blanks; a verified KYC whose details change goes back to `pending`; a flag stays;
  - an archived buyer is refused;
  - accept versus decline at once: one wins, the other gets `stale`;
  - accept without Compliance edit gives FORBIDDEN.
- **Erase:** declined 89 days ago is kept; 90 days is erased (details row gone, prefill null, files released, then `files sweep` removes the objects); status, dates, reason and reviewer are kept; running it again does nothing.
- **Rotation:** `rotate-data-key` re-seals a waiting application, and the duplicate check still matches afterwards.

**Guards (`applications.guards.test.ts`, files):** every trigger and check in §3, including that a `kept/` file still can't be deleted and that a `review/` file can be, only in `deleting`.

**Planted number (`kyc.redaction.test.ts`, extended):** plant a NIN in a submit, then search every audit row, captured log line, error body (including no-JS and JSON refusals), thank-you HTML and JSON, the lock email, `list`, `get`, `forBuyer` and the audit CSV.

**Public route:**
- headers on 200, 404 and 429; no `Set-Cookie`;
- CSP allows only `'self'` scripts;
- `/prefill` isn't in the HTML;
- the request log shows `/apply/<redacted>`;
- a guessed token and another organization's token give the same 404 after the same limiter;
- a cross-origin `Origin` on POST gives 403;
- a 22 MB body gives 413 before parsing.

**Cross-cutting:**
- `isolation.test.ts` adds every id-taking procedure (application ids, `entityId` for options, `contactId` for `forBuyer`, a foreign `unitId` or `planTemplateId` in `send`, a foreign `contactId` in accept);
- `permissions-matrix.test.ts`: nine roles plus a company-limited and a project-limited member;
- feature off: every procedure gives NOT_FOUND, `/apply/…` the used-link page, and the Home queue, tab, section and ⌘K entries are absent;
- `module-boundaries.test.ts`: Sales reaches files only through `files.records`, and plaintext lives only in `pii/`;
- `EXPLAIN ANALYZE` of the list and the Home queue on 5,000 applications, p95 ≤ 200 ms.

**Web unit:**
- search parsers; send sheet values and states;
- settings switches, counters, the default-wording badge;
- review cards per `can` and Compliance view;
- decline note rule; done panel per `sellable`;
- queue words;
- `apply/`: step navigation, validation matching the server's messages, photo swap (mock encode), XHR progress and retry keeping input, no `localStorage` or `sessionStorage` writes (spy).

**e2e (desktop and 375 px; axe light and dark; the tester and ui-designer click every button):**
- `sales/application-form.spec.ts` (J-SAL-11):
  - send in 3 taps, Copy link;
  - open the link in a context with no cookies, check meta robots, no prefill in the page source;
  - fill on 375 px with a photo, submit, see the thank-you; the link again gives the used-link page;
  - Home item → Review → Accept → done panel → Open buyer shows "From their application";
  - a second account verifies;
  - Decline with Other and a note;
  - the same flow with JavaScript disabled (`javaScriptEnabled: false`), including a server field error that keeps input;
  - settings: turn on Next of kin, preview, save; a new link asks it;
  - Print form downloads a PDF.

---

## 13. Docs in the same PRs

- **Decisions:** 0046 and 0047 (text below) with README rows. Marked built by PR 2 and PR 3. 0044, 0025 and 0041 get a line pointing to their amendments.
- **DOMAIN.md:**
  - Buyer application: the state machine above, the 10-refusal lock, Send again, "answered under" snapshot, the 90-day erasure and what stays;
  - Application form options: the default declaration;
  - new term **Held for review** (file): an upload from outside the organization kept where it can be erased until it's accepted or erased.
- **SCREENS.md:** rows 153–156 and 297 → `built (slice 4)`; row 154 notes "API-rendered (0046), design `application-form.md`". **CHANGES.md:** a type chosen in the interest step counts at its highest price for source of funds; no APP search in ⌘K; prefill only through the script; Application form is its own settings section; no "Opened" signal shown (link previews open links).
- **Journeys:** `04-sales.md` J-SAL-11 → `built (slice 4)` with its test; golden thread checked against the seed (Emeka).
- **Help:** `docs/help/sales/send-an-application-form.md`, `review-an-application.md`, `set-up-your-application-form.md`; index.
- **CHANGELOG.md:** "Sales (early access): send buyers a branded application form that collects their details and KYC, review and accept it as a buyer with KYC pending, or print a blank form for walk-ins."
- **ARCHITECTURE.md:** `public/application.routes.ts`, `apps/web/src/apply/` and its build, the `review/` prefix. **RUNBOOK:** `/apply/*` → API and `/apply.js` → web host; `review/` delete rights for the API and sweep credentials (R2 bucket lock stays on `kept/` only); erasure in `sales sweep`.

### Decision 0046 (full text)

```markdown
# 0046 · The application form is an API page that works without JavaScript, improved by one small script

- **Date:** 2026-12-14
- **Status:** proposed (Sales slice 4 plan, question 1); amends 0044 for this page only

## Context
The buyer application form (Sales slice 4) is the second public page. Unlike the price sheet it
takes input: seven steps, an ID number, and a photo of the ID that must lose its camera metadata
before it is stored. It must work on a phone at 375 px over 3G, keep nothing in the browser, set
no cookies, and never be indexed. 0044 serves public pages from the API as HTML with no
JavaScript; re-encoding a photo on the phone and validating as people type need a script. Many
Nigerian phones still browse with Opera Mini, which runs little or no page JavaScript.

## Decision
- The form is served by the API under `/apply/<token>` with 0044's rules (hash lookup, limits
  before the database, the same headers, no cookies, identical dead-link pages), mounted before
  Better Auth.
- It is a real HTML form that works with no JavaScript: one page of sections, submitted as
  `multipart/form-data` to the same address; the server validates with the shared schema and
  re-renders errors, keeping everything but the ID number and the files.
- One script, `/apply.js`, is built by the web app (`vite.apply.config.ts`, like `sw.js`) from
  plain TypeScript: steps, validation on blur with the same pure functions as the server,
  re-encoding photos with the existing `prepare-photo.ts`, upload progress and retry. At most
  12 KB gzip; no React, no zod; allowed by `script-src 'self'` only.
- The server never trusts the script: it sniffs every file, strips JPEG metadata itself, and
  validates every field again.
- Personal prefill (name, phone) is fetched by the script and never placed in the HTML, so link
  previews (WhatsApp, Facebook) never receive it.

## Consequences
- The form works for everyone; the script only makes it nicer. Home's budget is untouched.
- A second public renderer beside the price sheet; both share `public/page-frame.ts`.
- File bytes travel through the API in the submit (up to 2 × 10 MB), not straight to the bucket
  as 0025 does for members: a body limit, a 4-submit semaphore and the rate limits bound memory.
- The reverse proxy routes `/apply/*` to the API and serves `/apply.js` from the web host.
- Any future public form (the buyer portal's forms excepted) follows this pattern.

## Alternatives considered
- A public route in the SPA with public oRPC procedures (as invitations): loads ~190 KB and the
  service worker on 3G, puts the session-aware app in front of strangers, and widens the public
  procedure list.
- Zero JavaScript (0044 as is): no on-phone photo re-encoding, no validation until submit, and a
  10-step round trip per error.
- Direct multipart uploads to the bucket from the public page: needs token-gated signing
  procedures and still needs JavaScript; the files are small once re-encoded.
```

### Decision 0047 (full text)

```markdown
# 0047 · Application files are held for review where they can be erased; the ID number is re-sealed on Accept

- **Date:** 2026-12-14
- **Status:** proposed (Sales slice 4 plan, question 1); amends 0025 and 0041

## Context
A prospect's ID scan and CAC certificate arrive with no signed-in uploader, and a declined
application's files must be erased after 90 days (owner question 18). Under 0025 a file a record
holds lives under `kept/`, which nothing may delete (guards, driver, R2 bucket lock). Under 0041
an ID number is sealed with additional data naming its contact, which a prospect doesn't have yet,
and the plaintext is opened only by key rotation.

## Decision
- **Held for review:** a new key prefix `review/org/{organizationId}/{fileId}` for files a record
  holds pending a decision. Only purpose `application_document` uses it; the server writes it
  directly (sniffed, JPEG metadata stripped), with no uploader. These files are attached (served
  by 5-minute links like any other) but deletable: released files go `deleting` and `files sweep`
  removes object and row. The API's and the sweep's credentials may delete under `review/`; the
  bucket lock stays on `kept/` only.
- **On Accept** the file is copied to `kept/` as a new `kyc_document`, uploaded by the person who
  accepted, and the review copy is released. On erasure it is released.
- **ID numbers on applications** are sealed with `sealed-values` (additional data names the
  application and the field) and hashed with the same keyed hash as KYC, so the duplicate check
  compares them directly. On Accept, `pii/application-ids.ts#resealForContact` opens the number
  and seals it for the buyer's contact in one function; the plaintext never leaves `pii/`, is
  never returned, logged or stored elsewhere, and the application's copy is cleared in the same
  transaction. Key rotation covers waiting applications.

## Consequences
- Declined applications can be erased as the owner decided; kept files stay undeletable.
- One more place holds sealed ID numbers until review; rotation and the planted-number test cover it.
- `files` allows a null uploader for this purpose only, and its key-layout check gains one branch.
- Files from outside the organization are not malware-scanned yet (0025); see the slice 4 plan,
  question 3.

## Alternatives considered
- Keep application files under `incoming/` with a hold flag: muddles "incoming" (the sweep's
  domain) and needs a second link path for unattached files.
- Attach them under `kept/` and never erase: breaks owner question 18 and the NDPA's minimisation.
- Ask the prospect for nothing sealed and have staff retype the number on Accept: defeats the form.
- Seal for a placeholder contact id at submit: the additional data would lie, and Use existing
  picks a different contact anyway.
```

---

## 14. Risks and security review points

1. **The public form takes files and ID numbers from strangers.** It's the largest attack surface so far. The mitigations are content sniffing, two types, 10 MB, two files, server-side metadata stripping, `review/` objects served only by 5-minute attachment links, no malware scan yet (question 3), limits checked before the database, a body limit, the submit semaphore and the honeypot.
2. **Shared IPs:** Nigerian mobile carriers put many people behind one IP (CGNAT), so 20 views and 5 submits a minute per IP could catch two real prospects at once. The limits are product configuration; watch 429s in the pilot.
3. **The limiter is in memory per instance** (as in slice 3). It must move to shared storage before a second API instance.
4. **Plaintext ID in memory on Accept** (decision 0047): it's confined to `pii/`, covered by the boundary test and the planted-number test.
5. **No-JS photos keep their orientation only in pixels:** stripping Exif drops the rotation flag, so a photo may show sideways to the reviewer. The script path re-encodes upright. Accepted.
6. **Orphan objects:** a crash between the bucket put and the commit leaves an unreferenced `review/` object. A lost race or a failed transaction deletes its own. Nothing removes the rest yet: the storage driver has no listing (follow-up below; RUNBOOK §14). Nothing serves an orphan, so the risk is a few MB, not exposure (0025's accepted risk).
7. **Link previews:** WhatsApp fetches the link. That costs views and takes the options snapshot early, which is harmless, and personal prefill is never in the HTML. No "Opened" signal is shown, because it would be wrong.
8. **The KYC core refactor** touches slice 2's most-tested function. All slice 2 KYC tests must stay green unchanged.
9. **Two renderers** (HTML and PDF) of the form must list the same fields. A test compares the field keys of both against `applicationSubmission`.
10. **Rate of refused submits for honest no-JS users:** 10 server-side errors lock the link (spec). The no-JS page shows every error at once to keep round trips few.
11. **Home budget:** +0.3 KB estimated.

**Security review** (PR 2 and PR 3 before merge; the full audit before `sales.applications` leaves `internal`):
- token entropy, shape check and hash-only storage;
- limits before reads; identical dead pages; headers and CSP (`script-src 'self'` only); no cookies; no-referrer; the Origin check on POST; body limit; semaphore; request-log redaction; the proxy routes;
- the honeypot and refusal lock; the 500-link cap;
- multipart parsing and sniffing; JPEG stripping and re-check; the PDF policy (question 2);
- `review/` credentials and the R2 lock scope;
- sealing, additional data, re-seal on Accept, rotation coverage, the planted-number test;
- the prefill endpoint;
- Accept's permission pair and `buyerScope`;
- the erasure job and its audit;
- the `apply.js` supply chain (built from repo code only, no third-party CAPTCHA).

**No payments or finance work** in this slice.

---

## 15. Size and split

About **16 developer-days** in five stacked PRs behind `sales.applications` (`internal`).

| # | PR (branch) | Built by | Depends on | Size | Reviews |
|---|---|---|---|---|---|
| 1 | Applications API: tables, send, options, list, decline, blank PDF (`feat/sales-applications-api`), `0065–0066` | **backend** | `main` | ~3 days | reviewer; **security** (files layout and guards) |
| 2 | Public form and submit (`feat/sales-applications-public`), decision 0046 | **backend** + **frontend** (`apps/web/src/apply/`) | PR 1 | ~4 days | reviewer, **security**, ui-designer (page against `application-form.md`) |
| 3 | Review, accept, erasure API (`feat/sales-applications-review-api`), decision 0047 | **backend** | PR 2 | ~3 days | reviewer, **security** (ID handling) |
| 4 | Send, list and settings web (`feat/sales-applications-web`) | **frontend** | PR 1 (shared commit) | ~3 days | reviewer, ui-designer |
| 5 | Review and accept web, Home, buyer card, full e2e (`feat/sales-applications-review-web`) | **frontend** | PR 3, PR 4 | ~3 days | reviewer, ui-designer |

- **Parallelism:** each API PR lands its shared commit (schemas, contract, pure helpers) first. PR 4 starts on PR 1's fixtures the same day; the ui-designer drafts `application-form.md` during PR 1; PR 2's `apply/` script and PR 3 can run side by side once PR 2's API part is up.
- **payments / finance:** none.
- **Release hold:** `sales.applications` stays `internal` until all five have merged, the security audit is done, and questions 3 and 4 are settled.
- **Follow-ups (not planned):** a malware scan service (question 3); APP search in ⌘K; e-KYC (NIMC) on Accept; a shared rate limiter; reading paper forms (AI add-on); a `list` method on the storage driver and a files-sweep step that deletes `review/` objects a day old with no `files` row (risk 6); a key-rotation test that a submit during `rotateDataKey` is re-sealed, with PR 3's re-seal of application details. From PR 3's reviews: a buyer's data export and erasure that covers accepted applications' third-party details (next of kin, joint applicant), once counsel answers on retention under the MLPPA; and whether the 90-day sweep should hold a PEP or ID-matched applicant for Compliance instead of erasing them (an owner and counsel question; the owner's rule stands as built).

---

## Questions needing the owner's decision (decided 14 Dec 2026: all as recommended)

1. **Decisions 0046 and 0047.**
   - 0046: the form is an API page that works without JavaScript, with a 12 KB script for steps, on-phone photo re-encoding and progress.
   - 0047: application files are held in an erasable `review/` area until Accept copies them to kept KYC, and the ID number is re-sealed for the buyer on Accept.
   - *Recommended:* yes to both. *Why:* it works on Opera Mini and over 3G, the SPA and its service worker stay away from strangers, and it's the only way to honour the 90-day erasure without weakening the protection on kept files.
2. **ID scan as a photo only.** The spec allows "JPEG or PDF" for the ID, but slice 2 refuses PDFs for ID scans because their metadata (scanner location, author) can't be stripped. *Recommended:* the ID is a photo (JPEG, re-encoded on the phone or cleaned on the server); a company's CAC certificate may be a PDF or a photo. *Why:* the same rule as the KYC sheet, so an accepted application never holds a scan the sheet itself would refuse, and a phone photo of an ID is what nearly everyone has.
3. **Malware scanning.** Decision 0025 says scanning is required before uploads from outside the organization ship, and this slice is the first. *Recommended:* build slice 4 behind `internal` without a scanner, and make a small scan service (a ClamAV container scanning `review/` files before they can be opened, files waiting show "Checking file…") a release condition for `sales.applications`. Until then, scans open only as downloads. *Why:* it keeps the slice reviewable and keeps 0025's promise before any real prospect uploads.
4. **Privacy notice and the default declaration.** The NDPA requires telling a prospect who holds their data, why, for how long and how to reach them; the spec has no notice. *Recommended:* a fixed short notice above **Submit application** ("{Company} uses these details to check your identity and process your application. If it's declined, they're deleted after 90 days. Questions: {company email}."), plus a neutral default declaration marked "Default wording" in settings until the company's lawyers replace it. The send sheet warns while the default is in use, without blocking. *Why:* the form is lawful from day one, and prospects never see a "placeholder" text.
5. **Retention edge cases.** *Recommended:*
   - expired and withdrawn links lose the name and phone the agent typed 90 days after they end, as declined applications do;
   - an application declined as *Asked us to stop* is erased at once, not after 90 days;
   - a submitted application nobody reviews is never decided automatically, but Home's item turns rose after 14 days.
   - **Owner, 14 Dec 2026 (after the PR 1 security review):** a submission left unreviewed for **90 days** after it was submitted is erased by PR 3's erasure job exactly as a declined one is (personal data, ID number and files gone; status, dates and reference kept, with the reason *Not reviewed in time*). It is not accepted or declined by the timer. Home's item still turns rose after 14 days. *Why:* otherwise ID data waiting for a review is kept without limit (NDPA).

   *Why:* it's question 18's NDPA reasoning applied to the remaining personal data, it honours an explicit request to stop, and no business decision is made by a timer.
