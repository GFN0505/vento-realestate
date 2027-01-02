import { z } from 'zod'

/** Every action written to the audit trail. Text in the database, so new bricks append here. */
export const AUDIT_ACTIONS = [
  'organization.created',
  'organization.updated',
  'entity.created',
  'entity.updated',
  'entity.archived',
  'entity.restored',
  'role.created',
  'role.updated',
  'role.deleted',
  'invitation.sent',
  'invitation.resent',
  'invitation.withdrawn',
  'invitation.accepted',
  'invitation.declined',
  'member.access_changed',
  'member.removed',
  'two_step.enabled',
  'two_step.disabled',
  'two_step.reset',
  'two_step.backup_codes_regenerated',
  'two_step.backup_code_used',
  'account.password_changed',
  'account.password_reset',
  'auth.signed_in',
  'auth.sign_in_failed',
  'auth.two_step_failed',
  'auth.locked_out',
  /** A correct password or passkey at the other surface's sign-in (decision 0067): refused. */
  'auth.wrong_surface',
  'session.revoked',
  'session.revoked_others',
  'session.revoked_by_removal',
  'passkey.added',
  'passkey.renamed',
  'passkey.removed',
  /** A passkey signed with a counter that went backwards: it may have been copied. */
  'passkey.suspected_clone',
  'account.name_changed',
  // Written by Vento Real Estate's platform operations (feature flags and plans), actor "Vento Real Estate".
  'plan.assigned',
  'plan.trial_started',
  'plan.trial_ended',
  'plan.trial_cancelled',
  'plan.add_on_added',
  'plan.add_on_removed',
  'plan.feature_overridden',
  'plan.limit_overridden',
  'plan.override_cleared',
  'release.group_changed',
  'release.override_set',
  'release.override_cleared',
  /** Organization trail: "Vento changed your AI budget to ₦250,000 a month". */
  'plan.add_on_changed',
  /** The person's own account trail: they opened the Vento console (with the proof used). */
  'console.opened',
  // Approvals and audit (brick 4). Approval events carry `metadata.module` and `metadata.entityId`.
  'approval.requested',
  'approval.step_approved',
  'approval.approved',
  'approval.rejected',
  'approval.cancelled',
  'approval.expired',
  'approval_rule.created',
  'approval_rule.updated',
  'approval_rule.deleted',
  'audit.exported',
  // Land & title (slice 1). Every event targets the parcel; metadata carries entityId,
  // stageType, documentType, documentId, versionId and versionNo where they apply.
  'land.parcel.created',
  'land.parcel.updated',
  'land.parcel.archived',
  'land.parcel.restored',
  /** `metadata.status`; `metadata.fromAdd` for a stage granted by a document on Add parcel; `metadata.undo`. */
  'land.title_stage.updated',
  /** `metadata.added`, `metadata.removed`: stage types. */
  'land.title_stages.changed',
  'land.document.uploaded',
  /** `metadata.reason`. */
  'land.document.removed',
  /** Undo of a remove. */
  'land.document.restored',
  /** A signed link was issued (decision 0025): `metadata.disposition`, never the link itself. */
  'land.document.link_issued',
  // Land & title (slice 2). Target the parcel too; metadata adds encumbranceId, encumbranceType
  // and blocksSales. The engine's approval.* events for clearing target the encumbrance.
  'land.encumbrance.recorded',
  /** Before and after of the details changed. */
  'land.encumbrance.updated',
  /** `metadata.approvedBy` and `approvalRequestId` (approvalMetadata). */
  'land.encumbrance.cleared',
  // Land & title (slice 3). Target the parcel; before and after hold the full beacons (the
  // boundary's history). metadata: beaconCount, areaSqm, systemLabel, replaced, fromAdd, and
  // wasBeaconCount and wasAreaSqm on a replacement.
  'land.boundary.set',
  /** Before only. */
  'land.boundary.removed',
  // Projects & site (slice 1). Every event targets the project (one index for Activity);
  // metadata carries entityId, and phase, phaseId, milestoneId and milestoneName where they apply.
  'projects.project.created',
  /** Before and after per field; areas as names; a company move as metadata fromEntityId. */
  'projects.project.updated',
  /** `metadata.status`, `metadata.fromStatus`, `metadata.back`. */
  'projects.project.status_changed',
  'projects.project.archived',
  'projects.project.restored',
  /** `metadata.parcelId`, `metadata.parcelReference`; the parcel is named when read. */
  'projects.project.parcel_linked',
  'projects.project.parcel_unlinked',
  /** `metadata.added`, `metadata.removed`: phase labels; before and after the phase list. */
  'projects.phases.changed',
  /** One per phase changed: before and after `{ percent, actualStartOn, actualEndOn }`; `metadata.saveId`, `planVersion`, `undo`. */
  'projects.progress.updated',
  'projects.milestone.created',
  'projects.milestone.updated',
  'projects.milestone.removed',
  /** `metadata.evidenceCount`, `saveId`, `planVersion`. */
  'projects.milestone.done',
  /** Undo (`metadata.undo`) or Reopen (`metadata.reason`). */
  'projects.milestone.undone',
  /**
   * A signed link to milestone evidence or site photos (decision 0025): audit log only, never
   * Activity. Site photos: `metadata.purpose` 'site_photo' and `count`, one event per batch.
   */
  'projects.file.link_issued',
  // Projects & site (slice 2). Entries target the entry (`diary_entry`), issues the issue
  // (`project_issue`), so neither reaches the project's Activity; metadata carries projectId,
  // entityId and clientId. Coordinates and work text live in after, never in logs.
  /** `metadata.queued`, `photoCount`. */
  'projects.diary.created',
  /** Before and after per field changed; `metadata.addedPhotos`. */
  'projects.diary.updated',
  'projects.diary.archived',
  'projects.diary.restored',
  /** `metadata.photoId`, `position`, `reason`. */
  'projects.diary.photo_hidden',
  'projects.diary.photo_restored',
  /** `metadata.entryId`, `issueType`. */
  'projects.issue.raised',
  'projects.issue.resolved',
  /** Undo or Reopen. */
  'projects.issue.reopened',
  // Projects & site (slice 3). Materials and rates target the material (`material`), so they stay
  // out of a project's Activity; BoQ and budget events target the project.
  /** Before and after: name, unit, group. */
  'projects.material.created',
  'projects.material.updated',
  'projects.material.archived',
  'projects.material.restored',
  /** `metadata.rateId`, `rate`, `rateOn`, `source`, `supplierName`. */
  'projects.rate.added',
  /** `metadata.rateId`, `rate`, `reason`. */
  'projects.rate.withdrawn',
  'projects.rate.restored',
  /**
   * `metadata.change`: added, edited or removed; `itemId`, `description`. Before and after per
   * field (description, unit, quantity, rate, amount, phase, material, area as words).
   */
  'projects.boq.item_changed',
  /** `metadata.trigger`: construction_started or kept_by_person; `originalTotal`. */
  'projects.budget.baselined',
  /** `metadata.jobId`, `fileName`, `items`, `materialsCreated`, `total`. */
  'projects.boq.imported',
  /** `metadata.jobId`, `fileName`, `items` (removed), `editedSince`. */
  'projects.boq.import_undone',
  /**
   * An owner superseded the original budget (decision 0038): `metadata.version` (the new one),
   * `fromTotal`, `toTotal`, `reason`; before and after `originalTotal`.
   */
  'projects.budget.superseded',
  // Projects & site (slice 4 PR 2). Vendors target the vendor (`vendor`, the contact's id), so
  // they stay out of every project's Activity.
  /** Before and after: name, kind, roles, trades, phone, email, address, RC, TIN, VAT, terms. */
  'projects.vendor.created',
  'projects.vendor.updated',
  'projects.vendor.archived',
  'projects.vendor.restored',
  /**
   * `metadata.change`: added or removed; `registrationId`, `body` (its name), `number`,
   * `expiresOn`; `reason` when removed.
   */
  'projects.vendor.registration_changed',
  // Projects & site (slice 4 PR 4). Requests and POs target the project (its Activity), with
  // `metadata.requestId` or `metadata.poId`, `reference`, `entityId`.
  /** `metadata.lines`, `estimate`, `neededBy`. */
  'projects.request.created',
  /** `metadata.reason`. */
  'projects.request.cancelled',
  /** `metadata.total`, `vendorName`, `lines`; `requestIds` when from a request. */
  'projects.po.created',
  /** A draft changed: before and after per field and line. */
  'projects.po.updated',
  /** `metadata.outcome`: approved (issued at once) or waiting; `total`. */
  'projects.po.sent',
  /** `metadata.approvedBy` or `noRule`, `ratesAdded`, `total`, `vatRate`. */
  'projects.po.approved',
  /** `metadata.reason`, `released` (committed cost let go). */
  'projects.po.closed',
  /** `metadata.reason`; `requestCancelled` when a waiting request went with it. */
  'projects.po.cancelled',
  // Projects & site (slice 4 PR 6). Goods received target the project, with `metadata.poId`,
  // `receiptId`, `reference` (GRN-0003) and `poReference`.
  /** `metadata.value`, `lines`, `queued`, `poStatus`. */
  'projects.goods.received',
  /** `metadata.reason`, `value`, `poStatus`. */
  'projects.goods.reversed',
  // Sales & CRM (slice 1). Every event's metadata carries `projectId` and `entityId`. Types and
  // runs target the project (its Activity); unit events the unit; list events the price list.
  /** `metadata.typeId`, `typeName`; before and after per field on update. */
  'sales.unit_type.created',
  'sales.unit_type.updated',
  'sales.unit_type.removed',
  /** Once per run: `metadata.count`, `first`, `last`, `blocks`, `typeNames`. */
  'sales.units.created',
  /** Before and after per field. */
  'sales.unit.updated',
  'sales.unit.released',
  'sales.unit.held_back',
  'sales.unit.archived',
  'sales.unit.restored',
  /** `metadata.priceListId`; before and after on update. */
  'sales.price_list.created',
  'sales.price_list.updated',
  'sales.price_list.deleted',
  /** Written before the engine runs or waits; `metadata.reason` when given. */
  'sales.price_list.sent',
  /** `metadata.approvedBy` or `noRule`; `effectiveFrom` before and after when it moved. */
  'sales.price_list.approved',
  /** Organization target: the discount limit before and after. */
  'sales.settings.updated',
  // Sales & CRM (slice 2). Buyer events target `{ type: 'buyer', id: contactId, label: name }`.
  // Phone, email, address and every KYC value are only ever markers (NDPA, decision 0041).
  /** `metadata.existingContact`, `rolesBefore`, `rolesAfter`; `after` per field given. */
  'sales.buyer.created',
  /** Before and after per field; personal details as "Added", "Changed" or "Removed". */
  'sales.buyer.updated',
  /** `metadata.reason`, `matchedContactIds`, `matchedOn`: never the phone or email. */
  'sales.buyer.duplicate_overridden',
  'sales.buyer.archived',
  'sales.buyer.restored',
  /** `after`: field → marker; `metadata.statusBefore`, `statusAfter`. Never a value. */
  'sales.kyc.saved',
  /** `metadata.reviewId`, `noOtherVerifier`, `note` ("Added" when one was written). */
  'sales.kyc.verified',
  'sales.kyc.flagged',
  /** A 5-minute link to a KYC document: `metadata.fileId`, `kind`. */
  'sales.file.link_issued',
  // Payments (slice 1). Payment plan templates target `{ type: 'plan_template', id, label }`.
  /** `after`: name, deposit at least, months up to, price change, projects, default. */
  'sales.plan_template.created',
  /** Before and after per field changed. */
  'sales.plan_template.updated',
  'sales.plan_template.retired',
  'sales.plan_template.restored',
  'sales.plan_template.deleted',
  /** `metadata.previousDefaultId`, `previousDefaultName` (null when there was none). */
  'sales.plan_template.default_set',
  /** On the old default when another takes it: `metadata.newDefaultId`, `newDefaultName`. */
  'sales.plan_template.default_cleared',
  // Sales slice 3: the availability and price sheet and its share link. They target the project
  // with `metadata.projectId`, `entityId`; never a unit list, a token or its address.
  /** A PDF made by staff: `metadata.units` (how many), `link` (whether a QR printed). */
  'sales.price_sheet.issued',
  /** `metadata.linkId`. */
  'sales.price_sheet_link.created',
  /** `metadata.linkId`, `reason` (`person`, `project_archived`, `company_archived`, `feature_off`). */
  'sales.price_sheet_link.turned_off',
  /** Undo within 15 minutes: `metadata.linkId`. */
  'sales.price_sheet_link.restored',
  // Sales slice 3: reserve and subscribe. Reservations target the unit ("A-14 · Victoria Gardens
  // Phase 2") with `metadata.reservationId`, `contactId`; subscriptions target
  // `{ type: 'subscription', id, label: 'SUB-0142 · A-14' }`. The buyer only ever by id: never a
  // phone, email, ID number or bank detail (NDPA).
  /** `metadata.heldUntil`; `after.note` as "Added" when one was written. */
  'sales.reservation.created',
  /** `before`/`after` heldUntil, `metadata.reason`. */
  'sales.reservation.extended',
  /** `metadata.reason`: `person`, `undo`… or `discount_not_approved` (System or the decider). */
  'sales.reservation.released',
  /** Undo of a release: `metadata.heldUntil`. */
  'sales.reservation.restored',
  /** System: the hold passed. */
  'sales.reservation.expired',
  /** Became `metadata.subscriptionId`. */
  'sales.reservation.converted',
  /** Price lines, plan, currency and rate source (`after`); `metadata.contactId`, discount basis. */
  'sales.subscription.created',
  /** `before`/`after` offer valid until, `metadata.reason`. */
  'sales.subscription.offer_extended',
  /** Deposit paid and KYC satisfied, whichever came last: `metadata.trigger` (`money`, `kyc`). */
  'sales.subscription.activated',
  'sales.subscription.completed',
  /** System: the offer ended with nothing received. */
  'sales.subscription.lapsed',
  /**
   * Slice 7: an ending with money received sent for approval. Targets the subscription;
   * `metadata.requestId`, `kind`, `reason`, `received`, `currency`, `receivedNgn`, `entityId`,
   * `projectId`. Never the note's text beyond the request itself.
   */
  'sales.subscription.end_requested',
  /**
   * Slice 7: a sale cancelled or defaulted (decision 0051). `before`/`after` status; metadata
   * `endingId`, `reason`, `endedOn`, `received`, `currency`, `unitId`, the approvers and request
   * (`approvalMetadata`), or none when it ran at once.
   */
  'sales.subscription.cancelled',
  'sales.subscription.defaulted',
  /** A discount above the limit sent for approval: `metadata.requestId`, amount in naira. */
  'sales.discount.requested',
  /** A letter of offer: `metadata.number`, `version`. */
  'sales.document.issued',
  'sales.document.emailed',
  /** `metadata.reason` (`lapsed`, `ended`). */
  'sales.document.voided',
  /**
   * Slice 6: a unit allocated by letter. Targets the subscription; `metadata.number` (AL),
   * `unitId`, `percentPaid`, `thresholdPercent`. Never an amount, name or address.
   */
  'sales.allocation.issued',
  /**
   * Slice 6 PR 4: an allocation made before Vento Real Estate, recorded by a sales register
   * import (no letter). Targets the subscription; `metadata.subscriptionId`, `unitId`,
   * `allocatedOn`, `jobId`, `source: 'import'`. Ids only.
   */
  'sales.allocation.recorded',
  /** Slice 7: the allocation ended with its sale: `metadata.reason` (the kind), `unitId`. */
  'sales.allocation.ended',
  /** Slice 6: a signed contract version: `metadata.subscriptionId`, `entityId`, `versionNo`; never the file name. */
  'sales.document.uploaded',
  /** Slice 6: a signed contract version hidden: `metadata.reason`, `versionNo`. */
  'sales.contract.removed',
  /**
   * Slice 6: a 5-minute download link to a signed contract version: `metadata.entityId`,
   * `projectId`, `versionNo` (`removed` when it was hidden). Seen with Compliance view only.
   */
  'sales.contract.link_issued',
  /** A sale found the buyer's ID expired: KYC back to pending, `metadata.reason = 'id_expired'`. */
  'sales.kyc.reopened',
  /** A project's letter terms: body length before → after, never the text. */
  'sales.letter_terms.updated',
  /**
   * Slice 7: a call with the buyer logged on a sale. Targets the subscription;
   * `metadata.outcome`, `promiseOn` (with a promise), `entityId`, `projectId`. Never the note:
   * it can hold anything the buyer said.
   */
  'sales.call.logged',
  /** Slice 7: a call's note removed (NDPA). `metadata.callId`, `entityId`, `projectId`; never the text. */
  'sales.call.note_removed',
  /**
   * Slice 7: **Send reminder**, once per send (organization target): `metadata.requestKey`,
   * `count`, `subscriptionIds`, `reminderIds`, `skipped` (ids and reasons). Ids and counts only.
   */
  'sales.reminder.sent',
  // Sales slice 4: the buyer application form. Applications target
  // `{ type: 'application', id, label: 'APP-0031 · Victoria Gardens Phase 2' }` with
  // `metadata.projectId`, `entityId`. Never the prospect's name, phone, an ID number or any
  // answer: the prefill and the applicant's details are erasable, the trail isn't (NDPA).
  /** `metadata.interest` (`unit`, `type` or null), `plan` (whether one was named), `replacesId`. */
  'sales.application.sent',
  /** Actor "Application form": `metadata.kind`, `hasInterest`, `filesCount`. */
  'sales.application.submitted',
  /** `metadata.mode` (`new`, `existing`), `contactId`. */
  'sales.application.accepted',
  /** `metadata.reason` (the code only). */
  'sales.application.declined',
  /** `metadata.reason` (`person`, `replaced`, `locked`). */
  'sales.application.withdrawn',
  /** System: 14 days passed with nothing submitted. */
  'sales.application.expired',
  /** Personal data and files erased: System after 90 days, or the decliner for *Asked us to stop*. */
  'sales.application.erased',
  /** System: the 10th refused submit locked the link. */
  'sales.application.link_locked',
  /** A company's form options: markers only ("Next of kin on", "Declaration changed"), never text. */
  'sales.application_form.updated',
  // Sales slice 5: the sales register import. Targets the project ("Parkview Residences") with
  // `metadata.jobId`, `projectId`, `entityId`, `fileName` and counts only (units, sales, buyers,
  // typesCreated): never a buyer's name, phone or email.
  'sales.import.imported',
  'sales.import.undone',
  // Payments (Sales slice 3 PR 3): schedules. They target the subscription.
  /** `metadata.version`, `rows`, `total`, `currency`. */
  'sales.schedule.created',
  /** `metadata.reason` (`lapsed`, `ended`, `rescheduled`), `rows`. */
  'sales.schedule.voided',
  /** Extend offer: `before`/`after` deposit due date. */
  'sales.schedule.deposit_moved',
  /**
   * Sales slice 8: a reschedule sent for approval. Targets the subscription; metadata
   * `requestId`, `fromVersion`, `balance`, `currency`, `amountNgn`, `fxRate`, `months`,
   * `nextDueOn`, `reason`, `entityId`, `projectId`. The **Why?** stays on the request.
   */
  'sales.schedule.reschedule_requested',
  /**
   * Sales slice 8: a reschedule approved and applied (decisions 0053 and 0054). `before`/`after`
   * version, regular instalment and end date; metadata `rescheduleId`, `months`, `firstDueOn`, `rowsVoided`,
   * `rowsAdded`, `partRows`, `carriedCharges`, `balanceBefore`, `balanceAfter`, `currency`, the
   * approvers and request (`approvalMetadata`).
   */
  'sales.schedule.rescheduled',
  // Payments slice 2: collection accounts (target the account, labelled "Wema Bank ··6789").
  'finance.collection_account.created',
  /** `before`/`after` per field; the account number only as its last four digits. */
  'finance.collection_account.updated',
  'finance.collection_account.archived',
  'finance.collection_account.restored',
  /**
   * Three ways to get paid B7 (decision 0098): a change buyers would see sent to the Owner. The
   * account itself doesn't change until `updated` (with `approvedBy`). `metadata`: entityId,
   * change (`added`, `changed`, `shown`), approvalRequestId, reason.
   */
  'finance.collection_account.change_requested',
  // Receipts (target the receipt, labelled "RCT-0031"). Never a buyer's email, phone or the
  // bank narration (it can hold a name): those stay on the receipt.
  /** `metadata`: subscriptionId, entityId, amount, currency, amountNgn, method, rows allocated. */
  'finance.receipt.recorded',
  /** Large cash held for AML review: `metadata.ruleId` (null when no rule covered the day). */
  'finance.receipt.held',
  /** `metadata.noOtherClearer` when nobody else could clear it. */
  'finance.receipt.cleared',
  /** **Record anyway** on a possible duplicate: `metadata.duplicateOfReceiptId`. */
  'finance.receipt.duplicate_overridden',
  /** The last approval: `metadata.reason`, approvers. */
  'finance.receipt.reversed',
  'finance.receipt.emailed',
  // Payments slice 4: a statement of account drawn (never stored). Targets the subscription with
  // `metadata.asAt` and `metadata.delivery` (`download` or `email`); never the buyer's details.
  'finance.statement.issued',
  // Sales slice 8: the new-schedule email after an approved reschedule didn't reach the buyer
  // (actor "System"). Same metadata as the system's issue (`asAt`, `reason: 'rescheduled'`,
  // `approvalRequestId`, `entityId`, `projectId`) plus `outcome` (`failed` or `no_email`). Its own
  // action, so it never counts towards the 3 a day or reads as an issued statement.
  'finance.statement.not_issued',
  // Payments slice 4: reminders. An automatic reminder (actor "System") targets the subscription
  // with `metadata.reminderId`, `stages`, `rows` (a count), `entityId`, `projectId`; never the
  // buyer's email or the message. Recorded with the reminder, before the email goes.
  'finance.reminder.sent',
  /** The automatic reminders switch (organization target): before → after `remindersOn`. */
  'finance.reminders.turned_on',
  'finance.reminders.turned_off',
  // Payments slice 5: refunds. Target the subscription; `metadata` holds ids, amounts, currency,
  // NGN figures and the account id only, never the buyer's details.
  /** The refund due recorded as a sale ended: received, kept, due, the terms and any change. */
  'finance.refund.due_recorded',
  /** A refund payment recorded after the bank paid: amount, currency, NGN, account id. */
  'finance.refund.payment_recorded',
  // Payments slice 3: opening positions (paid before Vento Real Estate), one per imported sale.
  // Targets the project with `metadata.jobId`, `entityId`, `count` and `totals` per currency.
  'finance.opening_position.imported',
  'finance.opening_position.undone',
  // Finance slice 2: the chart of accounts (decision 0059). `finance.chart.created` targets the
  // organization (metadata `templateVersion`, `accounts`); the rest target the account, labelled
  // "6150 Site insurance". Switches carry `metadata.entityId`; changes carry before and after.
  'finance.chart.created',
  'finance.account.created',
  'finance.account.renamed',
  'finance.account.archived',
  'finance.account.restored',
  'finance.account.switched_on',
  'finance.account.switched_off',
  // Finance slice 3: starting the books (plan §5). All target the company (`entity`, labelled
  // with its name). `books.updated` carries before and after of the start date and VAT on costs;
  // the opening balances events carry the round, line counts and NGN totals in `metadata`;
  // `books.caught_up` is by "System" with the count posted; `books.catch_up_stopped` is by
  // "System" with the record's reference and the refusal's code (PR 2), once per new stop.
  'finance.books.updated',
  // The draft's changes (one event per call): `line_set` and `line_removed` carry the account
  // code and the line's before and after (side, NGN, currency amount); `imported` the counts
  // added, replaced and skipped; `balanced` the equity line's before and after;
  // `adjustment_opened` the new round's number. Never a person's name or a memo.
  'finance.opening_balances.line_set',
  'finance.opening_balances.line_removed',
  'finance.opening_balances.imported',
  'finance.opening_balances.balanced',
  'finance.opening_balances.adjustment_opened',
  'finance.opening_balances.requested',
  'finance.opening_balances.posted',
  'finance.books.started',
  'finance.books.caught_up',
  'finance.books.catch_up_stopped',
  // Finance slice 4 (owner Q2): CSV exports of the ledger. Target the company (`entity`);
  // `metadata` carries the account id and code (ledger only), the period (`from`, `to` or
  // `asAt`, `period`) and the row count, never an amount.
  'finance.trial_balance.exported',
  'finance.account_ledger.exported',
  // Finance slice 5: manual journals (plan §5, decision 0074). Target the draft (`journal_draft`,
  // labelled with its description); metadata carries the company, line count, NGN totals and
  // the accounts (codes), never a memo. `posted` and `reversed` add the entry and its JE number
  // with the approvers; `reversal_requested` and `reversed` target the entry. A sent draft
  // coming back as a draft (its request rejected, expired, cancelled or its maker gone) has no
  // event of its own: the request's `approval.rejected` / `approval.expired` /
  // `approval.cancelled` event, written in the same transaction, records who, when and why, and
  // the draft keeps that request as `last_approval_request_id` (as opening balances do).
  'finance.journal.drafted',
  'finance.journal.draft_saved',
  'finance.journal.discarded',
  'finance.journal.requested',
  'finance.journal.posted',
  'finance.journal.reversal_requested',
  'finance.journal.reversed',
  // 0100: an intercompany account now needs the other company (by "System", metadata migration).
  'finance.account.dimension_required',
  // Finance slice 6: month locking (plan §5, decision 0075). Target the company (`entity`,
  // labelled with its name); metadata carries the lock date before and after, the span, the open
  // count, the reason and the `period_locks` row, and for a reopen its approvers. Never a buyer's
  // name, a sale number or a memo.
  'finance.period.locked',
  'finance.period.reopen_requested',
  'finance.period.reopened',
  // Finance slice 7: FX rates (decision 0077). Target the rate (`fx_rate`, labelled "CBN GBP 31 Dec
  // 2026"); metadata carries currency, date, source and rate, before and after for a correction,
  // the reason and the first record that used it for a withdrawal.
  'finance.fx_rate.added',
  'finance.fx_rate.corrected',
  'finance.fx_rate.removed',
  'finance.fx_rate.withdrawn',
  // Finance slice 7: a revaluation run (decision 0078). Target the company (`entity`); metadata
  // carries the date, kind, entry number, per-currency rate and net, and the changed count.
  'finance.revaluation.posted',
  // Finance slice 8: vendor tax details (decision 0081). Target the vendor (`vendor`, labelled with
  // its name); before and after per field, and the tax ID only as `added`, `removed` or `replaced`
  // with its form, never a number or its last 4.
  'finance.vendor_tax.updated',
  // Finance slice 8: bills (plan §5). Target the bill (`vendor_bill`, labelled "BILL-0001");
  // metadata carries the company, vendor, invoice number, dates, totals and line count, never a
  // tax ID. `updated` keeps before and after; `approved` the entry number and VAT treatment.
  'finance.bill.created',
  'finance.bill.updated',
  'finance.bill.requested',
  'finance.bill.approved',
  'finance.bill.sent_back',
  'finance.bill.voided',
  // Finance slice 8 PR 5 (decision 0082): a void of an approved bill was asked for (metadata the
  // request and the reason), and a void request ended without voiding it (rejected, expired or
  // cancelled: `ended`, `endedReason`, the rejection's comment). Target the bill.
  'finance.bill.void_requested',
  'finance.bill.void_ended',
  // Finance slice 8 PR 2: a 5-minute download link to a bill's invoice file was issued (the
  // vendor's PDF or photo). Target the bill; metadata the company, never the link.
  'finance.bill.invoice_link_issued',
  // Finance slice 9: a bill payment was recorded (plan §5). Target the bill; metadata the payment,
  // settled, WHT, bank, the account, the rule ids and any exemption, never a tax ID or its last 4.
  'finance.bill_payment.recorded',
  // Finance slice 9 PR 3 (decision 0084): a payment's reversal was asked for (metadata the
  // payment, the request and the reason), approved and posted (the reversal, its entry and the one
  // it reverses, the asker beside the approver), or ended without reversing (`ended`, the
  // rejection's comment). Target the bill, `paymentId` in the metadata, so the bill's history
  // shows them.
  'finance.bill_payment.reversal_requested',
  'finance.bill_payment.reversed',
  'finance.bill_payment.reversal_ended',
  // Finance slice 10 (plan §5; decision 0085): a month's WHT was remitted to an authority (target
  // the remittance; metadata the company, period, authority, amount, count, account, reference and
  // entry), and its credit notes issued in the same transaction (one event: count, first and last
  // numbers). Never a TIN or its last 4.
  'finance.wht.remitted',
  'finance.wht_credit_note.issued',
  // Slice 10 PR 2: a credit note emailed to its vendor (target the note; metadata the remittance,
  // the company and the vendor id, never the address), and a 5-minute link to its PDF issued
  // (metadata the remittance, the file and the disposition).
  'finance.wht_credit_note.emailed',
  'finance.wht_credit_note.link_issued',
  // Slice 10 PR 3: a period's WHT schedule exported (target the company; metadata the period,
  // authority, state and row count, never an amount or a TIN).
  'finance.wht.schedule_exported',
  // Slice 10 PR 4 (decision 0086): a remittance's reversal was asked for (target the remittance;
  // metadata the company, the request and the reason), approved and posted (the reversal, its
  // entry and the one it reverses, the asker beside the approver), or ended without reversing; and
  // its credit notes cancelled (one event per remittance: count, first and last numbers, how many
  // vendors are told).
  'finance.wht_remittance.reversal_requested',
  'finance.wht_remittance.reversed',
  'finance.wht_remittance.reversal_ended',
  'finance.wht_credit_note.cancelled',
  // Finance slice 11 (decisions 0061, 0087): a company's Paystack connection. Target the company;
  // metadata the connection, its mode and the key's last 4 characters only, never the key. Tested
  // (a pending row with the sealed key), asked for (connect or a settlement change), connected
  // (live; same Paystack account or not, the gateway, the processor notice confirmed), its
  // settlement account changed, disconnected, and cancelled (discarded, not approved or never
  // sent: the sealed key wiped).
  'finance.paystack.tested',
  'finance.paystack.connect_requested',
  'finance.paystack.connected',
  'finance.paystack.settlement_changed',
  'finance.paystack.disconnected',
  'finance.paystack.cancelled',
  'finance.paystack.event_scrubbed',
  'finance.paystack.flagged',
  'finance.paystack.flag_cleared',
  // Three ways to get paid B6: Vento Real Estate's console paused or restarted Paystack for one
  // company. On the organization's trail as "Vento Real Estate", with the words staff chose for
  // the company (metadata.message), never the internal reason or the staff member.
  'finance.paystack.paused_by_vento',
  'finance.paystack.resumed_by_vento',
  // Finance slice 12 (decision 0089). Queued targets the company, with the transaction, reason,
  // amount and currency in metadata, never the payer's name. Requeried targets the contact with
  // the day asked about, never the account number. Events retried targets the company.
  'finance.unmatched.queued',
  'finance.paystack.requeried',
  'finance.paystack.events_retried',
  // Finance slice 13 (decisions 0092, 0093). Settlement recorded and flagged target the company
  // (by System), with the settlement, its check and amounts in metadata; explained targets the
  // settlement with the note; settlements read targets the company. The unmatched actions target
  // the queue row: resolved with the receipt and sale, left and dismissed with the note, reopened
  // by the receipt's reversal. Never a payer's name, email or account number.
  'finance.paystack.settlement_recorded',
  'finance.paystack.settlement_flagged',
  'finance.paystack.settlement_explained',
  'finance.paystack.settlements_read',
  'finance.unmatched.resolved',
  'finance.unmatched.left',
  'finance.unmatched.dismissed',
  'finance.unmatched.reopened',
  // Finance slice 14 PR 2 (decision 0095): a posted journal cleared the queue row; its reversal
  // reopens it (`finance.unmatched.reopened`, with the journal in metadata).
  'finance.unmatched.cleared',
  // Finance slice 14 (plan §4 "Audit"). Statement actions target the statement (imported, undone,
  // rechecked) or the line (matched, left, reopened) with ids, counts and amounts only, never the
  // narration (NDPA). Bank item recorded targets the line (PR 2).
  'finance.bank_statement.imported',
  'finance.bank_statement.undone',
  'finance.bank_statement.line_matched',
  'finance.bank_statement.line_left',
  'finance.bank_statement.line_reopened',
  'finance.bank_statement.rechecked',
  'finance.bank_item.recorded',
  // Three ways to get paid B3 (plan §3 rules 5–7). Targets the notice, with the sale, company,
  // amount and day in metadata, never the buyer's name or the bank reference. Sent: by the buyer
  // on the payment page. Received: a receipt named it. Not seen: Finance's "Not in the bank".
  // Reopened: the receipt that answered it was reversed (decision 0097).
  'finance.transfer_notice.sent',
  'finance.transfer_notice.received',
  'finance.transfer_notice.not_seen',
  'finance.transfer_notice.reopened',
  // B3b: the buyer's attached bank receipt (added on a repeat press, each download, its deletion
  // 90 days after the notice closed) and the Paid twice? checks (raised with the second payment,
  // checked by Finance). Metadata holds ids, amounts and days only.
  'finance.transfer_notice.proof_added',
  'finance.transfer_notice.proof_downloaded',
  'finance.transfer_notice.proof_deleted',
  'finance.paid_twice.raised',
  'finance.paid_twice.checked',
  // Finance slice 11 PR 3 (decision 0088): a buyer's virtual account. Assigned targets the
  // contact, with the company, connection and bank in metadata, never the account number.
  // Retired targets the company: the buyers' accounts a different Paystack account replaced,
  // counted, in the approving transaction.
  'finance.virtual_account.assigned',
  'finance.virtual_account.retired',
  // Branding (platform). Organization target, or `{ type: 'entity', id, label }` for a company.
  // Before and after per field; the logo only as "Added", "Changed" or "Removed", never bytes.
  'platform.branding.updated',
  /** A company's branding: `metadata.mode` (`own` or `same`). */
  'platform.branding.company_override_set',
] as const
export const auditAction = z.enum(AUDIT_ACTIONS)
export type AuditAction = z.infer<typeof auditAction>
