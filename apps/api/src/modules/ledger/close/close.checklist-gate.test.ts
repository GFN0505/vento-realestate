import type { CloseCheckState } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { withRollback } from '@/test/db'
import { availableChecks, runChecklist } from './checklist/run'
import { closeWorld, DEC, lockAs, lockEvents, lockedThrough } from './close.test-world'

// The lock's reason and "you saw fewer" rules (Finance slice 6 plan §5 "Lock" step 3, decision
// 0076). PR 1 registers no checks, so two stand in here through the registry itself.

vi.mock('./checklist/registry', () => {
  const check = (key: string, state: CloseCheckState, count: number | null) => ({
    key,
    feature: null,
    run: async () => ({
      state,
      title: 'Buyer Adaeze Okafor',
      detail: 'SUB-0142 · ₦250,000.00',
      count,
      amount: count ? '14000000.00' : null,
      rows: [],
      more: 0,
      link: null,
    }),
  })
  return {
    CLOSE_CHECKS: [
      check('aml_holds', 'open', 2),
      check('suspense', 'done', null),
      check('between_companies', 'unchecked', null),
    ],
  }
})

const T = { timeout: 60_000 }

describe('locking with open items', T, () => {
  it('needs a reason, counting an unchecked item as open, and writes nothing without', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const seenItems = [
        { key: 'aml_holds' as const, amount: '14000000.00' },
        { key: 'between_companies' as const, amount: null },
      ]
      await expect(lockAs(w.ctx.aisha, w, DEC, { seenOpen: 2, seenItems })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'reason_required' },
        message: "Say why you're locking with 2 open items.",
      })
      expect(await lockEvents(tx, w)).toEqual([])
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: null })
    }))

  it('says the list changed, not "say why", when items opened that the person never saw', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      // Lock many sends no reason for a company it saw with nothing open.
      await expect(lockAs(w.ctx.aisha, w, DEC, { seenOpen: 0 })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'checklist_changed' },
        message: '2 items are open now, not 0. Check the list and lock again.',
      })
      await expect(
        lockAs(w.ctx.aisha, w, DEC, {
          seenOpen: 2,
          seenItems: [{ key: 'aml_holds', amount: '1.00' }],
        }),
      ).rejects.toMatchObject({ data: { reason: 'checklist_changed' } })
      expect(await lockEvents(tx, w)).toEqual([])
    }))

  it('refuses when more is open than the person saw', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await expect(
        lockAs(w.ctx.aisha, w, DEC, { seenOpen: 1, reason: 'Signed off' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'checklist_changed' },
        message: '2 items are open now, not 1. Check the list and lock again.',
      })
      expect(await lockEvents(tx, w)).toEqual([])
    }))

  it('locks when fewer are open than seen, keeping keys, states, counts and amounts only', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      await lockAs(w.ctx.aisha, w, DEC, {
        seenOpen: 3,
        seenItems: [
          { key: 'aml_holds', amount: '14000000.00' },
          { key: 'between_companies', amount: null },
          { key: 'suspense', amount: '10.00' },
        ],
        reason: '  Signed off  ',
      })
      const [event] = await lockEvents(tx, w)
      expect(event).toMatchObject({ openCount: 2, reason: 'Signed off' })
      expect(event?.checklist).toEqual([
        { key: 'aml_holds', state: 'open', count: 2, amount: '14000000.00' },
        { key: 'suspense', state: 'done', count: null, amount: null },
        { key: 'between_companies', state: 'unchecked', count: null, amount: null },
      ])
    }))

  it('leaves out a check whose feature the organization doesn’t have', async () => {
    const run = vi.fn()
    const checks = [
      { key: 'between_companies' as const, feature: 'finance.intercompany' as const, run },
    ]
    expect(availableChecks({ has: () => false }, checks)).toEqual([])
    // No check left, so nothing reads the transaction or the scope.
    const out = await runChecklist({} as never, {} as never, [])
    expect(out).toEqual({ items: [], done: 0, open: 0, total: 0 })
  })
})
