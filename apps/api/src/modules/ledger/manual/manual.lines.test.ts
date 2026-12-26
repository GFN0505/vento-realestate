import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { cr, dr, refused, writeEntry } from '../ledger.test-world'
import { saveDraft } from './draft'
import { draftInput, manualWorld } from './manual.test-world'

// The shared line check as manual journals meet it (openings/typed.ts): no line on a bank parent
// with bank accounts under it, and another company only on due-from and due-to related companies,
// each refused at its line and field.

describe('manual journals: the line check', () => {
  it('refuses a line on the bank parents and takes the bank account itself', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      for (const [code, name] of [
        ['1100', 'Bank: NGN accounts'],
        ['1150', 'Bank: foreign'],
      ] as const) {
        const lines = [
          { accountId: w.prepaid, side: 'debit', amount: '5000.00' },
          { accountId: await w.accountId(code), side: 'credit', amount: '5000.00' },
        ]
        await expect(saveDraft(w.ctx.aisha, draftInput(w, { lines })), code).rejects.toMatchObject({
          code: 'CONFLICT',
          message: `Pick the bank account itself, not ${code} ${name}.`,
          data: { reason: 'bank_parent', position: 2 },
        })
      }
      expect((await saveDraft(w.ctx.aisha, draftInput(w))).lines).toHaveLength(2)
    }))

  it('refuses another company on an account that doesn’t take one, and takes it on 1710', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const lines = (accountId: string) => [
        { accountId, side: 'debit', amount: '5000.00', counterpartyEntityId: w.parkview.id },
        { accountId: w.wemaAccount, side: 'credit', amount: '5000.00' },
      ]
      await expect(
        saveDraft(w.ctx.aisha, draftInput(w, { lines: lines(w.prepaid) })),
      ).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        data: { reason: 'counterparty_not_taken', position: 1, field: 'counterparty' },
      })
      const saved = await saveDraft(
        w.ctx.aisha,
        draftInput(w, { lines: lines(await w.accountId('1710')) }),
      )
      expect(saved.lines[0]?.counterpartyEntityId).toBe(w.parkview.id)
    }))

  it('is refused by the ledger itself on any path, but a reversal of an old line still mirrors it', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const parent = await w.accountId('1100')
      const constraintOf = (e: unknown) =>
        (e as { cause?: { constraint?: string; detail?: string } } | undefined)?.cause
      const lines = [dr(parent, '100.00'), cr(w.prepaid, '100.00')]
      const error = await refused(tx, (inner) =>
        writeEntry(inner, w.org, {
          entityId: w.victoria.id,
          sourceType: 'receipt',
          event: 'recorded',
          lines,
        }),
      )
      expect(constraintOf(error)).toMatchObject({
        constraint: 'journal_lines_valid',
        detail: 'bank_parent',
      })
      // A line posted before 0101, planted past the guard, then reversed through it.
      await tx.execute(sql`set local session_replication_role = replica`)
      const original = await writeEntry(tx, w.org, { entityId: w.victoria.id, lines })
      await tx.execute(sql`set local session_replication_role = origin`)
      const mirror = await refused(tx, (inner) =>
        writeEntry(inner, w.org, {
          entityId: w.victoria.id,
          sourceId: original.sourceId,
          reverses: original.id,
          lines: [cr(parent, '100.00'), dr(w.prepaid, '100.00')],
        }),
      )
      expect(mirror).toBeUndefined()
    }))
})
