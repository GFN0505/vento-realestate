import { LOCK_MANY_FAILED_MESSAGE, lockManyInput } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { withRollback } from '@/test/db'
import { createEntity, startBooks } from '@/test/factories'
import { closeWorld, DEC, finishCatchUp, lockedThrough, TODAY } from './close.test-world'
import { lockMany } from './lock-many'

// Lock many keeps every company's result when one fails for a reason the app didn't expect
// (review item 12): that company is a skipped row with a generic message, not a lost call.

const failing = vi.hoisted(() => ({ id: '' }))
vi.mock('./lock', async (original) => {
  const real = await original<typeof import('./lock')>()
  return {
    ...real,
    lockOne: (...args: Parameters<typeof real.lockOne>) => {
      if (args[1].entityId === failing.id) throw new Error('connection reset')
      return real.lockOne(...args)
    },
  }
})

describe('lock many when one company fails unexpectedly', { timeout: 90_000 }, () => {
  it('locks the others and skips that one with a generic message', () =>
    withRollback(async (tx) => {
      const w = await closeWorld(tx)
      const lekki = await createEntity(tx, w.org, { name: 'Lekki Homes Ltd' })
      await startBooks(tx, w.org, lekki.id, { startOn: '2026-11-30' })
      await finishCatchUp(tx, w.org.id, lekki.id)
      failing.id = lekki.id
      const out = await lockMany(
        w.ctx.aisha,
        lockManyInput.parse({
          through: DEC,
          companies: [lekki.id, w.victoria.id].map((entityId) => ({
            entityId,
            seenLockedThrough: null,
            seenOpen: 0,
          })),
        }),
        TODAY,
      )
      expect(out.results).toEqual([
        {
          entityId: lekki.id,
          companyName: 'Lekki Homes Ltd',
          outcome: 'skipped',
          message: LOCK_MANY_FAILED_MESSAGE,
        },
        { entityId: w.victoria.id, companyName: w.victoria.name, outcome: 'locked', message: null },
      ])
      expect(await lockedThrough(tx, w)).toMatchObject({ locked: DEC })
    }))
})
