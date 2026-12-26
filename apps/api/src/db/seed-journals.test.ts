import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { approvalRequests, journalDraftLines, journalDrafts } from './schema'
import { seedBooks } from './seed-books'
import { SEED_JOURNAL_KEY, seedJournals } from './seed-journals'
import { seedLedger } from './seed-ledger'
import { threadWorld } from './seed-thread.test-world'

// The golden thread's manual journal (seed-journals.ts): Aisha's prepaid insurance for Victoria
// Gardens, sent through the real service and waiting for approval, with Aisha kept out; once only.

describe('seedJournals', { timeout: 180_000 }, () => {
  it('sends the prepaid insurance journal for approval once, through the real service', () =>
    withRollback(async (tx) => {
      const w = await threadWorld(tx)
      await seedLedger(tx, { organizationId: w.org.id, owner: w.org.owner })
      const people = { organizationId: w.org.id, aisha: w.aisha.user, storage: w.storage }
      await seedBooks(tx, { ...people, owner: w.org.owner })
      expect(await seedJournals(tx, people)).toEqual({ waiting: 1 })
      expect(await seedJournals(tx, people)).toEqual({ waiting: 1 })

      const drafts = await tx
        .select()
        .from(journalDrafts)
        .where(eq(journalDrafts.organizationId, w.org.id))
      expect(drafts).toHaveLength(1)
      const [draft] = drafts
      expect(draft).toMatchObject({
        clientKey: SEED_JOURNAL_KEY,
        status: 'sent',
        totalDebits: '1250000.00',
        lineCount: 2,
        createdByUserId: w.aisha.user.id,
        sentByUserId: w.aisha.user.id,
      })
      const lines = await tx
        .select({ debit: journalDraftLines.debit, credit: journalDraftLines.credit })
        .from(journalDraftLines)
        .where(eq(journalDraftLines.draftId, draft?.id ?? ''))
      expect(lines).toEqual([
        { debit: '1250000.00', credit: '0.00' },
        { debit: '0.00', credit: '1250000.00' },
      ])
      const [request] = await tx
        .select()
        .from(approvalRequests)
        .where(eq(approvalRequests.id, draft?.approvalRequestId ?? ''))
      expect(request).toMatchObject({
        actionKey: 'finance.journal.post',
        status: 'pending',
        makerUserId: w.aisha.user.id,
      })
      expect(request?.excludedUserIds).toContain(w.aisha.user.id)
    }))
})
