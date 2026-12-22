// Sales & CRM audit events in plain words (plan §6). Type and run events target the project (its
// Activity); unit events the unit ("A-14 · Victoria Gardens Phase 2"); price-list events the list
// ("Phase 3 prices · Victoria Gardens Phase 2"). Without a label (Activity) the sentence stops.

import { dueDateText } from '../payments/words'
import { CALL_OUTCOME_LABELS, type CallOutcome } from '../sales/catalog'

type Event = {
  targetLabel: string | null
  metadata: Readonly<Record<string, unknown>> | null
}

const text = (e: Event, key: string): string | null => {
  const v = e.metadata?.[key]
  return typeof v === 'string' && v.trim() !== '' ? v : null
}

const on = (words: string, e: Event): string =>
  e.targetLabel ? `${words} · ${e.targetLabel}` : words

const named = (verb: string, fallback: string, key: string) => (e: Event) => {
  const name = text(e, key)
  return on(name ? `${verb} ${name}` : fallback, e)
}

/** Which letter a document event is about: `metadata.kind`, else its number's prefix. */
function letterWords(e: Event): 'allocation letter' | 'letter of offer' {
  const kind = text(e, 'kind')
  if (kind) return kind === 'allocation_letter' ? 'allocation letter' : 'letter of offer'
  const n = text(e, 'number') ?? e.targetLabel ?? ''
  return n.startsWith('AL-') ? 'allocation letter' : 'letter of offer'
}

const a = (words: string) => `${/^[aeiou]/.test(words) ? 'an' : 'a'} ${words}`

/** "Added 60 units, A-01 to C-20". */
function unitsCreated(e: Event): string {
  const n = e.metadata?.count
  const first = text(e, 'first')
  const last = text(e, 'last')
  if (typeof n !== 'number' || n < 1) return on('Added units', e)
  const what = n === 1 ? '1 unit' : `${n.toLocaleString('en-NG')} units`
  const range = first && last ? (first === last ? `, ${first}` : `, ${first} to ${last}`) : ''
  return on(`Added ${what}${range}`, e)
}

/** "Imported 186 sales from parkview-register.xlsx" (counts only, never names). */
function importWords(verb: 'Imported' | 'Undid the import of', e: Event): string {
  const n = e.metadata?.sales
  const file = text(e, 'fileName')
  const sales =
    typeof n === 'number' ? (n === 1 ? '1 sale' : `${n.toLocaleString('en-NG')} sales`) : null
  if (verb === 'Imported') {
    const what = sales ?? 'a sales register'
    return on(file ? `Imported ${what} from ${file}` : `Imported ${what}`, e)
  }
  return on(
    file ? `Undid the sales register import of ${file}` : 'Undid a sales register import',
    e,
  )
}

export const salesWhat = {
  registerImported: (e: Event) => importWords('Imported', e),
  registerImportUndone: (e: Event) => importWords('Undid the import of', e),
  typeCreated: named('Added unit type', 'Added a unit type', 'typeName'),
  typeUpdated: named('Changed unit type', 'Changed a unit type', 'typeName'),
  typeRemoved: named('Removed unit type', 'Removed a unit type', 'typeName'),
  unitsCreated,
  unitUpdated: (e: Event) => on('Changed a unit', e),
  unitReleased: (e: Event) => on('Released a unit for sale', e),
  unitHeldBack: (e: Event) => on('Held back a unit', e),
  unitArchived: (e: Event) => on('Archived a unit', e),
  unitRestored: (e: Event) => on('Restored a unit', e),
  listCreated: (e: Event) => on('Drafted prices', e),
  listUpdated: (e: Event) => on('Changed draft prices', e),
  listDeleted: (e: Event) => on('Deleted draft prices', e),
  listSent: (e: Event) => on('Sent prices for approval', e),
  listApproved: (e: Event) => on('Approved prices', e),
  buyerCreated: (e: Event) => on('Added a buyer', e),
  buyerUpdated: (e: Event) => on('Changed a buyer', e),
  duplicateOverridden: (e: Event) => on('Added a buyer despite a possible duplicate', e),
  buyerArchived: (e: Event) => on('Archived a buyer', e),
  buyerRestored: (e: Event) => on('Restored a buyer', e),
  kycSaved: (e: Event) => on('Saved KYC details', e),
  kycVerified: (e: Event) =>
    on(
      e.metadata?.noOtherVerifier === true
        ? 'Verified KYC (no one else could verify)'
        : 'Verified KYC',
      e,
    ),
  kycFlagged: (e: Event) => on('Flagged KYC', e),
  kycFileOpened: (e: Event) => {
    const kind = text(e, 'kind')
    return on(kind === 'cac_certificate' ? 'Opened the CAC certificate' : 'Opened the ID scan', e)
  },
  priceSheetIssued: (e: Event) => {
    const n = e.metadata?.units
    return on(
      typeof n === 'number'
        ? `Made a price sheet of ${n.toLocaleString('en-NG')} ${n === 1 ? 'unit' : 'units'}`
        : 'Made a price sheet',
      e,
    )
  },
  linkCreated: (e: Event) => on('Shared a price sheet link', e),
  linkTurnedOff: (e: Event) => {
    const reason = text(e, 'reason')
    const why =
      reason === 'project_archived'
        ? ' (project archived)'
        : reason === 'company_archived'
          ? ' (company archived)'
          : reason === 'feature_off'
            ? ' (Sales not available)'
            : ''
    return on(`Turned off the price sheet link${why}`, e)
  },
  linkRestored: (e: Event) => on('Turned the price sheet link back on', e),
  reservationCreated: (e: Event) => on('Reserved a unit', e),
  reservationExtended: (e: Event) => on('Extended a reservation', e),
  reservationReleased: (e: Event) =>
    on(
      text(e, 'reason') === 'discount_not_approved'
        ? 'Released a reservation (discount not approved)'
        : 'Released a reservation',
      e,
    ),
  reservationRestored: (e: Event) =>
    on(
      text(e, 'reason') === 'discount_not_approved'
        ? 'Gave a reservation back (discount not approved)'
        : 'Undid a reservation release',
      e,
    ),
  reservationExpired: (e: Event) => on('A reservation ended', e),
  reservationConverted: (e: Event) => on('Turned a reservation into a subscription', e),
  subscriptionCreated: (e: Event) => on('Created a subscription', e),
  offerExtended: (e: Event) => on('Extended an offer', e),
  subscriptionActivated: (e: Event) => on('A subscription became active', e),
  subscriptionCompleted: (e: Event) => on('A subscription was paid in full', e),
  subscriptionLapsed: (e: Event) => on('An offer lapsed', e),
  discountRequested: (e: Event) => on('Asked for a discount above the limit', e),
  documentIssued: (e: Event) => {
    const n = text(e, 'number')
    const kind = letterWords(e)
    return on(n ? `Issued ${kind} ${n}` : `Issued ${a(kind)}`, e)
  },
  documentEmailed: (e: Event) => on(`Emailed ${a(letterWords(e))}`, e),
  documentVoided: (e: Event) => on(`Voided ${a(letterWords(e))}`, e),
  // Slice 6: the subscription is the target; the AL number and % in metadata.
  allocationIssued: (e: Event) => {
    const n = text(e, 'number')
    return on(n ? `Allocated the unit · ${n}` : 'Allocated the unit', e)
  },
  // Slice 6 PR 4: made before Vento Real Estate, so no letter; the date is the register's.
  allocationRecorded: (e: Event) => {
    const day = text(e, 'allocatedOn')
    return on(
      day ? `Recorded the allocation of ${dueDateText(day)} · no letter` : 'Recorded an allocation',
      e,
    )
  },
  documentUploaded: (e: Event) => {
    const v = e.metadata?.versionNo
    return on(
      typeof v === 'number' ? `Uploaded signed contract v${v}` : 'Uploaded a signed contract',
      e,
    )
  },
  contractOpened: (e: Event) => {
    const v = e.metadata?.versionNo
    return on(
      typeof v === 'number' ? `Opened signed contract v${v}` : 'Opened a signed contract',
      e,
    )
  },
  contractRemoved: (e: Event) => {
    const v = e.metadata?.versionNo
    return on(
      typeof v === 'number' ? `Removed signed contract v${v}` : 'Removed a signed contract version',
      e,
    )
  },
  kycReopened: (e: Event) => on('Reopened KYC (ID expired)', e),
  letterTermsUpdated: (e: Event) => on('Changed the letter terms', e),
  callNoteRemoved: (e: Event) => on('Removed the note on a call', e),
  // Slice 7: the outcome in words, and the promised date; never the note.
  callLogged: (e: Event) => {
    const outcome = text(e, 'outcome')
    const label =
      outcome && outcome in CALL_OUTCOME_LABELS ? CALL_OUTCOME_LABELS[outcome as CallOutcome] : null
    const promiseOn = text(e, 'promiseOn')
    const words = label
      ? `Logged a call · ${label}${promiseOn ? ` on ${dueDateText(promiseOn)}` : ''}`
      : 'Logged a call'
    return on(words, e)
  },
  applicationSent: (e: Event) =>
    on(text(e, 'replacesId') ? 'Sent an application form again' : 'Sent an application form', e),
  applicationSubmitted: (e: Event) => on('An application was submitted', e),
  applicationAccepted: (e: Event) =>
    on(
      text(e, 'mode') === 'existing'
        ? 'Accepted an application for an existing contact'
        : 'Accepted an application as a new buyer',
      e,
    ),
  applicationDeclined: (e: Event) => {
    const reason = text(e, 'reason')
    const label = reason ? DECLINE_WORDS[reason] : undefined
    return on(label ? `Declined an application (${label})` : 'Declined an application', e)
  },
  applicationWithdrawn: (e: Event) => {
    const reason = text(e, 'reason')
    return on(
      reason === 'replaced'
        ? 'Withdrew an application link (sent again)'
        : 'Withdrew an application link',
      e,
    )
  },
  applicationExpired: (e: Event) => on('An application link expired', e),
  applicationErased: (e: Event) => {
    const reason = text(e, 'reason')
    const why = reason ? ERASED_WORDS[reason] : undefined
    return on(
      why
        ? `Erased an application’s personal data and files (${why})`
        : 'Erased an application’s personal data and files',
      e,
    )
  },
  applicationLinkLocked: (e: Event) => on('An application link locked after 10 refused tries', e),
  applicationFormUpdated: (e: Event) => {
    const company = text(e, 'companyName')
    return on(company ? `Changed ${company}’s application form` : 'Changed the application form', e)
  },
}

/** Why an application was erased, in the trail's words (lower case, inside brackets). */
const ERASED_WORDS: Readonly<Record<string, string>> = {
  asked_to_stop: 'asked us to stop',
  declined: '90 days after it was declined',
  not_reviewed: 'not reviewed in time',
  link_ended: '90 days after the link ended',
}

/** The decline reasons in the trail's words (lower case, inside brackets). */
const DECLINE_WORDS: Readonly<Record<string, string>> = {
  incomplete: 'incomplete',
  duplicate: 'duplicate',
  not_a_fit: 'not a fit',
  asked_to_stop: 'asked us to stop',
  other: 'other',
}
