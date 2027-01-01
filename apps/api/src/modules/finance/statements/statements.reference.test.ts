import { paymentReference } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { DEPOSIT } from '@/modules/payments/receipts.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import type { Tx } from './statements.gaps.test-world'
import { type StatementsWorld, statementsWorld } from './statements.test-world'

// Three ways to get paid, B1 (decision 0096): a payment reference with the wrong check letter is a
// Check that a person decides, whatever the amount says.

const T = { timeout: 60_000 }

/** Adaeze's sale is SUB-0001; Chidi's C-01, offered after it, is SUB-0002. */
async function twoSales(tx: Tx) {
  const w = await statementsWorld(tx)
  const chidiSale = await w.offer('C-01', w.chidi.id, { listPrice: '98000000.00' })
  return { w, chidiSale }
}

const imported = async (w: StatementsWorld, narration: string, amount = '25,500,000.00') => {
  const id = await w.importLines([{ narration, credit: amount, on: TODAY }], { closing: '0.00' })
  return { statementId: id, line: await w.only(id) }
}

/** The letter of sale 1 on the digits of sale 2: a neighbour's number typed by mistake. */
const SWAPPED = `SUB0002${paymentReference(1).slice(-1)}`

describe('a wrong check letter', T, () => {
  it('is a Check naming the digits’ sale in words, proposing no sale (review 8)', () =>
    withRollback(async (tx) => {
      const { w } = await twoSales(tx)
      const { statementId, line } = await imported(w, `NIP/${SWAPPED}/ADA`, '29,400,000.00')
      // The digits may be another buyer's sale: the person picks the sale.
      expect(line).toMatchObject({ proposal: 'check', proposed_subscription_id: null })
      const page = await w.statements().lines({ statementId, tab: 'check', page: 1, pageSize: 10 })
      expect(page.items[0]?.proposalWords).toBe(
        "The check letter doesn't match SUB-0002. Check it's the right buyer.",
      )
    }))

  it('is never recorded by the one-click confirm, but a person can match it', () =>
    withRollback(async (tx) => {
      const { w } = await twoSales(tx)
      const wrong = `SUB0001${paymentReference(2).slice(-1)}`
      const { statementId, line } = await imported(w, wrong)
      const out = await w.confirm(statementId, [line.id])
      expect(out.done).toEqual([])
      expect(out.skipped).toHaveLength(1)
      await w.match(line.id)
      expect((await w.only(statementId)).match).toBe('receipt_recorded')
    }))

  it('proposes nothing when the digits name no sale', () =>
    withRollback(async (tx) => {
      const { w } = await twoSales(tx)
      const { line } = await imported(w, `SUB0999${paymentReference(1).slice(-1)}`)
      expect(line).toMatchObject({ proposal: 'none', proposed_subscription_id: null })
    }))

  it('gives way to a receipt already recorded for the money', () =>
    withRollback(async (tx) => {
      const { w } = await twoSales(tx)
      await w.record(w.tunde.user, w.sale, DEPOSIT)
      const { line } = await imported(w, `SUB0001${paymentReference(2).slice(-1)}`)
      expect(line.proposal).toBe('already_recorded')
    }))

  it('names no sale when two references disagree', () =>
    withRollback(async (tx) => {
      const { w } = await twoSales(tx)
      const { line } = await imported(w, `${paymentReference(1)} ${paymentReference(2)}`)
      expect(line).toMatchObject({ proposal: 'none', proposed_subscription_id: null })
    }))
})
