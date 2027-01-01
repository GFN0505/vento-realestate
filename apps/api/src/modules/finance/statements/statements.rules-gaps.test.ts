import { addDays, parseSubscriptionRef, paymentReference } from '@vento/shared'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { receipts } from '@/db/schema'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import { setOverride } from '@/test/factories'
import { asReplica, settlement, subRef, type Tx } from './statements.gaps.test-world'
import { type StatementsWorld, statementsWorld } from './statements.test-world'

// Finance slice 14 PR 1, gaps (plan §9): the rules' day and kobo boundaries, two candidates,
// cash words, reopened lines, Confirm's refusals and retries, and reversal reopening.

const T = { timeout: 60_000 }
const day = (n: number) => addDays(TODAY, n)

const detailLines = async (w: StatementsWorld, statementId: string) => {
  const out = []
  for (const tab of ['exact', 'check', 'unmatched', 'debits', 'done'] as const) {
    const p = await w.statements().lines({ statementId, tab, page: 1, pageSize: 100 })
    out.push(...p.items)
  }
  return out
}

const move = (tx: Tx, receiptId: string, on: string) =>
  asReplica(tx, sql`update receipts set received_on = ${on} where id = ${receiptId}`)

const credit = (narration: string, amount: string, on = TODAY, reference?: string) => ({
  narration,
  credit: amount,
  on,
  ...(reference && { reference }),
})

describe('rule (1), already recorded: the edges', T, () => {
  it.each([
    [-3, 'already_recorded'],
    [3, 'already_recorded'],
    [-4, 'none'],
    [4, 'none'],
  ])('a receipt %i days from the line is %s', (offset, expected) =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const made = await w.record(w.tunde.user, w.sale, '1000000.00')
      const lineOn = day(-10)
      await move(tx, made.receipt.id, addDays(lineOn, offset))
      const id = await w.importLines([credit('NIP', '1,000,000.00', lineOn)], {
        closing: '0.00',
        periodTo: TODAY,
      })
      expect((await w.only(id)).proposal).toBe(expected)
    }),
  )

  it('needs the amount to the kobo and references that agree ignoring case and spaces', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await w.record(w.tunde.user, w.sale, '1000000.00', { reference: 'ab c1' })
      const id = await w.importLines(
        [
          credit('NIP A', '1,000,000.01'),
          credit('NIP B', '999,999.99'),
          credit('NIP C', '1,000,000.00', TODAY, 'ZZZ'),
        ],
        { closing: '0.00' },
      )
      expect((await w.lines(id)).map((l) => l.proposal)).toEqual(['none', 'none', 'none'])
      const same = await w.importLines([credit('NIP D', '1,000,000.00', TODAY, 'A B C 1')], {
        closing: '0.00',
      })
      expect((await w.only(same)).proposal).toBe('already_recorded')
    }))

  it('two receipts that fit make a Check naming both, which Confirm never takes', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await w.record(w.tunde.user, w.sale, '1000000.00')
      await w.record(w.tunde.user, w.sale, '1000000.00')
      const id = await w.importLines([credit('NIP', '1,000,000.00')], { closing: '0.00' })
      const line = await w.only(id)
      expect(line.proposal).toBe('check')
      const [shown] = await detailLines(w, id)
      expect(shown?.proposalWords).toMatch(/RCT-\d+ or RCT-\d+ could be this line\./)
      const out = await w.confirm(id, [line.id])
      expect(out.done).toEqual([])
      expect(out.skipped).toHaveLength(1)
    }))

  it('one receipt that fits two lines makes both Checks, and it links only once', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const made = await w.record(w.tunde.user, w.sale, '1000000.00')
      const id = await w.importLines(
        [credit('NIP ONE', '1,000,000.00'), credit('NIP TWO', '1,000,000.00')],
        { closing: '0.00' },
      )
      const [a, b] = await w.lines(id)
      expect([a?.proposal, b?.proposal]).toEqual(['check', 'check'])
      await w.statements().link({ lineId: a?.id ?? '', receiptId: made.receipt.id })
      await expect(
        w.statements().link({ lineId: b?.id ?? '', receiptId: made.receipt.id }),
      ).rejects.toMatchObject({ code: 'CONFLICT', data: { reason: 'not_a_candidate' } })
    }))

  it('ignores a reversed receipt', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const made = await w.record(w.tunde.user, w.sale, '1000000.00')
      await w.reverse(made.receipt.id)
      const id = await w.importLines([credit('NIP', '1,000,000.00')], { closing: '0.00' })
      expect((await w.only(id)).proposal).toBe('none')
      await expect(
        w.statements().link({ lineId: (await w.only(id)).id, receiptId: made.receipt.id }),
      ).rejects.toMatchObject({ data: { reason: 'not_a_candidate' } })
    }))
})

describe('rule (2) and (2b), Paystack settlements: the edges', T, () => {
  const line = (on: string) => credit('PAYSTACK', '2,462,500.00', on)

  it.each([
    [-2, 'settlement'],
    [2, 'settlement'],
    [-3, 'none'],
    [3, 'none'],
  ])('a settlement %i days from the line is %s', (offset, expected) =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const lineOn = day(-10)
      await settlement(tx, w, { on: addDays(lineOn, offset) })
      const id = await w.importLines([line(lineOn)], { closing: '0.00', periodTo: TODAY })
      expect((await w.only(id)).proposal).toBe(expected)
    }),
  )

  it('two settlements are a Check; a not-naira one is ignored', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      await settlement(tx, w, { check: 'not_naira' })
      const none = await w.importLines([line(TODAY)], { closing: '0.00' })
      expect((await w.only(none)).proposal).toBe('none')
      await settlement(tx, w)
      await settlement(tx, w)
      expect((await w.statements().recheck({ statementId: none })).changed).toBe(1)
      expect((await w.only(none)).proposal).toBe('check')
    }))

  it('(2b) a settlement posted to another account is a Check and is never linked', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const other = await asReplica(
        tx,
        sql`insert into collection_accounts (organization_id, entity_id, bank_code, bank_name,
            account_name, account_number, currency, created_by_user_id)
          values (${w.org.id}, ${w.victoria.id}, '044', 'Access Bank', 'Second', '1111111234', 'NGN',
            ${w.org.owner.id}) returning id`,
      )
      const account = (other.rows[0] as { id: string }).id
      const sid = await settlement(tx, w, { account })
      const id = await w.importLines([line(TODAY)], { closing: '0.00' })
      const l = await w.only(id)
      expect(l.proposal).toBe('check')
      const [shown] = await detailLines(w, id)
      expect(shown?.proposalWords).toMatch(/posted to .*1234\. Check Settles to in Paystack/)
      await expect(w.statements().link({ lineId: l.id, settlementId: sid })).rejects.toMatchObject({
        data: { reason: 'not_a_candidate' },
      })
    }))
})

describe('rule (3), the SUB number: kobo and cash', T, () => {
  it('only the exact amount due is Exact; a kobo over or under is a Check', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const id = await w.importLines(
        [
          credit(`A ${ref}`, '25,500,000.00'),
          credit(`B ${ref}`, '25,500,000.01'),
          credit(`C ${ref}`, '25,499,999.99'),
          credit(`D ${ref} and SUB-999999`, '25,500,000.00'),
        ],
        { closing: '0.00' },
      )
      expect((await w.lines(id)).map((l) => l.proposal)).toEqual([
        'exact',
        'check',
        'check',
        'none',
      ])
    }))

  it.each(['CASH DEP LEKKI', 'csh dep lekki', 'Cash   Lodgement VI', 'CASH DEPOSIT', 'CASH LODG'])(
    '"%s" is never Exact, and is not in the bulk confirm',
    (words) =>
      withRollback(async (tx) => {
        const w = await statementsWorld(tx)
        const ref = await subRef(tx, w.sale)
        const id = await w.importLines([credit(`${words} ${ref}`, '25,500,000.00')], {
          closing: '0.00',
        })
        expect((await w.only(id)).proposal).toBe('check')
        expect((await w.statements().get({ id })).exact).toEqual({ count: 0, total: '0.00' })
      }),
  )

  it('a cash deposit over the AML limit is recorded as cash and held', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([credit('CASH DEP LEKKI', '25,500,000.00')], {
        closing: '0.00',
      })
      const out = await w.match((await w.only(id)).id)
      expect(out.held).toBe(true)
      const [r] = await tx.select().from(receipts).where(eq(receipts.id, out.receipt.id))
      expect(r).toMatchObject({ method: 'cash', status: 'held', amount: '25500000.00' })
    }))
})

describe('rule (3), the payment reference (three ways to get paid, B1)', T, () => {
  it('a right check letter is Exact, a wrong one a Check, a bare sale number Exact', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const right = paymentReference(parseSubscriptionRef(ref) ?? 0)
      const wrong = `${right.slice(0, -1)}${right.endsWith('Q') ? 'X' : 'Q'}`
      const digits = right.slice(0, -1)
      const bad = wrong.slice(-1)
      // [narration, proposal, sale proposed]: a wrong letter leaves the sale for the person to pick.
      const cases: [string, string, string | null][] = [
        [`NIP/${right}/ADA`, 'exact', w.sale],
        [`NIP/${wrong}/ADA`, 'check', null],
        [`TRF ${digits} ${bad}`, 'check', null],
        [`TRF ${digits}-${bad}-DEPOSIT`, 'check', null],
        [`TRF ${digits}.${right.slice(-1)}`, 'exact', w.sale],
        [`TRF ${ref}`, 'exact', w.sale],
        [`${digits} GARBA`, 'exact', w.sale],
      ]
      for (const [narration, proposal, sale] of cases) {
        const id = await w.importLines([credit(narration, '25,500,000.00')], { closing: '0.00' })
        const l = await w.only(id)
        expect([narration, l.proposal, l.proposed_subscription_id]).toEqual([
          narration,
          proposal,
          sale,
        ])
      }
    }))
})

describe('Confirm: one line refused never undoes the others', T, () => {
  it('records the first of two lines for one deposit and skips the second', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const id = await w.importLines(
        [credit(`ONE ${ref}`, '25,500,000.00'), credit(`TWO ${ref}`, '25,500,000.00')],
        { closing: '0.00' },
      )
      const ids = (await w.lines(id)).map((l) => l.id)
      const out = await w.confirm(id, ids)
      expect(out.done.map((d) => d.lineId)).toEqual([ids[0]])
      expect(out.skipped).toEqual([
        { lineId: ids[1], words: 'Changed since you looked; check it again.' },
      ])
      expect((await w.lines(id)).map((l) => l.match)).toEqual(['receipt_recorded', null])
    }))

  it('skips a line with no digest, and refuses 26 lines or a repeated line', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const id = await w.importLines([credit(ref, '25,500,000.00')], { closing: '0.00' })
      const l = await w.only(id)
      const out = await w.statements().confirm({ lineIds: [l.id], expected: {} })
      expect(out).toMatchObject({ done: [] })
      expect(out.skipped).toHaveLength(1)
      const many = Array.from(
        { length: 26 },
        (_, i) => `01936f1e-8b2a-7c3d-9e4f-${String(i).padStart(12, '0')}`,
      )
      await expect(w.statements().confirm({ lineIds: many, expected: {} })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      })
      await expect(
        w.statements().confirm({ lineIds: [l.id, l.id], expected: {} }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it("another person's retry of a confirmed batch is skipped, not answered as done", () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const id = await w.importLines([credit(ref, '25,500,000.00')], { closing: '0.00' })
      const l = await w.only(id)
      const digest = await w.digestOf(id, l.id)
      const input = { lineIds: [l.id], expected: { [l.id]: digest } }
      expect((await w.statements().confirm(input)).done).toHaveLength(1)
      const other = await w.statements(w.aisha.user).confirm(input)
      expect(other.done).toEqual([])
      await expect(
        w.statements(w.aisha.user).link({ lineId: l.id, receiptId: l.id }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
    }))

  it('matchLine refuses a preview made before the money moved', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([credit('NIP', '30,000,000.00')], { closing: '0.00' })
      const l = await w.only(id)
      const p = await w.statements().matchPreview({ lineId: l.id, subscriptionId: w.sale })
      await w.record(w.tunde.user, w.sale, '1000000.00')
      await expect(
        w.statements().matchLine({
          lineId: l.id,
          subscriptionId: w.sale,
          expectedAllocation: p.digest,
        }),
      ).rejects.toMatchObject({ data: { reason: 'allocation_changed' } })
      expect((await w.only(id)).match).toBeNull()
    }))
})

describe('a bank reference used before (a standing order)', T, () => {
  // Plan §5 "match.ts": the duplicate warning is skipped only for a linked receipt, but a line
  // has no way to answer the warning (no `duplicateOf`), so it must not be left unmatchable.
  it('is linked, not receipted again, when an older receipt has the same reference and amount', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const old = await w.record(w.tunde.user, w.sale, '1000000.00', { reference: 'STO-77' })
      await move(tx, old.receipt.id, day(-30))
      const id = await w.importLines([credit('STANDING ORDER', '1,000,000.00', TODAY, 'STO-77')], {
        closing: '0.00',
      })
      const l = await w.only(id)
      expect(l.proposal).toBe('none')
      // Owner (PR 1 review Q1): the line path never records over a possible duplicate; it names
      // the receipt and points at Link, and Link takes it within the duplicate window.
      await expect(w.match(l.id)).rejects.toMatchObject({
        data: {
          reason: 'possible_duplicate_receipt',
          receipt: { id: old.receipt.id, number: old.receipt.number },
        },
      })
      await w.statements().link({ lineId: l.id, receiptId: old.receipt.id })
      expect(await w.only(id)).toMatchObject({
        match: 'receipt_linked',
        receipt_id: old.receipt.id,
      })
    }))
})

describe('reversals and their lines', T, () => {
  const reverseFor = async (w: StatementsWorld, id: string, reason: 'wrong_amount' | 'other') => {
    const out = await w.client(w.tunde.user).client.finance.receipts.reverse({
      id,
      reason,
      note: 'Wrong one',
    })
    if (out.status !== 'pending') throw new Error('expected pending')
    await w
      .client(w.aisha.user)
      .client.approvals.decide({ requestId: out.requestId, decision: 'approve' })
  }

  it.each(['wrong_amount', 'other'] as const)('%s reopens the line', (reason) =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([credit('NIP', '1,000,000.00')], { closing: '0.00' })
      const out = await w.match((await w.only(id)).id)
      await reverseFor(w, out.receipt.id, reason)
      expect(await w.only(id)).toMatchObject({ match: null, receipt_id: null, posted_on: null })
    }),
  )

  it('AML review keeps the line matched', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([credit('NIP', '1,000,000.00')], { closing: '0.00' })
      const out = await w.match((await w.only(id)).id)
      await w.reverse(out.receipt.id, 'aml_review')
      expect((await w.only(id)).match).toBe('receipt_recorded')
    }))

  it('recorded twice reopens a linked line, and Check again links the receipt that remains', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const first = await w.record(w.tunde.user, w.sale, '1000000.00')
      const id = await w.importLines([credit('NIP', '1,000,000.00')], { closing: '0.00' })
      const l = await w.only(id)
      await w.confirm(id, [l.id])
      const second = await w.record(w.tunde.user, w.sale, '1000000.00')
      await w.reverse(first.receipt.id, 'recorded_twice')
      expect((await w.only(id)).match).toBeNull()
      await w.statements().recheck({ statementId: id })
      expect(await w.only(id)).toMatchObject({
        proposal: 'already_recorded',
        proposed_receipt_id: second.receipt.id,
      })
    }))

  it('reopens even with the bank import feature off', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([credit('NIP', '1,000,000.00')], { closing: '0.00' })
      const out = await w.match((await w.only(id)).id)
      await setOverride(tx, w.org, {
        kind: 'release',
        key: 'finance.bank_import',
        enabled: false,
      })
      await expect(w.statements().get({ id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await w.reverse(out.receipt.id, 'wrong_subscription')
      expect((await w.only(id)).match).toBeNull()
    }))

  it('a reopened line is never Exact again, and its reason does not say the amount is wrong', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const ref = await subRef(tx, w.sale)
      const id = await w.importLines([credit(ref, '25,500,000.00')], { closing: '0.00' })
      const l = await w.only(id)
      const out = await w.confirm(id, [l.id])
      await w.reverse(out.done[0]?.receipt?.id ?? '')
      await w.statements().recheck({ statementId: id })
      expect((await w.only(id)).proposal).toBe('check')
      const [shown] = await detailLines(w, id)
      // The deposit is due again and the line is for exactly it.
      expect(shown?.proposalWords).not.toMatch(/amount isn't what's due/)
    }))

  it('allows Undo once the only match has been reversed', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const id = await w.importLines([credit('NIP', '1,000,000.00')], { closing: '0.00' })
      const out = await w.match((await w.only(id)).id)
      await expect(w.statements().undo({ statementId: id })).rejects.toMatchObject({
        data: { reason: 'undo_matched' },
      })
      await w.reverse(out.receipt.id)
      await expect(w.statements().undo({ statementId: id })).resolves.toEqual({ undone: true })
    }))
})

describe('dating against a locked month and the books start', T, () => {
  const monthEndBefore = (iso: string) => addDays(`${iso.slice(0, 7)}-01`, -1)
  const lastMonthEnd = monthEndBefore(TODAY)
  const twoMonthsBack = monthEndBefore(lastMonthEnd)

  const oldSale = (tx: Tx, w: StatementsWorld) =>
    asReplica(tx, sql`update subscriptions set subscribed_on = ${day(-200)} where id = ${w.sale}`)

  it('confirms an exact line in a locked month on the first open day', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx, { startOn: day(-200), lockedThrough: twoMonthsBack })
      await oldSale(tx, w)
      const ref = await subRef(tx, w.sale)
      const on = addDays(twoMonthsBack, -3)
      const id = await w.importLines([credit(ref, '25,500,000.00', on)], {
        closing: '0.00',
        periodTo: TODAY,
      })
      const out = await w.confirm(id, [(await w.only(id)).id])
      expect(out.skipped).toEqual([])
      expect((await w.only(id)).posted_on).toBe(addDays(twoMonthsBack, 1))
    }))

  it('keeps saying the month was locked after a later month is locked too', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx, { startOn: day(-200), lockedThrough: twoMonthsBack })
      await oldSale(tx, w)
      const on = addDays(twoMonthsBack, -3)
      const id = await w.importLines([credit('NIP', '1,000,000.00', on)], {
        closing: '0.00',
        periodTo: TODAY,
      })
      await w.match((await w.only(id)).id)
      await asReplica(
        tx,
        sql`update books_settings set locked_through = ${lastMonthEnd}
          where organization_id = ${w.org.id} and entity_id = ${w.victoria.id}`,
      )
      const [shown] = await detailLines(w, id)
      expect(shown?.movedWords).toMatch(/because .* is locked/)
    }))

  it('a line the day after the start is receipted; on the start it is not', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx, { startOn: day(-30) })
      await oldSale(tx, w)
      const id = await w.importLines(
        [credit('ON', '1,000.00', day(-30)), credit('AFTER', '1,000.00', day(-29))],
        { closing: '0.00', periodTo: TODAY },
      )
      expect((await w.lines(id)).map((l) => l.proposal)).toEqual(['before_start', 'none'])
      const after = (await w.lines(id))[1]?.id ?? ''
      await expect(w.match(after)).resolves.toBeDefined()
    }))

  it('with the books not started, the receipt keeps the line day', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx, { started: false })
      await oldSale(tx, w)
      const id = await w.importLines([credit('NIP', '1,000.00', day(-40))], {
        closing: '0.00',
        periodTo: TODAY,
      })
      await w.match((await w.only(id)).id)
      expect((await w.only(id)).posted_on).toBe(day(-40))
      expect((await w.statements().get({ id })).balanceCheck.state).toBe('unavailable')
    }))
})

describe('money to the kobo', T, () => {
  it('totals credits and debits exactly and reports a one-kobo difference', () =>
    withRollback(async (tx) => {
      const w = await statementsWorld(tx)
      const opening = await w.bankBalance()
      expect(opening).toBe('0.00')
      const id = await w.importLines(
        [credit('A', '0.10'), credit('B', '0.20'), { narration: 'C', debit: '0.01' }],
        { closing: '0.01' },
      )
      const d = await w.statements().get({ id })
      expect(d.statement).toMatchObject({ credits: '0.30', debits: '0.01' })
      expect(d.balanceCheck).toMatchObject({
        state: 'differs',
        difference: '0.01',
        toMatch: { count: 2, total: '0.30' },
        debitsOpen: { count: 1, total: '0.01' },
      })
      expect(DEPOSIT).toBe('25500000.00')
    }))
})
