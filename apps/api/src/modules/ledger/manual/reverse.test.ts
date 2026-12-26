import { ORPCError } from '@orpc/server'
import {
  beforeOriginalMessage,
  isReversalMessage,
  JOURNAL_DATE_IN_FUTURE_MESSAGE,
  REVERSAL_WAITING_MESSAGE,
  reversalDrafterExcluded,
  reversalEditorExcluded,
  reversalSenderExcluded,
  reverseAccountOffMessage,
  reverseAccountSwitchedOffMessage,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { approvalPlugins } from '@/approvals/registry'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, auditEvents, journalEntries } from '@/db/schema'
import { withRollback } from '@/test/db'
import { contextFor, createCustomRole, createMember, createOrganization } from '@/test/factories'
import { rawPair } from '../ledger.raw.test-world'
import { DAY, settle } from '../ledger.test-world'
import { getEntry } from '../views/entry'
import { saveDraft } from './draft'
import { JOURNAL_ACTION } from './keys'
import {
  approve,
  draftInput,
  type ManualWorld,
  manualWorld,
  postedEntry,
  postedJournal,
  reject,
  reverseInput,
} from './manual.test-world'
import { reverseEntry } from './reverse'
import { reversalDescription } from './reverse-approval'
import { sendDraft } from './send'

// Reverse journal (Finance slice 5 plan §5 "Reverse", §9; owner Q3, Q8): asked for with a reason
// and a date, approved by someone other than the requester and the journal's drafter, posted as
// the exact mirror under (manual_journal, draft, reversed), once; every refusal at request, and
// execute re-checking what moved since.

const plugin = approvalPlugins()[JOURNAL_ACTION]

const refusal = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (error) {
    if (error instanceof ORPCError) {
      const data = (error.data ?? {}) as { reason?: string; field?: string }
      return { code: error.code, reason: data.reason, field: data.field, message: error.message }
    }
    throw error
  }
  throw new Error('expected a refusal')
}

/** Locks must end a month (books_settings_locked); null opens the books again. */
const lockThrough = (tx: DbOrTx, w: ManualWorld, on: string | null) =>
  tx.execute(sql`update books_settings set locked_through = ${on}
    where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`)

const switchOff = (tx: DbOrTx, w: ManualWorld, accountId: string) =>
  tx.execute(sql`insert into ledger_account_companies
      (organization_id, entity_id, account_id, switched_off_at, switched_off_by_user_id)
    values (${w.org.id}, ${w.victoria.id}, ${accountId}, now(), ${w.org.owner.id})
    on conflict (organization_id, entity_id, account_id)
    do update set switched_off_at = now(), switched_off_by_user_id = ${w.org.owner.id}`)

/** Archived past the chart's guards, as a forgotten path might leave it. */
async function archive(tx: DbOrTx, accountId: string) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update ledger_accounts set archived_at = now(),
    archived_by_user_id = created_by_user_id where id = ${accountId}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

async function reversalOf(tx: DbOrTx, orgId: string, entryId: string) {
  return tx
    .select()
    .from(journalEntries)
    .where(
      and(eq(journalEntries.organizationId, orgId), eq(journalEntries.reversesEntryId, entryId)),
    )
}

async function requestStatus(tx: DbOrTx, requestId: string) {
  const [r] = await tx
    .select({ status: approvalRequests.status, exclusions: approvalRequests.exclusions })
    .from(approvalRequests)
    .where(eq(approvalRequests.id, requestId))
  return r
}

async function waitingId(w: ManualWorld, entryId: string) {
  const entry = await getEntry(w.ctx.aisha, entryId)
  const id = entry.reversal?.waitingRequestId
  if (!id) throw new Error('no reversal waiting')
  return id
}

describe('Reverse journal', () => {
  it('posts the exact mirror, dated the day picked, with the reason, after someone else approves', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      expect((await getEntry(w.ctx.aisha, posted.entryId)).reversal).toEqual({
        waitingRequestId: null,
        canReverse: true,
      })
      const on = '2026-12-20'
      const asked = await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId, { on }))
      expect(asked.notice).toBeTruthy()
      // Waiting: nothing posted, and the entry says so.
      const requestId = await waitingId(w, posted.entryId)
      expect((await getEntry(w.ctx.aisha, posted.entryId)).reversal).toEqual({
        waitingRequestId: requestId,
        canReverse: false,
      })
      expect(await reversalOf(tx, w.org.id, posted.entryId)).toEqual([])
      // Aisha asked and drafted it: she can't approve. Musa can.
      await expect(approve(w.ctx.aisha, requestId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      const decided = await approve(w.ctx.musa, requestId)
      const [mirror] = await reversalOf(tx, w.org.id, posted.entryId)
      expect(mirror).toMatchObject({
        entityId: w.victoria.id,
        entryDate: on,
        sourceType: 'manual_journal',
        sourceId: posted.draftId,
        event: 'reversed',
        reason: 'Posted twice',
        approvalRequestId: requestId,
        postedByUserId: w.aisha.user.id,
        number: posted.number + 1,
        description: 'Reversal of JE-0001: Prepaid site insurance',
      })
      // The approver's toast, once committed (the router runs afterCommit).
      const after = await decided.afterCommit?.({} as never)
      expect(after?.notice).toBe('JE-0002 reverses JE-0001')
      // Line for line, sides swapped; the mirror guard agrees at commit.
      const lines = await tx.execute<{ position: number; o: string; r: string }>(sql`
        select o.position, o.debit::text || '/' || o.credit::text as o,
          r.credit::text || '/' || r.debit::text as r
        from journal_lines o join journal_lines r on r.entry_id = ${mirror?.id ?? ''}
          and r.position = o.position and r.account_id = o.account_id
          and r.collection_account_id is not distinct from o.collection_account_id
        where o.entry_id = ${posted.entryId} order by o.position`)
      expect(lines.rows.map((l) => l.o === l.r)).toEqual([true, true])
      await settle(tx)
      // Reversed: no second reversal offered; the reversal itself offers none.
      expect((await getEntry(w.ctx.aisha, posted.entryId)).reversal).toEqual({
        waitingRequestId: null,
        canReverse: false,
      })
      expect((await getEntry(w.ctx.aisha, mirror?.id ?? '')).reversal).toBeNull()
      const audits = await tx
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, posted.entryId)),
        )
      expect(
        audits
          .map((a) => a.action)
          .filter((a) => a.startsWith('finance.'))
          .sort(),
      ).toEqual(['finance.journal.reversal_requested', 'finance.journal.reversed'])
      expect(audits.find((a) => a.action === 'finance.journal.reversed')?.metadata).toMatchObject({
        number: 'JE-0002',
        reverses: 'JE-0001',
        entryOn: on,
        reason: 'Posted twice',
        totalDebits: '1250000.00',
      })
    }))

  it('keeps the requester and the journal’s drafter out when someone else asks', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await reverseEntry(w.ctx.musa, reverseInput(posted.entryId))
      const requestId = await waitingId(w, posted.entryId)
      const request = await requestStatus(tx, requestId)
      expect(request?.exclusions).toEqual(
        expect.arrayContaining([
          { userId: w.aisha.user.id, reason: reversalDrafterExcluded('JE-0001') },
        ]),
      )
      await expect(approve(w.ctx.musa, requestId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(approve(w.ctx.aisha, requestId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await approve(w.ctx.owner, requestId)
      expect(await reversalOf(tx, w.org.id, posted.entryId)).toHaveLength(1)
    }))

  it('keeps out everyone who wrote the journal: its drafter, its sender and its editors', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      // Bola drafts, Musa changes it, Aisha sends it, Olumide approves it.
      const draft = await saveDraft(w.ctx.bola, draftInput(w))
      const changed = await saveDraft(w.ctx.musa, {
        ...draftInput(w),
        id: draft.id,
        version: draft.version,
      })
      const sent = await sendDraft(w.ctx.aisha, {
        ...draftInput(w),
        id: draft.id,
        version: changed.version,
        note: 'Paid in advance',
      })
      await approve(w.ctx.owner, sent.draft.waiting?.requestId ?? '')
      const [entry] = await postedEntry(tx, w.org.id, draft.id)
      const tunde = await createMember(tx, w.org, { role: 'finance', name: 'Tunde Ola' })
      await reverseEntry(await contextFor(tx, tunde.user, w.org), reverseInput(entry?.id ?? ''))
      const requestId = await waitingId(w, entry?.id ?? '')
      expect((await requestStatus(tx, requestId))?.exclusions).toEqual([
        { userId: w.bola.user.id, reason: reversalDrafterExcluded('JE-0001') },
        { userId: w.aisha.user.id, reason: reversalSenderExcluded('JE-0001') },
        { userId: w.musa.user.id, reason: reversalEditorExcluded('JE-0001') },
      ])
      for (const ctx of [w.ctx.aisha, w.ctx.musa]) {
        await expect(approve(ctx, requestId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      }
      // Bola has no Accounting approve at all, so the request isn't hers to see.
      await expect(approve(w.ctx.bola, requestId)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await approve(w.ctx.owner, requestId)
      expect(await reversalOf(tx, w.org.id, entry?.id ?? '')).toHaveLength(1)
    }))

  it('refuses a control-account journal to a maker without Accounting approve, and posts it for one with it', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const payables = await w.accountId('2100')
      const posted = await postedJournal(w, {
        reason: 'Correcting a supplier balance',
        lines: [
          { accountId: payables, side: 'debit', amount: '5000.00' },
          { accountId: w.wemaAccount, side: 'credit', amount: '5000.00' },
        ],
      })
      expect((await getEntry(w.ctx.bola, posted.entryId)).reversal?.canReverse).toBe(false)
      await expect(
        refusal(reverseEntry(w.ctx.bola, reverseInput(posted.entryId))),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'control_account' })
      expect((await getEntry(w.ctx.musa, posted.entryId)).reversal?.canReverse).toBe(true)
      await reverseEntry(w.ctx.musa, reverseInput(posted.entryId))
      await approve(w.ctx.owner, await waitingId(w, posted.entryId))
      expect(await reversalOf(tx, w.org.id, posted.entryId)).toHaveLength(1)
    }))

  it('describes the reversal to approvers: the journal, the date, the swapped lines and the reason', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      const described = await plugin.describe(tx, w.ctx.owner, {
        kind: 'reverse',
        entryId: posted.entryId,
        on: DAY,
        reason: 'Posted twice',
      })
      expect(described.entityId).toBe(w.victoria.id)
      expect(described.summary).toMatchObject({
        title: 'Reverse JE-0001 · Prepaid site insurance',
        recordLabel: w.victoria.name,
        recordLink: `/finance/accounting/journals/${posted.entryId}?entity=${w.victoria.id}`,
        amount: { value: '1250000.00', currency: 'NGN', ngnValue: '1250000.00' },
        actionLabel: 'Approve reversal',
      })
      // Prepayments was debited, so the reversal credits it, and debits the bank back.
      expect(described.summary.changes.map((c) => [c.field, c.after])).toEqual([
        ['Company', w.victoria.name],
        ['Journal', 'JE-0001 of 15 Dec 2026'],
        ['Reversal date', '15 Dec 2026'],
        ['Description', 'Prepaid site insurance'],
        ['Cr 1240 Prepayments', '₦1,250,000.00 · Site insurance'],
        ['Dr 1100-01 Wema Bank ··6789', '₦1,250,000.00'],
        ['Balanced', 'Yes'],
        ['Reason', 'Posted twice'],
      ])
    }))

  it('refuses a second request while one waits, and any after the reversal posted', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))
      await expect(
        refusal(reverseEntry(w.ctx.musa, reverseInput(posted.entryId))),
      ).resolves.toMatchObject({
        code: 'CONFLICT',
        reason: 'reversal_waiting',
        message: REVERSAL_WAITING_MESSAGE,
      })
      await approve(w.ctx.musa, await waitingId(w, posted.entryId))
      await expect(
        refusal(reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))),
      ).resolves.toMatchObject({
        code: 'CONFLICT',
        reason: 'already_reversed',
        message: 'JE-0001 is already reversed by JE-0002.',
      })
      const [mirror] = await reversalOf(tx, w.org.id, posted.entryId)
      await expect(
        refusal(reverseEntry(w.ctx.aisha, reverseInput(mirror?.id ?? ''))),
      ).resolves.toMatchObject({
        code: 'CONFLICT',
        reason: 'is_reversal',
        message: isReversalMessage('JE-0002'),
      })
    }))

  it('can be asked again after a rejection, which leaves the entry as it was', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))
      const first = await waitingId(w, posted.entryId)
      await reject(w.ctx.musa, first, 'It was posted once only')
      expect(await reversalOf(tx, w.org.id, posted.entryId)).toEqual([])
      expect((await getEntry(w.ctx.aisha, posted.entryId)).reversal).toEqual({
        waitingRequestId: null,
        canReverse: true,
      })
      await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))
      expect(await waitingId(w, posted.entryId)).not.toBe(first)
    }))

  it('refuses dates in the future, before the journal, and in a locked month', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      const ask = (on: string) =>
        refusal(reverseEntry(w.ctx.aisha, reverseInput(posted.entryId, { on })))
      await expect(ask('2099-01-04')).resolves.toMatchObject({
        code: 'BAD_REQUEST',
        reason: 'date_in_future',
        field: 'date',
        message: JOURNAL_DATE_IN_FUTURE_MESSAGE,
      })
      await expect(ask('2026-12-14')).resolves.toMatchObject({
        code: 'BAD_REQUEST',
        reason: 'before_original',
        field: 'date',
        message: beforeOriginalMessage('15 Dec 2026'),
      })
      await lockThrough(tx, w, '2026-12-31')
      await expect(ask('2026-12-20')).resolves.toMatchObject({
        code: 'CONFLICT',
        reason: 'books_locked',
      })
      // Open again, it can be asked for; nothing was asked for by the refusals.
      await lockThrough(tx, w, null)
      await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId, { on: '2026-12-20' }))
      const pending = await tx
        .select({ id: approvalRequests.id })
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.organizationId, w.org.id),
            eq(approvalRequests.subjectId, posted.entryId),
          ),
        )
      expect(pending).toHaveLength(1)
    }))

  it('refuses an archived or switched-off account at request', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await switchOff(tx, w, w.prepaid)
      await expect(
        refusal(reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))),
      ).resolves.toMatchObject({
        code: 'CONFLICT',
        reason: 'account_off',
        message: reverseAccountSwitchedOffMessage('1240 Prepayments', w.victoria.name),
      })
      await archive(tx, w.prepaid)
      await expect(
        refusal(reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))),
      ).resolves.toMatchObject({
        code: 'CONFLICT',
        reason: 'account_off',
        message: reverseAccountOffMessage('1240 Prepayments'),
      })
    }))

  it('refuses an account that now needs a detail the journal’s line doesn’t name', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update ledger_accounts set required_dimensions = '{project}'
        where id = ${w.prepaid}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(
        refusal(reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'account_dimension' })
    }))

  it('expires, rather than posts, when the month was locked or an account archived since', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const locked = await postedJournal(w)
      await reverseEntry(w.ctx.aisha, reverseInput(locked.entryId))
      const lockedRequest = await waitingId(w, locked.entryId)
      await lockThrough(tx, w, '2026-12-31')
      await expect(refusal(approve(w.ctx.musa, lockedRequest))).resolves.toMatchObject({
        code: 'CONFLICT',
      })
      expect((await requestStatus(tx, lockedRequest))?.status).toBe('expired')
      expect(await reversalOf(tx, w.org.id, locked.entryId)).toEqual([])
      await lockThrough(tx, w, null)
      const archived = await postedJournal(w, { description: 'Second prepayment' })
      await reverseEntry(w.ctx.aisha, reverseInput(archived.entryId))
      const archivedRequest = await waitingId(w, archived.entryId)
      await archive(tx, w.prepaid)
      await expect(refusal(approve(w.ctx.musa, archivedRequest))).resolves.toMatchObject({
        code: 'CONFLICT',
      })
      expect((await requestStatus(tx, archivedRequest))?.status).toBe('expired')
      expect(await reversalOf(tx, w.org.id, archived.entryId)).toEqual([])
    }))

  it('expires when the requester was taken out of the company or limited to projects', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      await reverseEntry(w.ctx.aisha, reverseInput(posted.entryId))
      const requestId = await waitingId(w, posted.entryId)
      const moved = await contextFor(tx, w.aisha.user, w.org)
      for (const member of [
        { ...moved.member, entityIds: [w.parkview.id] },
        { ...moved.member, projectIds: [w.project.id] },
      ]) {
        await expect(
          plugin.execute(
            tx,
            { ...moved, member },
            { kind: 'reverse', entryId: posted.entryId, on: DAY, reason: 'Posted twice' },
            { approvalRequestId: requestId } as never,
          ),
        ).rejects.toMatchObject({ name: 'StaleError' })
      }
      expect(await reversalOf(tx, w.org.id, posted.entryId)).toEqual([])
    }))

  it('finds no system entry, none in another organization, and none outside the maker’s companies', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      const system = await rawPair(tx, w.org, {
        entityId: w.victoria.id,
        sourceType: 'receipt',
        event: 'recorded',
        debit: w.prepaid,
        credit: w.prepaid,
      })
      await expect(
        // Unparsed: a raw entry's id is v4, which the API would refuse before the service.
        refusal(reverseEntry(w.ctx.aisha, { entryId: system.id, on: DAY, reason: 'Posted twice' })),
      ).resolves.toMatchObject({ code: 'NOT_FOUND' })
      const other = await createOrganization(tx)
      const stranger = await contextFor(tx, other.owner, other)
      const parkviewOnly = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const scoped = await contextFor(tx, parkviewOnly.user, w.org)
      for (const ctx of [stranger, scoped]) {
        await expect(
          refusal(reverseEntry(ctx, reverseInput(posted.entryId))),
        ).resolves.toMatchObject({ code: 'NOT_FOUND' })
        await expect(
          plugin.appliesTo(tx, ctx, { type: 'journal_entry', id: posted.entryId }),
        ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
    }))

  it('offers Reverse journal only to members with Accounting create', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const posted = await postedJournal(w)
      const reader = await createCustomRole(tx, w.org, {
        name: 'Ledger reader',
        permissions: { accounting: ['view'] },
      })
      const ada = await createMember(tx, w.org, { role: 'viewer', roleId: reader.id })
      const ctx = await contextFor(tx, ada.user, w.org)
      expect((await getEntry(ctx, posted.entryId)).reversal).toEqual({
        waitingRequestId: null,
        canReverse: false,
      })
      expect((await getEntry(w.ctx.bola, posted.entryId)).reversal?.canReverse).toBe(true)
    }))

  it('keeps the reversal’s description within the entry’s 200 characters', () => {
    const text = reversalDescription({ number: 231, description: 'x'.repeat(200) })
    expect(text).toHaveLength(200)
    expect(text.startsWith('Reversal of JE-0231: ')).toBe(true)
  })
})
