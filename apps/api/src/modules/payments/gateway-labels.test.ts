import { BANK_CHILD_RENAME_MESSAGE, bankChildKeptMessage, lagosTodayIso } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { ledgerAccounts } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createGatewayAccount, ledgerReady } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { payAs, payInput, payWorld } from '../finance/bills/bills.pay.test-world'
import { billPaymentsOf } from '../finance/bills/payments-read'
import { readTaxesMonth } from '../finance/taxes/periods'
import { describeRemittanceReversal } from '../finance/taxes/remittance-reversal-approval'
import { DEC, remitAs, remitIn, taxesWorld } from '../finance/taxes/taxes.test-world'
import { approve, manualWorld, sentJournal } from '../ledger/manual/manual.test-world'
import { collectionAccountBalances } from '../ledger/views/balances'
import { entryLinesPage } from '../ledger/views/entry'
import { refundsWorld } from './refunds/refunds.test-world'

// Finance slice 11 (plan §9): every label reader shows "Paystack · …" without throwing. People
// can't write these rows (0119 refuses), but slice 12's Paystack postings will, so a stored row
// is repointed with triggers off (test only) and each reader read.

const T = { timeout: 120_000 }
const LABEL = 'Paystack · Victoria Gardens Dev. Ltd'

const ledger = vi.hoisted(() => ({ ledgerPost: vi.fn(async () => {}) }))
vi.mock('./ledger-seam', async (original) => {
  const real = await original<typeof import('./ledger-seam')>()
  ledger.ledgerPost.mockImplementation(real.ledgerPost as never)
  return { ...real, ...ledger }
})

const gatewayOf = (tx: DbOrTx, org: { id: string; owner: { id: string } }, entityId: string) =>
  createGatewayAccount(tx, {
    organizationId: org.id,
    entityId,
    companyName: 'Victoria Gardens Dev. Ltd',
    createdByUserId: org.owner.id,
  })

async function repoint(tx: DbOrTx, table: string, organizationId: string, account: string) {
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update ${sql.identifier(table)} set collection_account_id = ${account}
    where organization_id = ${organizationId}`)
  await tx.execute(sql`set local session_replication_role = origin`)
}

describe('label readers with a gateway', () => {
  it('bill payments name the gateway', T, () =>
    withRollback(async (tx) => {
      const w = await payWorld(tx)
      const gw = await gatewayOf(tx, w.org, w.victoria.id)
      await payAs(tx, w, await payInput(w, w.billId, '100.00'))
      await repoint(tx, 'bill_payments', w.org.id, gw)
      const [payment] = await billPaymentsOf(tx, w.org.id, w.billId)
      expect(payment?.account).toBe(LABEL)
    }),
  )

  it('the taxes month and the reversal approval name the gateway', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const gw = await gatewayOf(tx, w.org, w.victoria.id)
      await remitAs(tx, w, remitIn(w))
      await repoint(tx, 'wht_remittances', w.org.id, gw)
      const ctx = await w.ctx(w.tunde.user)
      const month = await readTaxesMonth(ctx, { month: DEC }, lagosTodayIso())
      expect(JSON.stringify(month)).toContain(`"account":"${LABEL}"`)
      const [r] = (
        await tx.execute<{ id: string }>(
          sql`select id from wht_remittances where organization_id = ${w.org.id}`,
        )
      ).rows
      const summary = await describeRemittanceReversal(tx, ctx, {
        remittanceId: r?.id ?? '',
        reason: 'Paid twice',
      })
      expect(JSON.stringify(summary)).toContain(`${LABEL} · ref `)
    }),
  )

  it('a refund payment names the gateway, with no number', T, () =>
    withRollback(async (tx) => {
      const w = await refundsWorld(tx)
      const gw = await gatewayOf(tx, w.org, w.victoria.id)
      const sub = await w.paidSale('A-02')
      const { refundId } = await w.endWithRefund(sub, 'cancelled')
      await w.pay(w.tunde.user, refundId, '1000.00')
      await repoint(tx, 'refund_payments', w.org.id, gw)
      const refund = await w
        .client(w.tunde.user)
        .client.finance.refunds.get({ subscriptionId: sub })
      expect(refund?.payments[0]?.account).toEqual({ id: gw, bankName: LABEL, accountTail: '' })
    }),
  )

  it('a journal line, the chart’s refusals and balances name the gateway', T, () =>
    withRollback(async (tx) => {
      const w = await manualWorld(tx)
      const gw = await gatewayOf(tx, w.org, w.victoria.id)
      await ledgerReady(tx, w.org)
      const [child] = await tx
        .select()
        .from(ledgerAccounts)
        .where(
          and(
            eq(ledgerAccounts.organizationId, w.org.id),
            eq(ledgerAccounts.collectionAccountId, gw),
          ),
        )
      if (!child) throw new Error('no gateway child')
      const lines = [
        { accountId: w.prepaid, side: 'debit', amount: '100.00' },
        { accountId: child.id, side: 'credit', amount: '100.00' },
      ]
      // A control account: not without the reason.
      await expect(sentJournal(w, { lines, reason: undefined })).rejects.toBeTruthy()
      const { requestId } = await sentJournal(w, { lines, reason: 'Testing the gateway' })
      await approve(w.ctx.musa, requestId)
      const [entry] = (
        await tx.execute<{ id: string }>(
          sql`select id from journal_entries where organization_id = ${w.org.id}
            and source_type = 'manual_journal'`,
        )
      ).rows
      const detail = await entryLinesPage(w.ctx.owner, {
        id: entry?.id ?? '',
        page: 1,
        pageSize: 50,
      })
      expect(JSON.stringify(detail)).toContain(`"bankAccount":"${LABEL}"`)
      const balances = await collectionAccountBalances(w.ctx.owner, [gw], '2026-12-31')
      expect(balances.items).toEqual([expect.objectContaining({ collectionAccountId: gw })])
      expect(JSON.stringify(balances)).toContain('-100.00')
      const chart = clientAs(tx, w.org.owner).client.accounting.chart
      const at = { id: child.id, version: child.version }
      await expect(chart.archive(at)).rejects.toMatchObject({
        message: bankChildKeptMessage(LABEL),
      })
      await expect(chart.rename({ ...at, name: 'Renamed' })).rejects.toMatchObject({
        message: BANK_CHILD_RENAME_MESSAGE,
      })
    }),
  )
})
