// Sales & CRM audit events in plain words (plan §6). Type and run events target the project (its
// Activity); unit events the unit ("A-14 · Victoria Gardens Phase 2"); price-list events the list
// ("Phase 3 prices · Victoria Gardens Phase 2"). Without a label (Activity) the sentence stops.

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

export const salesWhat = {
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
}
