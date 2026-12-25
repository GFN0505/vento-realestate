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
        const changes = askFieldChanges(kind, { [key]: 'a' }, { [key]: 'b' }, naira)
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
