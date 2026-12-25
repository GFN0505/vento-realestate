import { describe, expect, it } from 'vitest'
import { auditWhat, isAuditAction } from '../audit/labels'
import {
  ASK_FIELD_LABELS,
  ASK_HISTORY_ACTIONS,
  ASK_HISTORY_FIELDS,
  ASK_HISTORY_METADATA,
  ASK_NEVER_FIELDS,
  ASK_NEVER_METADATA,
  ASK_OTHER_CHANGE,
  type AskRecordKind,
  askActionRule,
  askFieldChanges,
  askFreeReasonText,
  askHistoryChanges,
  askHistoryMetadata,
  askHistoryWhat,
} from './history-rules'

const KINDS = Object.keys(ASK_HISTORY_ACTIONS) as AskRecordKind[]
const actionsOf = (kind: AskRecordKind) => Object.keys(ASK_HISTORY_ACTIONS[kind])
const naira = (a: string) => `₦${a}`

describe('Ask history allowlists', () => {
  it.each(KINDS)('lists only real audit actions for %s', (kind) => {
    for (const action of actionsOf(kind)) expect(isAuditAction(action), action).toBe(true)
  })

  it('covers the sale and unit Activity tabs in PR 1', () => {
    expect(actionsOf('sale').length).toBeGreaterThan(20)
    expect(actionsOf('unit')).toContain('sales.unit.updated')
  })

  it('covers the parcel and project Activity tabs in PR 2, links issued left out', () => {
    expect(actionsOf('parcel')).toEqual(
      expect.arrayContaining([
        'land.title_stage.updated',
        'land.boundary.set',
        'approval.rejected',
      ]),
    )
    expect(actionsOf('project')).toEqual(
      expect.arrayContaining(['projects.progress.updated', 'projects.po.cancelled']),
    )
    expect(actionsOf('parcel')).not.toContain('land.document.link_issued')
    expect(actionsOf('project')).not.toContain('projects.file.link_issued')
  })

  it("never shows a title document's number, a stage's reference or issuer on a parcel", () => {
    for (const key of ['number', 'reference', 'issuedBy', 'seller', 'claimant', 'lawyer']) {
      expect(ASK_HISTORY_FIELDS.parcel, key).not.toContain(key)
    }
    expect(ASK_HISTORY_METADATA.parcel).not.toContain('documentName')
    expect(ASK_HISTORY_METADATA.project).not.toContain('parcelName')
  })

  it.each(KINDS)('never allows a key that can carry a name or free text (%s)', (kind) => {
    for (const key of ASK_HISTORY_METADATA[kind]) {
      expect(ASK_NEVER_METADATA as readonly string[], key).not.toContain(key)
    }
    for (const key of ASK_HISTORY_FIELDS[kind]) {
      expect(ASK_NEVER_FIELDS as readonly string[], key).not.toContain(key)
    }
  })

  it('labels every field it shows', () => {
    for (const kind of KINDS) {
      for (const key of ASK_HISTORY_FIELDS[kind]) {
        // Numbers as strings: area keys are stored square metres, read as hectares.
        const changes = askFieldChanges(kind, { [key]: '10000' }, { [key]: '20000' }, naira)
        expect(changes[0]?.label, key).toBeTruthy()
      }
    }
    expect(ASK_FIELD_LABELS.regular).toBe('Regular instalment')
  })
})

describe('askHistoryWhat', () => {
  // Every allowed key, every never key, and free reason and note text, each a sentinel string.
  const sentinels = (kind: AskRecordKind): Record<string, unknown> => ({
    ...Object.fromEntries(
      [...ASK_HISTORY_METADATA[kind], ...ASK_NEVER_METADATA].map((k) => [k, `SENTINEL_${k}`]),
    ),
    reason: 'SENTINEL_reason',
    note: 'SENTINEL_note',
  })

  it.each(KINDS)('never words free reasons, notes or never-list keys (%s)', (kind) => {
    for (const action of actionsOf(kind)) {
      const what = askHistoryWhat(kind, action, sentinels(kind))
      expect(what, action).not.toContain('SENTINEL_note')
      for (const key of ASK_NEVER_METADATA) expect(what, action).not.toContain(`SENTINEL_${key}`)
      if (askActionRule(kind, action)?.reason !== 'code') {
        expect(what, action).not.toContain('SENTINEL_reason')
      }
    }
  })

  it('keeps a code reason for the label function, and nothing else free', () => {
    expect(askHistoryMetadata('sale', 'sales.schedule.voided', { reason: 'rescheduled' })).toEqual({
      reason: 'rescheduled',
    })
    expect(askHistoryWhat('sale', 'sales.schedule.voided', { reason: 'rescheduled' })).toBe(
      'Replaced the unpaid rows with a new schedule',
    )
    expect(
      askHistoryMetadata('sale', 'approval.rejected', { comment: 'Call Ada', position: 1 }),
    ).toEqual({ position: 1 })
  })

  it('never passes the record name, so the words stop where the tab’s do', () => {
    for (const kind of KINDS) {
      for (const action of actionsOf(kind)) {
        expect(askHistoryWhat(kind, action, null)).toBe(
          auditWhat(action, { targetLabel: null, metadata: {} }),
        )
      }
    }
  })

  it('reads an action not on the list as "Other change"', () => {
    expect(askHistoryWhat('sale', 'sales.unit.updated', null)).toBe(ASK_OTHER_CHANGE)
    expect(askHistoryWhat('unit', 'sales.future.thing', null)).toBe(ASK_OTHER_CHANGE)
    expect(askActionRule('unit', 'sales.call.logged')).toBeNull()
  })

  it('words a reschedule with its months and approvers, as the tab does', () => {
    const metadata = {
      months: 18,
      firstDueOn: '2027-02-01',
      approvedBy: [{ name: 'Olumide Bankole', position: 1 }],
      rescheduleId: 'r1',
    }
    expect(askHistoryWhat('sale', 'sales.schedule.rescheduled', metadata)).toBe(
      'Payment plan rescheduled · 18 months from 1 Feb 2027 · approved by Olumide Bankole',
    )
  })
})

describe('askFreeReasonText', () => {
  it("reads the rule's metadata text, and leaves the ending's note to the caller", () => {
    const rejected = askActionRule('sale', 'approval.rejected')
    expect(askFreeReasonText(rejected, { comment: 'Too soon' })).toBe('Too soon')
    expect(askFreeReasonText(rejected, { comment: '  ' })).toBeNull()
    expect(askFreeReasonText(askActionRule('sale', 'sales.subscription.cancelled'), {})).toBeNull()
    expect(askFreeReasonText(askActionRule('sale', 'sales.call.logged'), { note: 'x' })).toBeNull()
  })

  it('words a cancelled request by its code, never by its note (which can name the maker)', () => {
    const cancelled = askActionRule('sale', 'approval.cancelled')
    const leaver = { endedReason: 'maker_left', note: 'Cancelled because Grace Umeh left' }
    expect(askFreeReasonText(cancelled, leaver)).toBe('Cancelled automatically')
    expect(askFreeReasonText(cancelled, { endedReason: 'maker' })).toBe(
      'Cancelled by the person who asked',
    )
    expect(askFreeReasonText(cancelled, { endedReason: 'stale', note: 'PO-0007 cancelled' })).toBe(
      'Cancelled because the record changed',
    )
    expect(askFreeReasonText(cancelled, { endedReason: 'unknown', note: 'Grace' })).toBeNull()
    expect(askHistoryMetadata('sale', 'approval.cancelled', leaver)).toEqual({})
  })
})

describe('askFieldChanges', () => {
  it('shows only allowed keys that changed, money in the record’s currency, dates as days', () => {
    const before = { version: 1, regular: '1250000.00', endsOn: '2027-12-01', notes: 'Ada' }
    const after = {
      version: 2,
      months: 18,
      regular: '850000.00',
      endsOn: '2028-06-01',
      firstDueOn: '2027-01-01',
      notes: 'Obi',
      phone: '0803',
    }
    expect(askFieldChanges('sale', before, after, naira)).toEqual([
      { label: 'Schedule version', before: '1', after: '2' },
      { label: 'Months', before: null, after: '18' },
      { label: 'Regular instalment', before: '₦1250000.00', after: '₦850000.00' },
      { label: 'First due', before: null, after: '1 Jan 2027' },
      { label: 'Ends on', before: '1 Dec 2027', after: '1 Jun 2028' },
    ])
  })

  it('reads statuses in words and drops unchanged rows', () => {
    expect(
      askFieldChanges(
        'unit',
        { status: 'not_released', block: 'Block B' },
        { status: 'available', block: 'Block B' },
        naira,
      ),
    ).toEqual([{ label: 'Status', before: 'Not released', after: 'Available' }])
  })
})

describe('parcel and project words (PR 2)', () => {
  it("names a family's receipt by its type only, and keeps a removal's reason out of the words", () => {
    const uploaded = {
      documentType: 'family_receipt',
      documentName: 'Adeyemi family',
      versionNo: 1,
    }
    expect(askHistoryWhat('parcel', 'land.document.uploaded', uploaded)).toBe(
      'Uploaded family receipt v1',
    )
    const removed = { documentType: 'c_of_o', versionNo: 2, reason: 'Wrong scan from Mr Okafor' }
    expect(askHistoryWhat('parcel', 'land.document.removed', removed)).toBe('Removed C of O v2')
    const rule = askActionRule('parcel', 'land.document.removed')
    expect(askFreeReasonText(rule, removed)).toBe('Wrong scan from Mr Okafor')
  })

  it("words a clearing request's steps without its title, which names the parcel", () => {
    expect(askHistoryWhat('parcel', 'approval.step_approved', { position: 1 })).toBe(
      'Approved step 1',
    )
    expect(askHistoryWhat('parcel', 'approval.rejected', { comment: 'Ask Barr. Eze' })).toBe(
      'Rejected a request',
    )
  })

  it("drops a PO's vendor, a BoQ's file name and a linked parcel's name", () => {
    const po = { reference: 'PO-0007', vendorName: 'Mama Nkechi', total: '11760000.00' }
    expect(askHistoryWhat('project', 'projects.po.created', po)).toBe('Drafted PO PO-0007')
    expect(askHistoryWhat('project', 'projects.po.approved', po)).toBe(
      'Approved PO PO-0007 · ₦11,760,000',
    )
    const boq = { fileName: 'okafor-boq.xlsx', items: 3 }
    expect(askHistoryWhat('project', 'projects.boq.imported', boq)).toBe('Imported a BoQ · 3 items')
    const linked = { parcelId: 'p1', parcelReference: 'P-0012', parcelName: 'Plot 9, Mama Nkechi' }
    expect(askHistoryWhat('project', 'projects.project.parcel_linked', linked)).toBe(
      'Linked parcel P-0012',
    )
    const hidden = { parcelId: 'p1', parcelReference: null, parcelHidden: true }
    expect(askHistoryWhat('project', 'projects.project.parcel_linked', hidden)).toBe(
      "Linked a parcel in a company you can't see",
    )
  })

  it('keeps free reasons out of the words and maps a code reason', () => {
    const cancelled = { reference: 'PO-0007', reason: 'Call 0803 123 4567' }
    expect(askHistoryWhat('project', 'projects.po.cancelled', cancelled)).toBe(
      'Cancelled PO PO-0007',
    )
    expect(askFreeReasonText(askActionRule('project', 'projects.po.cancelled'), cancelled)).toBe(
      'Call 0803 123 4567',
    )
    expect(
      askHistoryWhat('project', 'projects.milestone.undone', {
        milestoneName: 'Roofing',
        reason: 'Leaks',
      }),
    ).toBe('Reopened Roofing')
    expect(
      askHistoryWhat('project', 'sales.price_sheet_link.turned_off', {
        reason: 'project_archived',
      }),
    ).toBe('Turned off the price sheet link (project archived)')
  })

  it("says a project's progress as its Activity does, without repeating the sentence below it", () => {
    const metadata = { phaseLabel: 'Superstructure' }
    const values = { before: { percent: 60 }, after: { percent: 75, actualStartOn: '2026-12-01' } }
    expect(askHistoryWhat('project', 'projects.progress.updated', metadata, values)).toBe(
      'Superstructure 60% → 75%',
    )
    expect(
      askHistoryChanges('project', 'projects.progress.updated', metadata, values, naira),
    ).toEqual([{ label: 'Actual start', before: null, after: '1 Dec 2026' }])
    expect(askHistoryChanges('project', 'projects.future.thing', metadata, values, naira)).toEqual(
      [],
    )
  })

  it("shows a parcel's changes on allowed keys only", () => {
    const before = { status: 'not_started', reference: 'LA/123', issuedBy: 'Chief Bode Thomas' }
    const after = { status: 'submitted', statusOn: '2026-10-10', reference: 'LA/124' }
    expect(
      askHistoryChanges('parcel', 'land.title_stage.updated', null, { before, after }, naira),
    ).toEqual([
      { label: 'Status', before: 'Not started', after: 'Submitted' },
      { label: 'Date', before: null, after: '10 Oct 2026' },
    ])
  })

  it("cleans the text people type into a project's words: titled names, numbers", () => {
    const named = { milestoneName: "Roof slab · Mr Okafor's block" }
    expect(askHistoryWhat('project', 'projects.milestone.updated', named)).toBe(
      "Changed milestone Roof slab · someone's block",
    )
    const values = {
      before: null,
      after: { phase: 'Chief Bode Thomas wing', plannedOn: '2027-01-18' },
    }
    expect(
      askHistoryWhat(
        'project',
        'projects.milestone.created',
        { milestoneName: 'Call 08031234567' },
        values,
      ),
    ).toBe('Call a number added to someone wing, due 18 Jan 2027')
    expect(askHistoryWhat('project', 'projects.milestone.removed', { milestoneName: 'Mr X' })).toBe(
      'Removed a milestone',
    )
    expect(
      askHistoryChanges(
        'project',
        'projects.milestone.updated',
        named,
        {
          before: { phase: 'Dr Ade wing' },
          after: { phase: 'Roofing' },
        },
        naira,
      ),
    ).toEqual([{ label: 'Phase', before: 'someone wing', after: 'Roofing' }])
  })
})
