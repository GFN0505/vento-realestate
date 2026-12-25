import { OTHER_ORGANIZATION_ACTOR } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import type { ActivityRow } from '@/modules/audit/activity-rows'
import { approversIn, byOf, eventsOf, MAX_EVENTS } from './history'

// Rows to Ask's events (plan ask-brick-2 §2 *Who*, §6): who as the Activity tab names them, the
// allowlisted words without anyone's name in them, cleaned reasons, 20 and `more`.

const features = { has: () => true }

function row(o: Partial<ActivityRow> = {}): ActivityRow {
  return {
    id: crypto.randomUUID(),
    at: new Date('2026-12-18T10:00:00Z'),
    actor: { userId: crypto.randomUUID(), name: 'Grace Okoro', kind: 'person' },
    action: 'sales.call.logged',
    before: null,
    after: null,
    metadata: null,
    ...o,
  }
}

const base = {
  kind: 'sale' as const,
  names: ['Adaeze Okonkwo'],
  currency: 'NGN' as const,
  endingNote: null,
  features,
}

describe('byOf', () => {
  it('names a member as stored, fixed actors in their words, anyone else as Someone', () => {
    const id = crypto.randomUUID()
    expect(byOf({ userId: id, name: 'Grace Okoro', kind: 'person' })).toBe('Grace Okoro')
    expect(byOf({ userId: null, name: 'System', kind: 'system' })).toBe('System')
    expect(byOf({ userId: null, name: 'Vento Real Estate', kind: 'vento' })).toBe(
      'Vento Real Estate',
    )
    expect(byOf({ userId: null, name: 'Application form', kind: 'vento' })).toBe('Application form')
    expect(byOf({ userId: null, name: OTHER_ORGANIZATION_ACTOR, kind: 'other_organization' })).toBe(
      OTHER_ORGANIZATION_ACTOR,
    )
    // An invitee's email or a sign-in attempt is never named.
    expect(byOf({ userId: null, name: 'ada@example.com', kind: 'vento' })).toBe('Someone')
    expect(byOf({ userId: null, name: 'Sign-in attempt', kind: 'vento' })).toBe('Someone')
    expect(byOf({ userId: id, name: 'grace@example.com', kind: 'person' })).toBe('Someone')
  })

  it('reads approvers in step order, ignoring anything malformed', () => {
    expect(
      approversIn([
        { name: 'Olumide Bankole', position: 2 },
        { name: 'Aisha Bello', position: 1 },
        { name: 3 },
        'x',
      ]),
    ).toEqual(['Aisha Bello', 'Olumide Bankole'])
    expect(approversIn(null)).toEqual([])
  })
})

describe('eventsOf', () => {
  it('keeps approvers out of the words, and names them as by and approved_by', () => {
    const { events } = eventsOf({
      ...base,
      total: 1,
      rows: [
        row({
          action: 'sales.schedule.rescheduled',
          before: { version: 1, regular: '1250000.00' },
          after: { version: 2, regular: '850000.00', months: 18 },
          metadata: {
            months: 18,
            firstDueOn: '2027-02-01',
            approvedBy: [{ name: 'Olumide Bankole', position: 1 }],
          },
        }),
      ],
    })
    expect(events[0]).toMatchObject({
      what: 'Payment plan rescheduled · 18 months from 1 Feb 2027',
      // As the Activity tab: an applied reschedule is the approver's doing.
      by: 'Olumide Bankole',
      approved_by: ['Olumide Bankole'],
      changes: expect.arrayContaining([
        { field: 'Regular instalment', before: '₦1,250,000', after: '₦850,000' },
      ]),
    })
  })

  it('says the asked line without the asker’s name, which goes in by', () => {
    const { events } = eventsOf({
      ...base,
      total: 1,
      rows: [
        row({
          action: 'sales.schedule.reschedule_requested',
          metadata: { months: 18, nextDueOn: '2027-02-01', reason: 'more_time' },
        }),
      ],
    })
    expect(events[0]?.what).toBe('Asked to reschedule · 18 months from 1 Feb 2027')
  })

  it('cleans the ending’s Why? into reason, and drops one cleaned to nothing', () => {
    const cancelled = row({ action: 'sales.subscription.cancelled' })
    const one = eventsOf({
      ...base,
      total: 1,
      rows: [cancelled],
      endingNote: 'Adaeze Okonkwo asked, call 0803 123 4567',
    })
    expect(one.events[0]?.reason).toBe('someone asked, call a number')
    const none = eventsOf({
      ...base,
      total: 1,
      rows: [cancelled],
      endingNote: 'Adaeze 08031234567',
    })
    expect(none.events[0]?.reason).toBeNull()
  })

  it('leaves out the voided-rows twin and hands over at most 20, counting the rest', () => {
    const twin = row({ action: 'sales.schedule.voided', metadata: { reason: 'rescheduled' } })
    const calls = Array.from({ length: 33 }, () => row())
    const { events, more } = eventsOf({ ...base, total: 34, rows: [twin, ...calls] })
    expect(events).toHaveLength(MAX_EVENTS)
    expect(events.map((e) => e.what)).not.toContain('Replaced the unpaid rows with a new schedule')
    expect(more).toBe(13)
  })
})
