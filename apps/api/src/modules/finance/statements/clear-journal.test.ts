import { randomUUID } from 'node:crypto'
import { addDays, type JournalClears, type ManualLineInput, sendDraftInput } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { ServiceContext } from '@/access/context'
import { approvalRequests } from '@/db/schema'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { paidAtOn } from '@/modules/finance/paystack/money/money.test-world'
import { resolveWorld } from '@/modules/finance/paystack/money/resolve.test-world'
import { saveDraft } from '@/modules/ledger/manual/draft'
import { approve } from '@/modules/ledger/manual/manual.test-world'
import { reverseEntry } from '@/modules/ledger/manual/reverse'
import { sendDraft } from '@/modules/ledger/manual/send'
import { getEntry } from '@/modules/ledger/views/entry'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createMember,
  setOverride,
  startBooks,
  type TestOrg,
  type TestUser,
} from '@/test/factories'
import type { Tx } from './statements.gaps.test-world'
import { statementsWorld } from './statements.test-world'

// Finance slice 14 PR 2 (plan §9 "Clear with a journal"; decision 0095): a manual journal that
// clears a Paystack row in Unmatched money in or a bank statement line. Its fixed first line
// (Dr 2290, or Dr 3200 for a covered row; Dr or Cr the bank for a line), one live journal per
// row or line, the row `cleared` or the line matched `journal` when it posts, the approval
// expiring when the row or line was taken meanwhile, and the reversal opening it again.

const T = { timeout: 120_000 }

const accountOf = async (tx: Tx, orgId: string, code: string) => {
  const r = await tx.execute<{ id: string }>(
    sql`select id from ledger_accounts where organization_id = ${orgId} and code = ${code}`,
  )
  const id = r.rows[0]?.id
  if (!id) throw new Error(`no account ${code}`)
  return id
}

const input = (
  entityId: string,
  clears: JournalClears,
  lines: ManualLineInput[],
  more: Record<string, unknown> = {},
) =>
  sendDraftInput.parse({
    clientKey: randomUUID(),
    entityId,
    entryOn: TODAY,
    description: 'Vendor refund paid in',
    clears,
    lines,
    note: 'Refund from the roofing supplier',
    ...more,
  })

/** Save takes the same fields less the approval note. */
function asSave(i: ReturnType<typeof input>) {
  const { note: _note, ...rest } = i
  return rest
}

type Ctxs = { make: ServiceContext; check: ServiceContext; owner: ServiceContext }

async function ctxs(tx: Tx, org: TestOrg, maker: TestUser, checker: TestUser): Promise<Ctxs> {
  return {
    make: await contextFor(tx, maker, org),
    check: await contextFor(tx, checker, org),
    owner: await contextFor(tx, org.owner, org),
  }
}

/** Sends, approves: the posted entry's id and number. */
async function cleared(c: Ctxs, i: ReturnType<typeof input>) {
  const sent = await sendDraft(c.make, i)
  const requestId = sent.draft.waiting?.requestId
  if (!requestId) throw new Error('not waiting')
  await approve(c.check, requestId)
  const r = await c.make.db.execute<{ id: string; number: number }>(sql`
    select e.id, e.number from journal_drafts d
    join journal_entries e on e.organization_id = d.organization_id and e.id = d.entry_id
    where d.id = ${sent.draft.id}`)
  const e = r.rows[0]
  if (!e) throw new Error('not posted')
  return { draft: sent.draft, requestId, entryId: e.id, number: e.number }
}

/** The checker asks for the reversal and the owner approves it (the drafter may not). */
async function reversed(c: Ctxs, entryId: string) {
  await reverseEntry(c.check, { entryId, on: TODAY, reason: 'Cleared the wrong money' })
  const waiting = (await getEntry(c.check, entryId)).reversal?.waitingRequestId
  if (!waiting) throw new Error('no reversal waiting')
  await approve(c.owner, waiting)
}

/** A statement in its own savepoint, so a refusal leaves the test's transaction usable. */
const savepoint = (tx: Tx, query: ReturnType<typeof sql>) =>
  tx.transaction(async (sp) => sp.execute(query))

const entryLines = async (tx: Tx, entryId: string) =>
  (
    await tx.execute<{ code: string; debit: string; credit: string }>(sql`
      select a.code, l.debit::text as debit, l.credit::text as credit from journal_lines l
      join ledger_accounts a on a.organization_id = l.organization_id and a.id = l.account_id
      where l.entry_id = ${entryId} order by l.position`)
  ).rows.map(
    (l) =>
      `${Number(l.debit) > 0 ? 'Dr' : 'Cr'} ${l.code.slice(0, 4)} ${l.debit === '0.00' ? l.credit : l.debit}`,
  )

describe('clearing a Paystack row', T, () => {
  it('posts Dr suspense, marks the row cleared, and the reversal opens it again', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      const c = await ctxs(tx, w.org, w.tunde.user, w.aisha.user)
      const other = await accountOf(tx, w.org.id, '6900')
      const i = input(w.victoria.id, { kind: 'unmatched', id: q.id }, [
        { accountId: other, side: 'credit', amount: '150000.00' },
      ])
      const saved = await saveDraft(c.make, asSave({ ...i }))
      expect(saved.lines[0]).toMatchObject({ fixed: true, code: '2290', side: 'debit' })
      expect(saved.lines[1]?.fixed).toBe(false)
      expect(saved.clears).toMatchObject({ kind: 'unmatched', id: q.id, open: true })
      expect(saved.clears?.label).toMatch(/Paystack/)
      const out = await cleared(c, { ...i, id: saved.id, version: saved.version })
      expect(await entryLines(tx, out.entryId)).toEqual(['Dr 2290 150000.00', 'Cr 6900 150000.00'])
      expect(await w.row(q.id)).toMatchObject({ status: 'cleared' })
      expect(await w.balance('2290')).toBe('0.00')
      const list = await w.paystack(w.tunde.user).unmatched({
        status: 'cleared',
        page: 1,
        pageSize: 10,
      })
      expect(list.items[0]?.cleared?.journal.number).toMatch(/^JE-/)
      // Slice 13's match now refuses it, naming the journal.
      await expect(w.match(w.tunde.user, q.id, w.adaezeSale)).rejects.toMatchObject({
        data: { reason: 'unmatched_not_open' },
      })

      await reversed(c, out.entryId)
      expect(await w.row(q.id)).toMatchObject({ status: 'open' })
      expect(await w.balance('2290')).toBe('-150000.00')
      // Open again: matched from suspense as any other.
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      expect(await w.balance('2290')).toBe('0.00')
    }))

  it('a covered row clears from opening balance equity (3200)', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('500000.00', { paidAt: paidAtOn(w.startOn) })
      const c = await ctxs(tx, w.org, w.tunde.user, w.aisha.user)
      const other = await accountOf(tx, w.org.id, '2110')
      const out = await cleared(
        c,
        input(w.victoria.id, { kind: 'unmatched', id: q.id }, [
          { accountId: other, side: 'credit', amount: '500000.00' },
        ]),
      )
      expect(await entryLines(tx, out.entryId)).toEqual(['Dr 3200 500000.00', 'Cr 2110 500000.00'])
      expect(await w.row(q.id)).toMatchObject({ status: 'cleared' })
    }))

  it('one live journal per row: a second is refused while the first is drafted or waiting', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      const c = await ctxs(tx, w.org, w.tunde.user, w.aisha.user)
      const other = await accountOf(tx, w.org.id, '6900')
      const lines: ManualLineInput[] = [{ accountId: other, side: 'credit', amount: '150000.00' }]
      const first = input(w.victoria.id, { kind: 'unmatched', id: q.id }, lines)
      const saved = await saveDraft(c.make, asSave({ ...first }))
      const again = input(w.victoria.id, { kind: 'unmatched', id: q.id }, lines)
      await expect(saveDraft(c.check, asSave({ ...again }))).rejects.toMatchObject({
        data: { reason: 'clearing_drafted' },
      })
      await sendDraft(c.make, { ...first, id: saved.id, version: saved.version })
      await expect(sendDraft(c.check, again)).rejects.toMatchObject({
        data: { reason: 'clearing_waiting' },
      })
      const row = await w.paystack(w.tunde.user).unmatched({ page: 1, pageSize: 10 })
      expect(row.items.find((r) => r.id === q.id)?.clearing).toMatchObject({ waiting: true })
      // The target is fixed once drafted.
      const other2 = await w.queueUnknown('20000.00')
      await expect(
        saveDraft(
          c.make,
          asSave({
            ...first,
            id: saved.id,
            version: saved.version + 1,
            clears: { kind: 'unmatched', id: other2.id },
          }),
        ),
      ).rejects.toMatchObject({ code: expect.stringMatching(/BAD_REQUEST|CONFLICT/) })
    }))

  it('refuses a journal dated before the money came in, and a row already matched', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      const c = await ctxs(tx, w.org, w.tunde.user, w.aisha.user)
      const other = await accountOf(tx, w.org.id, '6900')
      const lines: ManualLineInput[] = [{ accountId: other, side: 'credit', amount: '150000.00' }]
      await expect(
        sendDraft(
          c.make,
          input(w.victoria.id, { kind: 'unmatched', id: q.id }, lines, {
            entryOn: addDays(TODAY, -1),
          }),
        ),
      ).rejects.toMatchObject({ data: { reason: 'clearing_before' } })
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      await expect(
        sendDraft(c.make, input(w.victoria.id, { kind: 'unmatched', id: q.id }, lines)),
      ).rejects.toMatchObject({ data: { reason: 'clears_not_open' } })
    }))

  it('expires the approval when the row was matched while the journal waited', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      const c = await ctxs(tx, w.org, w.tunde.user, w.aisha.user)
      const other = await accountOf(tx, w.org.id, '6900')
      const sent = await sendDraft(
        c.make,
        input(w.victoria.id, { kind: 'unmatched', id: q.id }, [
          { accountId: other, side: 'credit', amount: '150000.00' },
        ]),
      )
      // Slice 13's match doesn't wait for the journal (the approver's check sees it instead).
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      const requestId = sent.draft.waiting?.requestId ?? ''
      await expect(approve(c.check, requestId)).rejects.toMatchObject({ code: 'CONFLICT' })
      const [request] = await tx
        .select({ status: approvalRequests.status })
        .from(approvalRequests)
        .where(eq(approvalRequests.id, requestId))
      expect(request?.status).toBe('expired')
      expect(await w.row(q.id)).toMatchObject({ status: 'resolved' })
      expect(await w.balance('2290')).toBe('0.00')
    }))

  it('guards: a row cleared without its journal, and a draft on a closed row, are refused', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      await expect(
        savepoint(
          tx,
          sql`update unmatched_money set status = 'cleared',
          cleared_by_user_id = ${w.tunde.user.id}, cleared_at = now() where id = ${q.id}`,
        ),
      ).rejects.toThrow()
      expect(await w.row(q.id)).toMatchObject({ status: 'open' })
      await w.match(w.tunde.user, q.id, w.adaezeSale)
      await expect(
        tx.execute(sql`insert into journal_drafts (organization_id, entity_id, client_key,
            created_by_user_id, editor_user_ids, entry_on, description, clears_unmatched_money_id)
          values (${w.org.id}, ${w.victoria.id}, ${randomUUID()}, ${w.tunde.user.id},
            array[${w.tunde.user.id}]::uuid[], ${TODAY}, 'x', ${q.id})`),
      ).rejects.toThrow()
    }))
})

describe('clearing a statement line', T, () => {
  const world = async (tx: Tx) => {
    const w = await statementsWorld(tx)
    await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
    const c = await ctxs(tx, w.org, w.tunde.user, w.aisha.user)
    return { w, c }
  }

  it('a credit posts Dr the bank, matches the line journal, and the reversal sends it to Check', () =>
    withRollback(async (tx) => {
      const { w, c } = await world(tx)
      const id = await w.importLines(
        [{ narration: 'TRF FROM ROOFING SUPPLIER REFUND', credit: '75,000.00' }],
        { closing: '75000.00' },
      )
      const line = await w.only(id)
      const before = await w.bankBalance()
      const other = await accountOf(tx, w.org.id, '6900')
      const out = await cleared(
        c,
        input(w.victoria.id, { kind: 'statement_line', id: line.id }, [
          { accountId: other, side: 'credit', amount: '75000.00' },
        ]),
      )
      const lines = await entryLines(tx, out.entryId)
      expect(lines[0]).toMatch(/^Dr 1100 75000.00$/)
      expect(Number(await w.bankBalance()) - Number(before)).toBe(75000)
      expect(await w.only(id)).toMatchObject({ match: 'journal', posted_on: TODAY })
      const page = await w
        .statements()
        .lines({ statementId: id, tab: 'done', page: 1, pageSize: 10 })
      expect(page.items[0]?.matchWords).toMatch(/^Cleared with JE-\d+ by Tunde Ola$/)
      expect(page.items[0]?.matched?.entry?.id).toBe(out.entryId)
      // A statement a journal names is never undone.
      await expect(w.statements().undo({ statementId: id })).rejects.toMatchObject({
        data: { reason: 'undo_matched' },
      })

      await reversed(c, out.entryId)
      expect(await w.only(id)).toMatchObject({ match: null, proposal: 'check' })
      const check = await w
        .statements()
        .lines({ statementId: id, tab: 'check', page: 1, pageSize: 10 })
      expect(check.items[0]?.proposalWords).toMatch(/which cleared this line, was reversed/)
      expect(Number(await w.bankBalance())).toBe(Number(before))
    }))

  it('a debit posts Cr the bank; Record bank item waits while it is sent', () =>
    withRollback(async (tx) => {
      const { w, c } = await world(tx)
      const id = await w.importLines([{ narration: 'TRF TO STAFF ADVANCE', debit: '40,000.00' }], {
        closing: '-40000.00',
      })
      const line = await w.only(id)
      const advance = await accountOf(tx, w.org.id, '1240')
      const i = input(w.victoria.id, { kind: 'statement_line', id: line.id }, [
        { accountId: advance, side: 'debit', amount: '40000.00' },
      ])
      const sent = await sendDraft(c.make, i)
      expect(sent.draft.lines[0]).toMatchObject({ fixed: true, side: 'credit', amount: '40000.00' })
      await expect(
        w.statements().bankItem({ lineId: line.id, kind: 'bank_charges' }),
      ).rejects.toMatchObject({ data: { reason: 'clearing_waiting' } })
      await approve(c.check, sent.draft.waiting?.requestId ?? '')
      expect(await w.only(id)).toMatchObject({ match: 'journal' })
    }))

  it('refuses a line on or before the books start', () =>
    withRollback(async (tx) => {
      const { w, c } = await world(tx)
      const id = await w.importLines([{ on: w.startOn, narration: 'OLD', credit: '10.00' }], {
        closing: '10.00',
        periodTo: TODAY,
      })
      const line = await w.only(id)
      const other = await accountOf(tx, w.org.id, '6900')
      await expect(
        sendDraft(
          c.make,
          input(w.victoria.id, { kind: 'statement_line', id: line.id }, [
            { accountId: other, side: 'credit', amount: '10.00' },
          ]),
        ),
      ).rejects.toMatchObject({ data: { reason: 'line_before_start' } })
    }))

  it('a foreign line keeps its currency at the rate given', () =>
    withRollback(async (tx) => {
      const { w, c } = await world(tx)
      const id = await w.importLines([{ narration: 'SWIFT REFUND', credit: '100.00' }], {
        account: w.vgGbp,
        closing: '100.00',
      })
      const line = await w.only(id)
      const other = await accountOf(tx, w.org.id, '6900')
      const fx = { rate: '1950', source: 'bank' as const, date: TODAY }
      const out = await cleared(
        c,
        input(w.victoria.id, { kind: 'statement_line', id: line.id, fx }, [
          { accountId: other, side: 'credit', amount: '195000.00' },
        ]),
      )
      const r = await tx.execute<{ currency: string; currency_amount: string; debit: string }>(sql`
        select currency, currency_amount::text, debit::text from journal_lines
        where entry_id = ${out.entryId} and position = 1`)
      expect(r.rows[0]).toEqual({ currency: 'GBP', currency_amount: '100.00', debit: '195000.00' })
    }))

  it('another organization, another company and the feature off reach nothing', () =>
    withRollback(async (tx) => {
      const { w } = await world(tx)
      const id = await w.importLines([{ narration: 'X', credit: '5.00' }], { closing: '5.00' })
      const line = await w.only(id)
      const theirs = await statementsWorld(tx)
      const them = await contextFor(tx, theirs.tunde.user, theirs.org)
      const other = await accountOf(tx, theirs.org.id, '6900')
      const lines: ManualLineInput[] = [{ accountId: other, side: 'credit', amount: '5.00' }]
      await expect(
        sendDraft(them, input(theirs.victoria.id, { kind: 'statement_line', id: line.id }, lines)),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const mine = await accountOf(tx, w.org.id, '6900')
      const clearsLine = (entityId: string) =>
        asSave(
          input(entityId, { kind: 'statement_line', id: line.id }, [
            { accountId: mine, side: 'credit', amount: '5.00' },
          ]),
        )
      // A member limited to Parkview can't reach Victoria's line from a Parkview journal.
      await startBooks(tx, w.org, w.parkview.id, { startOn: w.startOn })
      const pat = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const patCtx = await contextFor(tx, pat.user, w.org)
      await expect(saveDraft(patCtx, clearsLine(w.parkview.id))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      // Nor may anyone clear one company's line with another company's journal.
      const tunde = await contextFor(tx, w.tunde.user, w.org)
      await expect(saveDraft(tunde, clearsLine(w.parkview.id))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.bank_import', enabled: false })
      const off = await contextFor(tx, w.tunde.user, w.org)
      await expect(
        saveDraft(
          off,
          asSave({
            ...input(w.victoria.id, { kind: 'statement_line', id: line.id }, [
              { accountId: mine, side: 'credit', amount: '5.00' },
            ]),
          }),
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await w.only(id)).match).toBeNull()
    }))

  it('guards: a line matched journal by a draft not posted is refused', () =>
    withRollback(async (tx) => {
      const { w, c } = await world(tx)
      const id = await w.importLines([{ narration: 'X', credit: '5.00' }], { closing: '5.00' })
      const line = await w.only(id)
      const other = await accountOf(tx, w.org.id, '6900')
      const saved = await saveDraft(
        c.make,
        asSave({
          ...input(w.victoria.id, { kind: 'statement_line', id: line.id }, [
            { accountId: other, side: 'credit', amount: '5.00' },
          ]),
        }),
      )
      await expect(
        tx.execute(sql`update bank_statement_lines set match = 'journal',
          journal_draft_id = ${saved.id}, posted_on = ${TODAY},
          matched_by_user_id = ${w.tunde.user.id}, matched_at = now() where id = ${line.id}`),
      ).rejects.toThrow()
    }))
})
