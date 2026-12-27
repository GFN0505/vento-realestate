import { listDraftsInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { cancelRequest, expireDue } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import { withRollback } from '@/test/db'
import { approve, type ManualWorld, manualWorld, reject, sentJournal } from './manual.test-world'
import { getDraft, listDrafts } from './read'

// A draft that came back (Finance slice 5 PR 4): the Drafts chip's rows and the sheet say how its
// last request ended without posting, who, their note and when, from the draft's last request in
// this organization; never from another organization's audit trail.

const list = (w: ManualWorld) =>
  listDrafts(w.ctx.aisha, listDraftsInput.parse({ entityId: w.victoria.id }))

const rowOf = async (w: ManualWorld, id: string) => (await list(w)).items.find((r) => r.id === id)

const lockThrough = (tx: DbOrTx, w: ManualWorld, on: string) =>
  tx.execute(sql`update books_settings set locked_through = ${on}
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)

describe('a draft that came back', () => {
  it('shows who sent it back, their note and when, on the row and the sheet', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      expect((await rowOf(w, draft.id))?.cameBack).toBeNull()
      await reject(w.ctx.musa, requestId, 'Wrong prepayment account')
      const row = await rowOf(w, draft.id)
      expect(row).toMatchObject({
        status: 'draft',
        cameBack: { kind: 'rejected', by: 'Musa Danjuma', note: 'Wrong prepayment account' },
      })
      expect(Number.isNaN(Date.parse(row?.cameBack?.at ?? ''))).toBe(false)
      expect((await getDraft(w.ctx.aisha, draft.id)).cameBack).toEqual({
        kind: 'rejected',
        by: 'Musa Danjuma',
        note: 'Wrong prepayment account',
      })
    }))

  it('names the maker on a cancelled request, and no one on one that timed out', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const cancelled = await sentJournal(w)
      await cancelRequest(w.ctx.aisha, cancelled.requestId)
      const timedOut = await sentJournal(w, { description: 'Second prepayment' })
      await expireDue(tx, new Date(Date.now() + 8 * 86_400_000), w.org.id)
      expect((await rowOf(w, cancelled.draft.id))?.cameBack).toMatchObject({
        kind: 'cancelled',
        by: 'Aisha Bello',
        note: null,
      })
      expect((await rowOf(w, timedOut.draft.id))?.cameBack).toMatchObject({
        kind: 'expired',
        by: null,
        note: null,
      })
    }))

  it('carries what went out of date, from its own organization’s audit only', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await lockThrough(tx, w, '2026-12-31')
      await approve(w.ctx.musa, requestId).catch(() => {})
      const row = await rowOf(w, draft.id)
      expect(row?.cameBack).toMatchObject({ kind: 'stale', by: null })
      expect(row?.cameBack?.note).toContain('locked')
      // Another organization's audit naming the same request is never read.
      const other = await manualWorld(tx)
      await tx.execute(sql`insert into audit_events (organization_id, actor_name, action,
          target_type, target_id, target_label, metadata)
        values (${other.org.id}, 'System', 'approval.expired', 'journal_draft', ${draft.id},
          'Planted', ${JSON.stringify({ approvalRequestId: requestId, note: 'Theirs' })}::jsonb)`)
      expect((await rowOf(w, draft.id))?.cameBack?.note).not.toBe('Theirs')
    }))

  it('shows nothing on a sent draft, or on one never sent', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft } = await sentJournal(w)
      const items = (await list(w)).items
      expect(items.find((r) => r.id === draft.id)).toMatchObject({ status: 'sent', cameBack: null })
      expect(items.every((r) => r.cameBack === null)).toBe(true)
    }))
})
