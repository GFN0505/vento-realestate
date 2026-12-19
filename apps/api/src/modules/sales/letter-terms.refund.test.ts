import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents } from '@/db/schema'
import { withRollback } from '@/test/db'
import { subscribeWorld } from './subscriptions.test-world'

// Refund terms on the letter terms sheet (Sales slice 7 plan §6, payments slice 5): the four
// fields save with the text, left out means unchanged, an unchanged save is a no-op, and the audit
// shows them before → after (never the letter text).

const NO_TERMS = {
  onCancel: { percent: '0.00', clause: null },
  onDefault: { percent: '0.00', clause: null },
}

describe('refund terms', () => {
  it('read 0% with no clause until set, then save, keep and audit', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx, { letterTerms: false })
      const { client } = w.client(w.org.owner)
      const first = await client.sales.letterTerms.get({ projectId: w.vg.id })
      expect(first.refund).toEqual(NO_TERMS)
      const refund = {
        onCancel: { percent: '10', clause: '9.1' },
        onDefault: { percent: '15', clause: '9.2' },
      }
      const saved = await client.sales.letterTerms.save({
        projectId: w.vg.id,
        expectedVersion: 0,
        body: 'Terms of sale.',
        refund,
      })
      expect(saved).toMatchObject({
        version: 1,
        refund: {
          onCancel: { percent: '10.00', clause: '9.1' },
          onDefault: { percent: '15.00', clause: '9.2' },
        },
      })
      // Text only: the refund terms stay.
      const text = await client.sales.letterTerms.save({
        projectId: w.vg.id,
        expectedVersion: 1,
        body: 'Terms of sale, revised.',
      })
      expect(text).toMatchObject({ version: 2, refund: saved.refund })
      // The same again is a no-op; only the refund terms changing is a save.
      const same = await client.sales.letterTerms.save({
        projectId: w.vg.id,
        expectedVersion: 2,
        body: 'Terms of sale, revised.',
        refund,
      })
      expect(same.version).toBe(2)
      const changed = await client.sales.letterTerms.save({
        projectId: w.vg.id,
        expectedVersion: 2,
        body: 'Terms of sale, revised.',
        refund: { ...refund, onDefault: { percent: '12.5', clause: '' } },
      })
      expect(changed).toMatchObject({
        version: 3,
        refund: { onDefault: { percent: '12.50', clause: null } },
      })
      const events = await tx
        .select({ before: auditEvents.before, after: auditEvents.after })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.letter_terms.updated'),
          ),
        )
        .orderBy(auditEvents.id)
      expect(events.at(-1)).toEqual({
        before: { length: 23, onCancel: '10.00% · 9.1', onDefault: '15.00% · 9.2' },
        after: { length: 23, onCancel: '10.00% · 9.1', onDefault: '12.50%' },
      })
      expect(JSON.stringify(events)).not.toContain('Terms of sale')
    }))

  it('refuses a percent above 100 or a clause over 20 characters', () =>
    withRollback(async (tx) => {
      const w = await subscribeWorld(tx, { letterTerms: false })
      const { client } = w.client(w.org.owner)
      const save = (percent: string, clause: string) =>
        client.sales.letterTerms.save({
          projectId: w.vg.id,
          expectedVersion: 0,
          body: 'Terms of sale.',
          refund: { onCancel: { percent, clause }, onDefault: { percent: '0' } },
        })
      await expect(save('100.01', '9.1')).rejects.toMatchObject({ code: 'BAD_REQUEST' })
      await expect(save('10', 'x'.repeat(21))).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))
})
