import { randomUUID } from 'node:crypto'
import { addDays, type JournalClears, type ManualLineInput, sendDraftInput } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { resolveWorld } from '@/modules/finance/paystack/money/resolve.test-world'
import { addRateRow } from '@/modules/ledger/fx/fx.test-world'
import { discardDraft, saveDraft } from '@/modules/ledger/manual/draft'
import { approve } from '@/modules/ledger/manual/manual.test-world'
import { reverseEntry } from '@/modules/ledger/manual/reverse'
import { sendDraft } from '@/modules/ledger/manual/send'
import { getEntry } from '@/modules/ledger/views/entry'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createCustomRole,
  createMember,
  setOverride,
  startBooks,
} from '@/test/factories'
import { setLockForTest } from '@/test/lock-books'
import type { Tx } from './statements.gaps.test-world'
import { type StatementsWorld, statementsWorld } from './statements.test-world'

// Finance slice 14 PR 2, the cases around the builder's own tests: maker-checker, a month locked
// between draft and approval, targets taken while a journal waits, scope on Paystack rows, kobo
// rounding, and what a saved foreign clearing draft keeps.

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
    description: 'Not buyer money',
    clears,
    lines,
    note: 'Not from a buyer',
    ...more,
  })

const asSave = (i: ReturnType<typeof input>) => {
  const { note: _note, ...rest } = i
  return rest
}

const credit = (accountId: string, amount: string): ManualLineInput[] => [
  { accountId, side: 'credit', amount },
]

const lineWorld = async (tx: Tx, o: Parameters<typeof statementsWorld>[1] = {}) => {
  const w = await statementsWorld(tx, o)
  await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
  const make = await contextFor(tx, w.tunde.user, w.org)
  const check = await contextFor(tx, w.aisha.user, w.org)
  const other = await accountOf(tx, w.org.id, '6900')
  return { w, make, check, other }
}

const requestStatus = async (tx: Tx, id: string) =>
  (
    await tx.execute<{ status: string }>(sql`select status::text from approval_requests
    where id = ${id}`)
  ).rows[0]?.status

const draftStatus = async (tx: Tx, id: string) =>
  (
    await tx.execute<{ status: string }>(sql`select status::text from journal_drafts
    where id = ${id}`)
  ).rows[0]?.status

const oneCredit = async (w: StatementsWorld, amount = '5,000.00', on = TODAY) => {
  const id = await w.importLines([{ on, narration: 'TRF REFUND', credit: amount }], {
    closing: amount.replace(/,/g, ''),
    periodTo: TODAY,
  })
  return { id, line: await w.only(id) }
}

describe('maker-checker on a clearing journal', T, () => {
  it('the maker cannot approve their own; nothing posts and the line stays open', () =>
    withRollback(async (tx) => {
      const { w, make, other } = await lineWorld(tx)
      const { id, line } = await oneCredit(w)
      const sent = await sendDraft(
        make,
        input(w.victoria.id, { kind: 'statement_line', id: line.id }, credit(other, '5000.00')),
      )
      const requestId = sent.draft.waiting?.requestId ?? ''
      await expect(approve(make, requestId)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      expect(await requestStatus(tx, requestId)).toBe('pending')
      expect((await w.only(id)).match).toBeNull()
      expect(await w.bankBalance()).toBe('0.00')
    }))

  it('needs Accounting create to draft one: a Viewer and view-only roles are refused', () =>
    withRollback(async (tx) => {
      const { w, other } = await lineWorld(tx)
      const { line } = await oneCredit(w)
      const role = await createCustomRole(tx, w.org, {
        name: 'Books reader',
        permissions: { finance: ['view', 'create'], accounting: ['view'] },
      })
      const rita = await createMember(tx, w.org, { role: 'viewer', roleId: role.id })
      const body = input(
        w.victoria.id,
        { kind: 'statement_line', id: line.id },
        credit(other, '5000.00'),
      )
      const client = w.client(rita.user).client
      await expect(client.accounting.journals.drafts.save(asSave(body))).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }))
})

describe('the target or the month changes while the journal waits', T, () => {
  const sendForLine = async (tx: Tx, entryOn = TODAY) => {
    const l = await lineWorld(tx, { startOn: addDays(TODAY, -90) })
    const { id, line } = await oneCredit(l.w, '5,000.00', entryOn)
    const sent = await sendDraft(
      l.make,
      input(l.w.victoria.id, { kind: 'statement_line', id: line.id }, credit(l.other, '5000.00'), {
        entryOn,
      }),
    )
    return {
      ...l,
      id,
      line,
      draftId: sent.draft.id,
      requestId: sent.draft.waiting?.requestId ?? '',
    }
  }

  it('a month locked after sending expires the approval; the line stays open', () =>
    withRollback(async (tx) => {
      const lastMonthEnd = addDays(`${TODAY.slice(0, 7)}-01`, -1)
      const s = await sendForLine(tx, lastMonthEnd)
      await setLockForTest(tx, s.w.org, s.w.victoria.id, lastMonthEnd)
      await expect(approve(s.check, s.requestId)).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(await requestStatus(tx, s.requestId)).toBe('expired')
      expect(await draftStatus(tx, s.draftId)).toBe('draft')
      expect((await s.w.only(s.id)).match).toBeNull()
    }))

  it('Match and issue receipt takes the line: the approval expires, one posting only', () =>
    withRollback(async (tx) => {
      const s = await sendForLine(tx)
      await s.w.match(s.line.id)
      await expect(approve(s.check, s.requestId)).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(await requestStatus(tx, s.requestId)).toBe('expired')
      expect((await s.w.only(s.id)).match).toBe('receipt_recorded')
      expect(await s.w.bankBalance()).toBe('5000.00')
    }))

  it('a waiting journal keeps the statement: Undo import is refused', () =>
    withRollback(async (tx) => {
      const s = await sendForLine(tx)
      await expect(s.w.statements().undo({ statementId: s.id })).rejects.toMatchObject({
        data: { reason: 'undo_matched' },
      })
    }))
})

describe('drafts on a line', T, () => {
  it('a discarded draft frees the line, and no longer keeps the statement from Undo', () =>
    withRollback(async (tx) => {
      const { w, make, other } = await lineWorld(tx)
      const { id, line } = await oneCredit(w)
      const body = () =>
        asSave(
          input(w.victoria.id, { kind: 'statement_line', id: line.id }, credit(other, '5000.00')),
        )
      const first = await saveDraft(make, body())
      await discardDraft(make, { id: first.id, version: first.version })
      const second = await saveDraft(make, body())
      expect(second.clears).toMatchObject({ id: line.id, open: true })
      await discardDraft(make, { id: second.id, version: second.version })
      // Review fix: discarded journals let go of the line on Undo (0135's one allowed change).
      await expect(w.statements().undo({ statementId: id })).resolves.toEqual({ undone: true })
    }))

  it("the clearing target of a saved draft can't be changed", () =>
    withRollback(async (tx) => {
      const { w, make, other } = await lineWorld(tx)
      const id = await w.importLines(
        [
          { narration: 'A', credit: '5.00' },
          { narration: 'B', credit: '5.00' },
        ],
        { closing: '10.00' },
      )
      const [a, b] = await w.lines(id)
      if (!a || !b) throw new Error('two lines')
      const first = input(w.victoria.id, { kind: 'statement_line', id: a.id }, credit(other, '5'))
      const saved = await saveDraft(make, asSave(first))
      await expect(
        saveDraft(make, {
          ...asSave(first),
          id: saved.id,
          version: saved.version,
          clears: { kind: 'statement_line', id: b.id },
        }),
      ).rejects.toMatchObject({ data: { reason: 'clears_fixed' } })
    }))

  it('a journal one kobo off the line is refused at send', () =>
    withRollback(async (tx) => {
      const { w, make, other } = await lineWorld(tx)
      const { line } = await oneCredit(w, '1,234,567.89')
      await expect(
        sendDraft(
          make,
          input(
            w.victoria.id,
            { kind: 'statement_line', id: line.id },
            credit(other, '1234567.88'),
          ),
        ),
      ).rejects.toMatchObject({ data: { reason: 'not_balanced' } })
    }))

  it('a foreign clearing draft saved again keeps the rate it was given', () =>
    withRollback(async (tx) => {
      const { w, make, other } = await lineWorld(tx)
      await addRateRow(tx, w.org, { currency: 'GBP', date: TODAY, rate: '2000.00' })
      const id = await w.importLines([{ narration: 'SWIFT REFUND', credit: '100.00' }], {
        account: w.vgGbp,
        closing: '100.00',
      })
      const line = await w.only(id)
      const fx = { rate: '1950', source: 'bank' as const, date: TODAY }
      const first = input(
        w.victoria.id,
        { kind: 'statement_line', id: line.id, fx },
        credit(other, '195000.00'),
      )
      const saved = await saveDraft(make, asSave(first))
      const { clears: _clears, ...rest } = asSave(first)
      // The contract: `clears` only on a new draft; the person's lines alone afterwards.
      const again = await saveDraft(make, { ...rest, id: saved.id, version: saved.version })
      expect(again.totals).toMatchObject({ debits: '195000.00', difference: '0.00' })
    }))
})

describe('clearing a Paystack row: who reaches it', T, () => {
  it('another organization, company, project-limited member and the feature off: NOT_FOUND', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      const theirs = await statementsWorld(tx)
      const clears: JournalClears = { kind: 'unmatched', id: q.id }
      const body = async (orgId: string, entityId: string) =>
        asSave(input(entityId, clears, credit(await accountOf(tx, orgId, '6900'), '150000.00')))
      const them = await contextFor(tx, theirs.tunde.user, theirs.org)
      await expect(
        saveDraft(them, await body(theirs.org.id, theirs.victoria.id)),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await startBooks(tx, w.org, w.parkview.id, { startOn: w.startOn })
      const pat = await createMember(tx, w.org, { role: 'finance', entityIds: [w.parkview.id] })
      const pia = await createMember(tx, w.org, { role: 'finance', projectIds: [w.vg.id] })
      for (const [user, entityId] of [
        [pat.user, w.parkview.id],
        [pat.user, w.victoria.id],
        [pia.user, w.victoria.id],
        [w.tunde.user, w.parkview.id],
      ] as const) {
        const ctx = await contextFor(tx, user, w.org)
        await expect(saveDraft(ctx, await body(w.org.id, entityId))).rejects.toMatchObject({
          code: expect.stringMatching(/NOT_FOUND|FORBIDDEN/),
        })
      }
      await setOverride(tx, w.org, { kind: 'release', key: 'finance.paystack', enabled: false })
      const off = await contextFor(tx, w.tunde.user, w.org)
      await expect(saveDraft(off, await body(w.org.id, w.victoria.id))).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      expect(await w.row(q.id)).toMatchObject({ status: 'open' })
    }))

  it('a row cleared, reversed, cleared again and reversed again keeps suspense right', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      const make = await contextFor(tx, w.tunde.user, w.org)
      const check = await contextFor(tx, w.aisha.user, w.org)
      const owner = await contextFor(tx, w.org.owner, w.org)
      const other = await accountOf(tx, w.org.id, '6900')
      for (const round of [1, 2]) {
        const sent = await sendDraft(
          make,
          input(w.victoria.id, { kind: 'unmatched', id: q.id }, credit(other, '150000.00')),
        )
        await approve(check, sent.draft.waiting?.requestId ?? '')
        expect(await w.balance('2290'), `round ${round}`).toBe('0.00')
        const e = await tx.execute<{ id: string }>(sql`select entry_id as id from journal_drafts
          where id = ${sent.draft.id}`)
        const entryId = e.rows[0]?.id ?? ''
        await reverseEntry(check, { entryId, on: TODAY, reason: 'Wrong money' })
        const waiting = (await getEntry(check, entryId)).reversal?.waitingRequestId ?? ''
        await approve(owner, waiting)
        expect(await w.row(q.id)).toMatchObject({ status: 'open' })
        expect(await w.balance('2290')).toBe('-150000.00')
      }
    }))

  it('after the row is cleared, Leave for later is refused naming the journal', () =>
    withRollback(async (tx) => {
      const w = await resolveWorld(tx)
      const q = await w.queueUnknown('150000.00')
      const make = await contextFor(tx, w.tunde.user, w.org)
      const check = await contextFor(tx, w.aisha.user, w.org)
      const other = await accountOf(tx, w.org.id, '6900')
      const sent = await sendDraft(
        make,
        input(w.victoria.id, { kind: 'unmatched', id: q.id }, credit(other, '150000.00')),
      )
      await approve(check, sent.draft.waiting?.requestId ?? '')
      await expect(
        w.paystack(w.aisha.user).leaveUnmatched({ id: q.id, note: 'Look again' }),
      ).rejects.toMatchObject({
        data: { reason: 'unmatched_not_open' },
        message: expect.stringMatching(/cleared this with JE-\d+/),
      })
    }))
})

describe('a bank item', T, () => {
  it('converts a foreign charge to the kobo, rounding half up once', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([{ narration: 'SWIFT FEE', debit: '0.03' }], {
        account: w.vgGbp,
        closing: '-0.03',
      })
      const line = await w.only(id)
      // 0.03 × 1955.50 = 58.665 → 58.67
      await w.statements().bankItem({
        lineId: line.id,
        kind: 'bank_charges',
        fx: { rate: '1955.50', source: 'bank', date: TODAY },
      })
      const r = await tx.execute<{ debit: string; credit: string }>(sql`
        select l.debit::text, l.credit::text from journal_lines l join journal_entries e
          on e.organization_id = l.organization_id and e.id = l.entry_id
        where e.source_type = 'bank_item' and e.source_id = ${line.id} order by l.debit desc`)
      expect(r.rows).toEqual([
        { debit: '58.67', credit: '0.00' },
        { debit: '0.00', credit: '58.67' },
      ])
    }))

  it("its entry can't be reversed as a journal", () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await seedDefaultRules(tx, w.org.id, w.org.ownerMemberId)
      const id = await w.importLines([{ narration: 'SMS', debit: '50.00' }], { closing: '-50.00' })
      const line = await w.only(id)
      const out = await w.statements().bankItem({ lineId: line.id, kind: 'bank_charges' })
      const ctx = await contextFor(tx, w.aisha.user, w.org)
      expect((await getEntry(ctx, out.entry.id)).reversal?.waitingRequestId ?? null).toBeNull()
      await expect(
        reverseEntry(ctx, { entryId: out.entry.id, on: TODAY, reason: 'Wrong template' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('the balance check agrees once every line is recorded', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines(
        [
          { narration: 'CREDIT INTEREST', credit: '1,000.00' },
          { narration: 'SMS', debit: '50.00' },
        ],
        { closing: '950.00' },
      )
      const [a, b] = await w.lines(id)
      if (!a || !b) throw new Error('two lines')
      await w.statements().bankItem({ lineId: a.id, kind: 'interest_received' })
      await w.statements().bankItem({ lineId: b.id, kind: 'bank_charges' })
      const s = await w.statements().get({ id })
      expect(s.balanceCheck).toMatchObject({ state: 'agrees', difference: '0.00' })
    }))

  // The entry is dated the first open day, after the statement's last day: the check counts it
  // as moved past the end (views/moved.ts), and so does the close item.
  it('the balance check agrees when the charge fell in a locked month', () =>
    withRollback(async (tx) => {
      const lockedThrough = addDays(`${TODAY.slice(0, 7)}-01`, -1)
      const w = await statementsWorld(tx, { lockedThrough, startOn: addDays(TODAY, -90) })
      const id = await w.importLines([{ on: lockedThrough, narration: 'SMS', debit: '50.00' }], {
        closing: '-50.00',
        periodTo: lockedThrough,
      })
      const line = await w.only(id)
      await w.statements().bankItem({ lineId: line.id, kind: 'bank_charges' })
      const s = await w.statements().get({ id })
      expect(s.balanceCheck).toMatchObject({
        state: 'agrees',
        difference: '0.00',
        moved: { count: 1, total: '-50.00', on: addDays(lockedThrough, 1) },
      })
      const close = await w.check(lockedThrough)
      expect(close.state).toBe('done')
    }))
})
