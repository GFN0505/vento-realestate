import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { setLockForTest } from '@/test/lock-books'
import { cr, DAY, dr, writeEntry } from '../ledger.test-world'
import { saveDraft } from './draft'
import { approve, draftInput, manualWorld, sentJournal } from './manual.test-world'

// 0099 and 0100's database guards on manual journals (Finance slice 5 plan §3), hit with raw SQL
// so a path that skips the services still can't: drafts only move forward, a sent draft's content
// is frozen, posted and discarded drafts are closed, nothing is deleted, lines change only on a
// draft, a draft's date stays open, and a manual journal entry always names its approval.

/** The statement's error message, or null when it ran. */
async function refused(tx: DbOrTx, query: ReturnType<typeof sql>): Promise<string | null> {
  await tx.execute(sql`savepoint guard`)
  try {
    await tx.execute(query)
    await tx.execute(sql`release savepoint guard`)
    return null
  } catch (error) {
    await tx.execute(sql`rollback to savepoint guard`)
    const cause = (error as { cause?: { message?: string } }).cause
    return cause?.message ?? (error as Error).message
  }
}

describe('journal_drafts guards', () => {
  it('only inserts drafts, and never deletes or truncates', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await saveDraft(w.ctx.aisha, draftInput(w))
      expect(
        await refused(
          tx,
          sql`insert into journal_drafts (organization_id, entity_id, client_key, status,
            entry_on, description, created_by_user_id)
          values (${w.org.id}, ${w.victoria.id}, ${randomUUID()}, 'sent', ${DAY}, 'x',
            ${w.aisha.user.id})`,
        ),
      ).not.toBeNull()
      expect(
        await refused(tx, sql`delete from journal_drafts where id = ${draft.id}`),
      ).not.toBeNull()
      // Read from pg_trigger, not run: TRUNCATE's ACCESS EXCLUSIVE locks (and, since slice 14,
      // its cascade to unmatched_money and bank_statement_lines) deadlock parallel test files.
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining(['journal_drafts', 'journal_draft_lines']),
      )
    }))

  it("freezes a sent draft's content and lines, and lets it only come back or post", () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft } = await sentJournal(w)
      expect(
        await refused(
          tx,
          sql`update journal_drafts set description = 'Changed' where id = ${draft.id}`,
        ),
      ).not.toBeNull()
      expect(
        await refused(tx, sql`update journal_drafts set total_debits = 1 where id = ${draft.id}`),
      ).not.toBeNull()
      expect(
        await refused(
          tx,
          sql`update journal_drafts set status = 'discarded' where id = ${draft.id}`,
        ),
      ).not.toBeNull()
      expect(
        await refused(
          tx,
          sql`update journal_draft_lines set memo = 'Changed' where draft_id = ${draft.id}`,
        ),
      ).not.toBeNull()
      expect(
        await refused(tx, sql`delete from journal_draft_lines where draft_id = ${draft.id}`),
      ).not.toBeNull()
      expect(
        await refused(
          tx,
          sql`update journal_drafts set created_by_user_id = ${w.musa.user.id} where id = ${draft.id}`,
        ),
      ).not.toBeNull()
    }))

  it("posts a draft only onto its own entry, and freezes a sent draft's editors", () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft } = await sentJournal(w)
      const other = await writeEntry(tx, w.org, {
        entityId: w.victoria.id,
        lines: [dr(w.prepaid, '100.00'), cr(await w.accountId('6900'), '100.00')],
      })
      expect(
        await refused(
          tx,
          sql`update journal_drafts set status = 'posted', entry_id = ${other.id},
            posted_at = now() where id = ${draft.id}`,
        ),
      ).toContain('names the entry it posted')
      expect(
        await refused(
          tx,
          sql`update journal_drafts set status = 'posted', posted_at = now() where id = ${draft.id}`,
        ),
      ).toContain('names the entry it posted')
      expect(
        await refused(
          tx,
          sql`update journal_drafts set editor_user_ids = '{}' where id = ${draft.id}`,
        ),
      ).toContain('keeps what was sent')
    }))

  it('closes a posted draft for good', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await approve(w.ctx.owner, requestId)
      expect(
        await refused(tx, sql`update journal_drafts set status = 'draft' where id = ${draft.id}`),
      ).not.toBeNull()
      expect(
        await refused(tx, sql`update journal_drafts set reason = 'x' where id = ${draft.id}`),
      ).not.toBeNull()
    }))

  it("refuses a draft's date in a locked month or before the books start", () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await saveDraft(w.ctx.aisha, draftInput(w))
      expect(
        await refused(
          tx,
          sql`update journal_drafts set entry_on = '2026-11-01' where id = ${draft.id}`,
        ),
      ).not.toBeNull()
      await setLockForTest(tx, w.org, w.victoria.id, '2026-12-31')
      expect(
        await refused(
          tx,
          sql`update journal_drafts set entry_on = '2026-12-16' where id = ${draft.id}`,
        ),
      ).not.toBeNull()
    }))
})

describe('journal_entries_manual_approved', () => {
  it('refuses a manual journal entry with no approval request', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await tx.execute(sql`savepoint guard`)
      await expect(
        writeEntry(tx, w.org, {
          entityId: w.victoria.id,
          sourceType: 'manual_journal',
          lines: [dr(w.prepaid, '100.00'), cr(w.wemaAccount, '100.00')],
        }),
      ).rejects.toThrow()
      await tx.execute(sql`rollback to savepoint guard`)
    }))
})
