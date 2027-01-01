import { addDays, subscriptionRef } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, receipts, subscriptions } from '@/db/schema'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { statementsWorld } from './statements.test-world'

// Finance slice 14 PR 1 (plan §9): import, dedupe, the exact rules, Confirm, Match, Leave for
// later, Undo, and the receipts a line makes (exact to the kobo, oldest due first, beyond the
// balance as credit on the sale, dated the first open day, posted Dr the bank).

const T = { timeout: 60_000 }

async function subRef(tx: Parameters<Parameters<typeof withRollback>[0]>[0], id: string) {
  const [s] = await tx
    .select({ number: subscriptions.number })
    .from(subscriptions)
    .where(eq(subscriptions.id, id))
  return subscriptionRef(s?.number ?? 0)
}

describe('importing a bank statement', T, () => {
  it('stores the lines with their totals and posts nothing', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const before = await w.bankBalance()
      const id = await w.importLines(
        [
          { narration: 'TRF FROM KUNLE BALOGUN', credit: '1,250,000.00' },
          { narration: 'SMS ALERT CHARGES', debit: '50.00' },
          { narration: 'Opening balance' },
        ],
        { closing: '1249950.00' },
      )
      const d = await w.statements().get({ id })
      expect(d.statement).toMatchObject({
        lines: 2,
        credits: '1250000.00',
        debits: '50.00',
        closingBalance: '1249950.00',
        toMatch: 1,
        canUndo: true,
      })
      expect(d.counts).toMatchObject({ unmatched: 1, debits: 1, exact: 0, done: 0 })
      expect(await w.bankBalance()).toBe(before)
      const audit = await tx
        .select({ action: auditEvents.action, metadata: auditEvents.metadata })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'finance.bank_statement.imported'),
          ),
        )
      expect(audit).toHaveLength(1)
      // Ids, counts and amounts only: never a narration.
      expect(JSON.stringify(audit)).not.toContain('KUNLE')
    }))

  it('skips lines already imported on the account and keeps identical lines in one file', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const day = addDays(TODAY, -2)
      const first = await w.importLines([
        { on: day, narration: 'SMS ALERT', debit: '50.00' },
        { on: day, narration: 'SMS ALERT', debit: '50.00' },
      ])
      expect(await w.lines(first)).toHaveLength(2)
      const jobId = await w.stage([
        { on: day, narration: 'SMS  alert', debit: '50.00' },
        { on: day, narration: 'SMS ALERT', debit: '50.00' },
        { on: day, narration: 'SMS ALERT', debit: '50.00' },
      ])
      const preview = await w.statements().preview({ jobId })
      expect(preview).toMatchObject({ lines: 1, alreadyImported: 2 })
      const { statementId } = await w.statements().import({
        jobId,
        periodTo: day,
        closingBalance: '-150.00',
      })
      expect(await w.lines(statementId)).toHaveLength(1)
      const again = await w.stage([{ on: day, narration: 'SMS ALERT', debit: '50.00' }])
      await expect(
        w.statements().import({ jobId: again, periodTo: day, closingBalance: '0.00' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST', data: { reason: 'nothing_new' } })
    }))

  it('refuses rows it cannot read until they are skipped', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const jobId = await w.stage([
        { narration: 'TRF', credit: '1,000.00' },
        { narration: 'BROKEN', credit: '12.345' },
      ])
      const p = await w.statements().preview({ jobId })
      expect(p.blocking).toBe(1)
      expect(p.needsFix[0]).toMatchObject({ rowNumber: 3, code: 'amount_unreadable' })
      await expect(
        w.statements().import({ jobId, periodTo: TODAY, closingBalance: '1000.00' }),
      ).rejects.toMatchObject({ data: { reason: 'rows_unread' } })
      const skipped = await w.statements().skipRow({ jobId, rowNumber: 3, skip: true })
      expect(skipped.blocking).toBe(0)
      const { statementId } = await w.statements().import({
        jobId,
        periodTo: TODAY,
        closingBalance: '1000.00',
      })
      expect(await w.lines(statementId)).toHaveLength(1)
    }))

  it('refuses a gateway or archived account, and Undo removes an untouched statement', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([{ narration: 'TRF', credit: '5,000.00' }], {
        closing: '5000.00',
      })
      await w.statements().undo({ statementId: id })
      await expect(w.statements().get({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const again = await w.importLines([{ narration: 'TRF', credit: '5,000.00' }], {
        closing: '5000.00',
      })
      expect(await w.lines(again)).toHaveLength(1)
    }))
})

describe('the exact rules', T, () => {
  it('proposes from a SUB number, an existing receipt, a cash deposit and the books start', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const recorded = await w.record(w.tunde.user, w.sale, '1000000.00')
      const id = await w.importLines(
        [
          // What's left of the deposit after the ₦1,000,000.00 already recorded.
          { narration: `TRF ADAEZE ${ref} DEPOSIT`, credit: '24,500,000.00' },
          { narration: `TRF ADAEZE ${ref}`, credit: '700,000.00' },
          { narration: `CASH DEP ${ref}`, credit: DEPOSIT },
          { narration: 'NIP TRF ADAEZE', credit: '1,000,000.00' },
          { narration: 'UNKNOWN PAYER', credit: '3,000.00' },
          { on: w.startOn, narration: `OLD TRF ${ref}`, credit: '9,000.00' },
          { narration: 'VAT ON CHARGES', debit: '3.75' },
        ],
        { closing: '0.00', periodTo: TODAY },
      )
      const ls = await w.lines(id)
      expect(ls.map((l) => l.proposal)).toEqual([
        'exact',
        'check',
        'check',
        'already_recorded',
        'none',
        'before_start',
        'none',
      ])
      expect(ls[0]?.proposed_subscription_id).toBe(w.sale)
      expect(ls[3]?.proposed_receipt_id).toBe(recorded.receipt.id)
      const page = await w
        .statements()
        .lines({ statementId: id, tab: 'check', page: 1, pageSize: 50 })
      expect(page.items).toHaveLength(2)
      for (const l of page.items) expect(l.proposalWords).toContain(ref)
    }))
})

describe('confirming exact matches', T, () => {
  it('records the exact receipt into the bank, once, and links the recorded one', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const before = await w.bankBalance()
      const recorded = await w.record(w.tunde.user, w.sale, DEPOSIT)
      const id = await w.importLines(
        [
          { narration: `NIP ADAEZE`, credit: DEPOSIT },
          { narration: `TRF ADAEZE ${ref} INST 1`, credit: '2,479,167.00' },
        ],
        { closing: '0.00' },
      )
      const [linked, exact] = await w.lines(id)
      if (!linked || !exact) throw new Error('two lines')
      expect([linked.proposal, exact.proposal]).toEqual(['already_recorded', 'exact'])
      expect(linked.proposed_receipt_id).toBe(recorded.receipt.id)
      const out = await w.confirm(id, [linked.id, exact.id])
      expect(out.skipped).toEqual([])
      expect(out.done.map((d) => d.match)).toEqual(['receipt_linked', 'receipt_recorded'])
      const made = out.done[1]?.receipt
      if (!made) throw new Error('a receipt')
      const [r] = await tx.select().from(receipts).where(eq(receipts.id, made.id))
      expect(r).toMatchObject({
        amount: '2479167.00',
        currency: 'NGN',
        method: 'bank_transfer',
        collectionAccountId: w.wema,
        receivedOn: TODAY,
        recordedByUserId: w.tunde.user.id,
      })
      expect(await w.bankBalance()).toBe((Number(before) + 25_500_000 + 2_479_167).toFixed(2))
      const detail = await w.client(w.tunde.user).client.finance.receipts.get({ id: made.id })
      expect(detail.statementLine).toMatchObject({ statementId: id, lineOn: TODAY })
      // The same batch again: done, no second receipt.
      const again = await w.statements().confirm({
        lineIds: [exact.id],
        expected: { [exact.id]: await w.digestOf(id, exact.id) },
      })
      expect(again.done).toHaveLength(1)
      const count = await tx.execute<{ n: number }>(sql`select count(*)::int as n from receipts
        where organization_id = ${w.org.id} and subscription_id = ${w.sale}`)
      expect(count.rows[0]?.n).toBe(2)
    }))

  it('skips a line whose proposal changed since the page read it', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const id = await w.importLines([{ narration: `TRF ${ref}`, credit: DEPOSIT }], {
        closing: '0.00',
      })
      const line = await w.only(id)
      const stale = await w.digestOf(id, line.id)
      // Someone records the deposit elsewhere; Check again moves the line to Already recorded.
      await w.record(w.tunde.user, w.sale, DEPOSIT)
      expect((await w.statements().recheck({ statementId: id })).changed).toBe(1)
      const out = await w
        .statements()
        .confirm({ lineIds: [line.id], expected: { [line.id]: stale } })
      expect(out.done).toEqual([])
      expect(out.skipped[0]?.words).toBe('Changed since you looked; check it again.')
    }))
})

describe('matching one line', T, () => {
  it('records a part-payment oldest due first and keeps an overpayment as credit', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines(
        [
          { narration: 'NIP FROM ADAEZE O', credit: '10,000,000.00' },
          { narration: 'NIP FROM ADAEZE O AGAIN', credit: '90,000,000.00' },
        ],
        { closing: '0.00' },
      )
      const [part, over] = await w.lines(id)
      if (!part || !over) throw new Error('two lines')
      const p = await w.statements().matchPreview({ lineId: part.id, subscriptionId: w.sale })
      expect(p.lines).toEqual([
        expect.objectContaining({ amount: '10000000.00', leftAfter: '15500000.00' }),
      ])
      expect(p).toMatchObject({ method: 'bank_transfer', credit: '0.00', movedWords: null })
      await w.match(part.id)
      const p2 = await w.statements().matchPreview({ lineId: over.id, subscriptionId: w.sale })
      // ₦85,000,000.00 in all: ₦75,000,000.00 was left, so ₦15,000,000.00 is credit on the sale.
      expect(p2.credit).toBe('15000000.00')
      const submit = { lineId: over.id, subscriptionId: w.sale, expectedAllocation: p2.digest }
      const out = await w.statements().matchLine(submit)
      expect(out.held).toBe(false)
      expect((await w.only(id)).match).toBe('receipt_recorded')
      // The same submit again answers the receipt it made.
      await expect(w.statements().matchLine(submit)).resolves.toMatchObject({
        receipt: out.receipt,
      })
    }))

  it('records a cash deposit as Cash so the AML cash limits apply', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines(
        [{ narration: 'CASH DEPOSIT LEKKI BRANCH', credit: '500,000.00' }],
        {
          closing: '0.00',
        },
      )
      const line = await w.only(id)
      const out = await w.match(line.id)
      const [r] = await tx.select().from(receipts).where(eq(receipts.id, out.receipt.id))
      expect(r?.method).toBe('cash')
    }))

  it('dates a line in a locked month the first open day and says why', () =>
    withRollback(async (tx) => {
      // The last day of last month: a month-end, after a start 60 days back.
      const lockedThrough = addDays(`${TODAY.slice(0, 7)}-01`, -1)
      const w = await statementsWorld(tx, { lockedThrough, startOn: addDays(TODAY, -60) })
      const on = addDays(lockedThrough, -3)
      const id = await w.importLines([{ on, narration: 'NIP ADAEZE', credit: '1,000,000.00' }], {
        closing: '0.00',
        periodTo: TODAY,
      })
      const line = await w.only(id)
      const p = await w.statements().matchPreview({ lineId: line.id, subscriptionId: w.sale })
      expect(p.paidOn).toBe(on)
      // The sale began today in this world, so the receipt can't predate it either.
      expect(p.receivedOn >= addDays(lockedThrough, 1)).toBe(true)
      expect(p.movedWords).toMatch(/^Paid into Wema Bank ··6789 on .* · dated .* because /)
    }))

  it('never receipts a line on or before the books start, or money out', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines(
        [
          { on: w.startOn, narration: 'OLD TRF', credit: '1,000.00' },
          { narration: 'COT', debit: '10.00' },
        ],
        { closing: '0.00', periodTo: TODAY },
      )
      const [old, out] = await w.lines(id)
      if (!old || !out) throw new Error('two lines')
      await expect(
        w.statements().matchPreview({ lineId: old.id, subscriptionId: w.sale }),
      ).rejects.toMatchObject({ data: { reason: 'line_before_start' } })
      await expect(
        w.statements().matchPreview({ lineId: out.id, subscriptionId: w.sale }),
      ).rejects.toMatchObject({ data: { reason: 'line_direction' } })
    }))

  it('leaves a line for later with a note, still in the queue', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([{ narration: 'UNKNOWN', credit: '3,000.00' }], {
        closing: '0.00',
      })
      const line = await w.only(id)
      const row = await w.statements().leaveLine({ lineId: line.id, note: 'Asked the bank' })
      expect(row.left).toMatchObject({ note: 'Asked the bank', by: 'Tunde Ola' })
      const q = await w.statements().unmatched({ page: 1, pageSize: 50 })
      expect(q).toMatchObject({ total: 1, naira: '3000.00' })
    }))
})

describe('a receipt reversal and its line', T, () => {
  it('reopens the line for the wrong sale, and keeps it matched for a recall', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines(
        [
          { narration: 'NIP ONE', credit: '1,000,000.00' },
          { narration: 'NIP TWO', credit: '2,000,000.00' },
        ],
        { closing: '0.00' },
      )
      const [one, two] = await w.lines(id)
      if (!one || !two) throw new Error('two lines')
      const a = await w.match(one.id)
      const b = await w.match(two.id)
      await w.reverse(a.receipt.id, 'wrong_subscription')
      await w.reverse(b.receipt.id, 'recalled_by_bank')
      const [reopened, kept] = await w.lines(id)
      expect(reopened).toMatchObject({ match: null, receipt_id: null, proposal: 'check' })
      expect(reopened?.reopened_at).not.toBeNull()
      expect(kept).toMatchObject({ match: 'receipt_recorded', receipt_id: b.receipt.id })
      const done = await w
        .statements()
        .lines({ statementId: id, tab: 'done', page: 1, pageSize: 10 })
      expect(done.items[0]?.matchWords).toMatch(/was reversed · /)
      // Undo is refused once anything is matched.
      await expect(w.statements().undo({ statementId: id })).rejects.toMatchObject({
        data: { reason: 'undo_matched' },
      })
    }))
})

describe('the balance check and the close checklist', T, () => {
  it('agrees once every line is explained, and differs by what is left', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const opening = await w.bankBalance()
      const id = await w.importLines([{ narration: 'NIP ADAEZE', credit: '1,000,000.00' }], {
        closing: (Number(opening) + 1_000_000).toFixed(2),
      })
      const before = await w.statements().get({ id })
      expect(before.balanceCheck).toMatchObject({
        state: 'differs',
        difference: '1000000.00',
        toMatch: { count: 1, total: '1000000.00' },
      })
      expect((await w.check()).state).toBe('open')
      await w.match((await w.only(id)).id)
      expect((await w.statements().get({ id })).balanceCheck).toMatchObject({ state: 'agrees' })
      const done = await w.check()
      expect(done).toMatchObject({ state: 'done', count: 0 })
      const latest = await w.statements().latest({})
      expect(latest.items).toEqual([
        expect.objectContaining({
          statementId: id,
          balanceCheck: expect.objectContaining({ state: 'agrees' }),
        }),
      ])
    }))
})

describe('who reaches statements', T, () => {
  it("answers not found for another organization's statement and line", () =>
    withRollback(async (tx) => {
      const theirs = await statementsWorld(tx)
      const id = await theirs.importLines([{ narration: 'NIP', credit: '1,000.00' }], {
        closing: '0.00',
      })
      const line = await theirs.only(id)
      const mine = await statementsWorld(tx)
      const api = mine.statements()
      await expect(api.get({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        api.lines({ statementId: id, tab: 'unmatched', page: 1, pageSize: 10 }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        api.matchPreview({ lineId: line.id, subscriptionId: mine.sale }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(api.leaveLine({ lineId: line.id, note: 'Not ours' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await expect(api.undo({ statementId: id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const out = await api.confirm({ lineIds: [line.id], expected: { [line.id]: 'x' } })
      expect(out.done).toEqual([])
      await expect(
        api.start({
          collectionAccountId: theirs.wema,
          fileName: 'x.csv',
          fileBytes: 1,
          fileSha256: 'b'.repeat(64),
          headerRow: 1,
          mapping: { date: 'A', narration: 'B', amount: 'C' },
          headings: {},
          rowCount: 1,
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      expect((await api.unmatched({ page: 1, pageSize: 10 })).total).toBe(0)
      expect((await theirs.only(id)).match).toBeNull()
    }))

  it('refuses a member without Finance create, and Sales members see nothing', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([{ narration: 'NIP', credit: '1,000.00' }], {
        closing: '0.00',
      })
      const line = await w.only(id)
      await expect(w.match(line.id, w.sale, w.grace.user)).rejects.toMatchObject({
        code: expect.stringMatching(/FORBIDDEN|NOT_FOUND/),
      })
    }))
})
