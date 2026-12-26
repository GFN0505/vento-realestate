import { ORPCError } from '@orpc/server'
import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { approvalRequests, auditEvents, journalDrafts, ledgerAccounts } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { withRollback } from '@/test/db'
import { contextFor, createMember, createOrganization, ledgerReady } from '@/test/factories'
import { bankAccount, DAY, START } from '../ledger.test-world'
import { discardDraft, saveDraft } from './draft'
import {
  approve,
  draftInput,
  manualWorld,
  postedEntry,
  prepaidLines,
  reject,
  sendInput,
  sentJournal,
} from './manual.test-world'
import { getDraft, listDrafts } from './read'
import { sendDraft } from './send'

// Manual journals end to end (Finance slice 5 plan §5, §9): save, send, approve and post as one
// balanced entry in the company's ledger; every refusal at save and at send; who can't approve;
// a rejected journal coming back as a draft; execute re-checking what changed since it was sent.

/** The month-end lock moved on, as Books settings would (slice 6 locks months). */
const lockThrough = (tx: DbOrTx, orgId: string, entityId: string, on: string) =>
  tx.execute(sql`update books_settings set locked_through = ${on}
    where organization_id = ${orgId} and entity_id = ${entityId}`)

const refusal = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (error) {
    if (error instanceof ORPCError) {
      const data = (error.data ?? {}) as { reason?: string; position?: number; field?: string }
      return { code: error.code, reason: data.reason, position: data.position, field: data.field }
    }
    throw error
  }
  throw new Error('expected a refusal')
}

describe('manual journals: save', () => {
  it('saves a draft, audited with codes and totals, and the client key returns the same one', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const input = draftInput(w)
      const draft = await saveDraft(w.ctx.aisha, input)
      expect(draft).toMatchObject({
        status: 'draft',
        entryOn: DAY,
        balanced: true,
        totals: { debits: '1250000.00', credits: '1250000.00', difference: '0.00' },
        createdBy: 'Aisha Bello',
        problems: [],
      })
      expect(draft.lines.map((l) => [l.code, l.side, l.ngn, l.currency])).toEqual([
        ['1240', 'debit', '1250000.00', 'NGN'],
        [expect.stringMatching(/^1100-/), 'credit', '1250000.00', 'NGN'],
      ])
      const again = await saveDraft(w.ctx.aisha, input)
      expect(again.id).toBe(draft.id)
      const audits = await tx
        .select({ action: auditEvents.action, after: auditEvents.after })
        .from(auditEvents)
        .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, draft.id)))
      expect(audits.map((a) => a.action)).toEqual(['finance.journal.drafted'])
      expect(JSON.stringify(audits[0]?.after)).not.toContain('Site insurance')
    }))

  it('keeps an unbalanced draft but lists why it cannot be sent', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const lines = prepaidLines(w)
      const [first, second] = lines
      if (!first || !second) throw new Error('lines')
      const draft = await saveDraft(
        w.ctx.aisha,
        draftInput(w, { lines: [first, { ...second, amount: '1249999.99' }] }),
      )
      expect(draft.balanced).toBe(false)
      expect(draft.totals.difference).toBe('0.01')
      expect(draft.problems.map((p) => p.field)).toContain('amount')
      await expect(
        refusal(
          sendDraft(w.ctx.aisha, {
            ...sendInput(w),
            id: draft.id,
            version: draft.version,
            lines: draft.lines.map((l) => ({
              accountId: l.accountId,
              side: l.side,
              amount: l.amount,
            })),
          }),
        ),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'not_balanced' })
    }))

  it('refuses a date in the future, before the books start, and in a company not started', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const tomorrow = addDays(lagosTodayIso(), 1)
      await expect(
        refusal(saveDraft(w.ctx.aisha, draftInput(w, { entryOn: tomorrow }))),
      ).resolves.toMatchObject({ code: 'BAD_REQUEST', reason: 'date_in_future', field: 'date' })
      await expect(
        refusal(saveDraft(w.ctx.aisha, draftInput(w, { entryOn: START }))),
      ).resolves.toMatchObject({ code: 'CONFLICT', field: 'date' })
      await expect(
        refusal(saveDraft(w.ctx.aisha, draftInput(w, { entityId: w.parkview.id }))),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'books_not_started' })
    }))

  it('refuses a date in a locked month (period lock)', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await lockThrough(tx, w.org.id, w.victoria.id, '2026-12-31')
      await expect(refusal(saveDraft(w.ctx.aisha, draftInput(w)))).resolves.toMatchObject({
        code: 'CONFLICT',
        reason: 'books_locked',
        field: 'date',
      })
    }))

  it('names the line and field it refuses', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const parkviewBank = await tx
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.collectionAccountId, w.access))
      const [first] = prepaidLines(w)
      if (!first || !parkviewBank[0]) throw new Error('setup')
      // Another company's bank account isn't one of Victoria's.
      const other = await refusal(
        saveDraft(
          w.ctx.aisha,
          draftInput(w, {
            lines: [first, { accountId: parkviewBank[0].id, side: 'credit', amount: '1250000.00' }],
          }),
        ),
      )
      expect(other.position).toBe(2)
      // A naira line can't carry a rate.
      const fx = await refusal(
        saveDraft(
          w.ctx.aisha,
          draftInput(w, {
            lines: [
              { ...first, fx: { rate: '1500', source: 'cbn_official', date: DAY } },
              { accountId: w.wemaAccount, side: 'credit', amount: '1250000.00' },
            ],
          }),
        ),
      )
      expect(fx).toMatchObject({
        code: 'BAD_REQUEST',
        reason: 'fx_not_needed',
        position: 1,
        field: 'rate',
      })
    }))

  it('needs Accounting approve to draft on a control account, and a reason to send it', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const payables = await w.accountId('2100')
      const lines = [
        { accountId: payables, side: 'debit' as const, amount: '5000.00' },
        { accountId: w.wemaAccount, side: 'credit' as const, amount: '5000.00' },
      ]
      await expect(refusal(saveDraft(w.ctx.bola, draftInput(w, { lines })))).resolves.toMatchObject(
        { code: 'CONFLICT', reason: 'control_account', position: 1 },
      )
      await expect(refusal(sendDraft(w.ctx.aisha, sendInput(w, { lines })))).resolves.toMatchObject(
        { code: 'BAD_REQUEST', reason: 'reason_required', field: 'reason' },
      )
      const sent = await sendDraft(
        w.ctx.aisha,
        sendInput(w, { lines, reason: 'Correcting a receipt posted to the wrong buyer' }),
      )
      expect(sent.draft.status).toBe('sent')
    }))

  it('refuses a draft with one line at send and discards a draft once', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const [first] = prepaidLines(w)
      if (!first) throw new Error('lines')
      await expect(
        refusal(sendDraft(w.ctx.aisha, sendInput(w, { lines: [first] }))),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'too_few_lines' })
      const draft = await saveDraft(w.ctx.aisha, draftInput(w))
      await discardDraft(w.ctx.musa, { id: draft.id, version: draft.version })
      const [row] = await tx.select().from(journalDrafts).where(eq(journalDrafts.id, draft.id))
      expect(row?.status).toBe('discarded')
      await expect(
        refusal(
          saveDraft(w.ctx.aisha, { ...draftInput(w), id: draft.id, version: row?.version ?? 0 }),
        ),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'draft_closed' })
    }))

  it('refuses a stale version', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await saveDraft(w.ctx.aisha, draftInput(w))
      await saveDraft(w.ctx.musa, { ...draftInput(w), id: draft.id, version: draft.version })
      await expect(
        refusal(saveDraft(w.ctx.aisha, { ...draftInput(w), id: draft.id, version: draft.version })),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'stale' })
    }))
})

describe('manual journals: send, approve, post', () => {
  it('posts one balanced entry in the company, numbered, linked to its approval', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      expect(draft).toMatchObject({ status: 'sent', sentBy: 'Aisha Bello' })
      const result = await approve(w.ctx.owner, requestId)
      // The router swaps the engine's notice for the plug-in's after commit (runAfterCommit).
      const mailer = createMemoryTransport()
      const after = await result.afterCommit?.({ db: tx, mailer, organizationId: w.org.id })
      expect(after?.notice).toMatch(/^JE-\d+ posted for Victoria Gardens Dev\. Ltd/)
      const [entry, ...more] = await postedEntry(tx, w.org.id, draft.id)
      expect(more).toHaveLength(0)
      expect(entry).toMatchObject({
        entity_id: w.victoria.id,
        entry_date: DAY,
        approval_request_id: requestId,
        debits: '1250000.00',
        credits: '1250000.00',
        lines: 2,
      })
      const posted = await getDraft(w.ctx.aisha, draft.id)
      expect(posted).toMatchObject({ status: 'posted', waiting: null })
      expect(posted.entry?.id).toBe(entry?.id)
      const actions = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(and(eq(auditEvents.organizationId, w.org.id), eq(auditEvents.targetId, draft.id)))
      expect(actions.map((a) => a.action)).toEqual(
        expect.arrayContaining(['finance.journal.requested', 'finance.journal.posted']),
      )
    }))

  it('keeps the drafter and the sender from approving', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await saveDraft(w.ctx.aisha, draftInput(w))
      const sent = await sendDraft(w.ctx.musa, {
        ...sendInput(w),
        id: draft.id,
        version: draft.version,
      })
      const requestId = sent.draft.waiting?.requestId ?? ''
      await expect(refusal(approve(w.ctx.aisha, requestId))).resolves.toMatchObject({
        code: 'FORBIDDEN',
      })
      await expect(refusal(approve(w.ctx.musa, requestId))).resolves.toMatchObject({
        code: 'FORBIDDEN',
      })
      await approve(w.ctx.owner, requestId)
      expect(await postedEntry(tx, w.org.id, draft.id)).toHaveLength(1)
    }))

  it('refuses a sent draft being changed or discarded', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft } = await sentJournal(w)
      await expect(
        refusal(saveDraft(w.ctx.musa, { ...draftInput(w), id: draft.id, version: draft.version })),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'draft_sent' })
      await expect(
        refusal(discardDraft(w.ctx.musa, { id: draft.id, version: draft.version })),
      ).resolves.toMatchObject({ code: 'CONFLICT', reason: 'draft_sent' })
    }))

  it('comes back as a draft when rejected, with who and why, and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await reject(w.ctx.owner, requestId, 'Split it across the two policies')
      const back = await getDraft(w.ctx.aisha, draft.id)
      expect(back).toMatchObject({
        status: 'draft',
        waiting: null,
        cameBack: {
          kind: 'rejected',
          by: 'Olumide Bankole',
          note: 'Split it across the two policies',
        },
      })
      expect(back.lines).toHaveLength(2)
      expect(await postedEntry(tx, w.org.id, draft.id)).toHaveLength(0)
      // Sent again, it waits on a new request.
      const again = await sendDraft(w.ctx.aisha, {
        ...sendInput(w),
        id: back.id,
        version: back.version,
      })
      expect(again.draft.waiting?.requestId).not.toBe(requestId)
    }))

  it('expires, rather than posts, when an account was switched off after sending', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await tx.execute(sql`insert into ledger_account_companies
          (organization_id, entity_id, account_id, switched_off_at, switched_off_by_user_id)
        values (${w.org.id}, ${w.victoria.id}, ${w.prepaid}, now(), ${w.org.owner.id})
        on conflict (organization_id, entity_id, account_id)
        do update set switched_off_at = now(), switched_off_by_user_id = ${w.org.owner.id}`)
      await expect(refusal(approve(w.ctx.owner, requestId))).resolves.toMatchObject({
        code: 'CONFLICT',
      })
      const [request] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
      expect(request?.status).toBe('expired')
      const back = await getDraft(w.ctx.aisha, draft.id)
      expect(back).toMatchObject({ status: 'draft', cameBack: { kind: 'stale' } })
      expect(back.cameBack?.note).toContain('1240')
      expect(await postedEntry(tx, w.org.id, draft.id)).toHaveLength(0)
    }))

  it('expires when the month was locked after sending', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const { draft, requestId } = await sentJournal(w)
      await lockThrough(tx, w.org.id, w.victoria.id, '2026-12-31')
      await expect(refusal(approve(w.ctx.owner, requestId))).resolves.toMatchObject({
        code: 'CONFLICT',
      })
      expect(await postedEntry(tx, w.org.id, draft.id)).toHaveLength(0)
    }))

  it('refuses to send with no rule, leaving the draft as it was', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await tx.execute(sql`delete from approval_rules
        where organization_id = ${w.org.id} and action_key = 'finance.journal.post'`)
      await expect(refusal(sendDraft(w.ctx.aisha, sendInput(w)))).resolves.toMatchObject({
        code: 'CONFLICT',
        reason: 'no_rule',
      })
      const rows = await tx
        .select()
        .from(journalDrafts)
        .where(eq(journalDrafts.organizationId, w.org.id))
      expect(rows).toHaveLength(0)
    }))
})

describe('manual journals: other companies and foreign money', () => {
  it('needs the other company on an intercompany line, and posts with it', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const dueFrom = await w.accountId('1710')
      const lines = [
        { accountId: dueFrom, side: 'debit' as const, amount: '50000000.00' },
        { accountId: w.wemaAccount, side: 'credit' as const, amount: '50000000.00' },
      ]
      await expect(
        refusal(saveDraft(w.ctx.aisha, draftInput(w, { lines }))),
      ).resolves.toMatchObject({ code: 'BAD_REQUEST', reason: 'counterparty_needed', position: 1 })
      const tagged = [{ ...lines[0], counterpartyEntityId: w.parkview.id }, lines[1]]
      const { draft, requestId } = await sentJournal(w, { lines: tagged })
      await approve(w.ctx.owner, requestId)
      const [entry] = await postedEntry(tx, w.org.id, draft.id)
      expect(entry?.debits).toBe('50000000.00')
      const line = await tx.execute<{ counterparty_entity_id: string }>(sql`
        select counterparty_entity_id from journal_lines
        where entry_id = ${entry?.id ?? ''} and position = 1`)
      expect(line.rows[0]?.counterparty_entity_id).toBe(w.parkview.id)
    }))

  it('carries a foreign line at its rate, rounded half up once, and refuses a rate after the date', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const gbp = await bankAccount(tx, w.org, w.victoria.id, {
        currency: 'GBP',
        number: '0223456789',
      })
      await ledgerReady(tx, w.org)
      const [gbpAccount] = await tx
        .select({ id: ledgerAccounts.id })
        .from(ledgerAccounts)
        .where(eq(ledgerAccounts.collectionAccountId, gbp))
      if (!gbpAccount) throw new Error('no GBP ledger account')
      const fx = { rate: '1960.123456', source: 'cbn_official', date: DAY }
      const lines = (rate = fx) => [
        { accountId: w.prepaid, side: 'debit' as const, amount: '196031.95' },
        { accountId: gbpAccount.id, side: 'credit' as const, amount: '100.01', fx: rate },
      ]
      await expect(
        refusal(
          saveDraft(w.ctx.aisha, draftInput(w, { lines: lines({ ...fx, date: '2026-12-16' }) })),
        ),
      ).resolves.toMatchObject({ reason: 'fx_after_date', position: 2, field: 'rate' })
      const { draft, requestId } = await sentJournal(w, { lines: lines() })
      // 100.01 × 1,960.123456 = 196,031.94683456: rounded half up once, to the kobo.
      expect(draft.lines[1]).toMatchObject({ currency: 'GBP', amount: '100.01', ngn: '196031.95' })
      await approve(w.ctx.owner, requestId)
      const [entry] = await postedEntry(tx, w.org.id, draft.id)
      const line = await tx.execute<{
        currency: string
        currency_amount: string
        fx_rate: string
        fx_rate_source: string
        fx_rate_date: string
        credit: string
      }>(sql`select currency, currency_amount::text, fx_rate::text, fx_rate_source,
          fx_rate_date::text, credit::text
        from journal_lines where entry_id = ${entry?.id ?? ''} and position = 2`)
      expect(line.rows[0]).toEqual({
        currency: 'GBP',
        currency_amount: '-100.01',
        fx_rate: '1960.123456',
        fx_rate_source: 'cbn_official',
        fx_rate_date: DAY,
        credit: '196031.95',
      })
    }))
})

describe('manual journals: reads and isolation', () => {
  it('lists drafts and sent drafts with counts, paginated', () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      await saveDraft(w.ctx.aisha, draftInput(w))
      await saveDraft(w.ctx.aisha, draftInput(w, { description: 'Second' }))
      await sentJournal(w)
      const all = await listDrafts(w.ctx.musa, { entityId: w.victoria.id, page: 1, pageSize: 2 })
      expect(all).toMatchObject({ total: 3, page: 1, pageSize: 2, counts: { draft: 2, sent: 1 } })
      expect(all.items).toHaveLength(2)
      const sent = await listDrafts(w.ctx.musa, {
        entityId: w.victoria.id,
        status: 'sent',
        page: 1,
        pageSize: 25,
      })
      expect(sent.items.map((r) => [r.status, r.totalNgn])).toEqual([['sent', '1250000.00']])
    }))

  it("hides another organization's draft and a company outside the member's limit", () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const draft = await saveDraft(w.ctx.aisha, draftInput(w))
      const other = await createOrganization(tx, { name: 'Lekki Partners Ltd' })
      const outsider = await contextFor(tx, other.owner, other)
      await expect(refusal(getDraft(outsider, draft.id))).resolves.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        refusal(saveDraft(outsider, { ...draftInput(w), id: draft.id, version: draft.version })),
      ).resolves.toMatchObject({ code: 'NOT_FOUND' })
      const limited = await createMember(tx, w.org, {
        role: 'finance',
        entityIds: [w.parkview.id],
      })
      const parkviewOnly = await contextFor(tx, limited.user, w.org)
      await expect(refusal(getDraft(parkviewOnly, draft.id))).resolves.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(
        refusal(listDrafts(parkviewOnly, { entityId: w.victoria.id, page: 1, pageSize: 25 })),
      ).resolves.toMatchObject({ code: 'NOT_FOUND' })
      await expect(refusal(saveDraft(parkviewOnly, draftInput(w)))).resolves.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})
