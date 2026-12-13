import type { Currency, ReceiptMethod } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, subscriptions } from '@/db/schema'
import { TODAY } from '@/modules/sales/sales.test-world'
import { saleInput, subscribeWorld } from '@/modules/sales/subscriptions.test-world'
import { createApprovalRule, createMember, type TestUser } from '@/test/factories'
import { expectedAllocation } from './receipts-read'

// The receipts tests' world (payments plan §10): the subscribe world (Victoria Gardens Phase 2,
// Adaeze NIN verified, Chidi passport verified) plus Tunde Ola (Finance, records receipts),
// Ngozi Adeyemi (Land & legal: Compliance edit, clears held cash), Wema Bank NGN for Victoria
// Gardens Dev. Ltd and Access Bank NGN for Parkview. Adaeze is offered A-02 at ₦85,000,000 on
// 24 months: deposit ₦25,500,000.00, then 23 × ₦2,479,167.00 and ₦2,479,159.00.

export const DEPOSIT = '25500000.00'
export const CONTRACT = '85000000.00'

export async function receiptsWorld(db: DbOrTx) {
  const w = await subscribeWorld(db)
  const tunde = await createMember(db, w.org, { role: 'finance', name: 'Tunde Ola' })
  const ngozi = await createMember(db, w.org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
  const account = async (entityId: string, bankName: string, number: string, currency = 'NGN') => {
    const [a] = await db
      .insert(collectionAccounts)
      .values({
        organizationId: w.org.id,
        entityId,
        bankCode: currency === 'NGN' ? '035' : null,
        bankName,
        accountName: 'Collections',
        accountNumber: number,
        currency,
        createdByUserId: w.org.owner.id,
      })
      .returning({ id: collectionAccounts.id })
    if (!a) throw new Error('no account')
    return a.id
  }
  const wema = await account(w.victoria.id, 'Wema Bank', '0123456789')
  const vgGbp = await account(w.victoria.id, 'Wema Bank GBP', 'GB29NWBK60161331926819', 'GBP')
  const access = await account(w.parkview.id, 'Access Bank', '0987654321')
  const vgUsd = await account(w.victoria.id, 'Wema Bank USD', 'US64SVBKUS6S3300958879', 'USD')
  /** An offered sale of `unit` to `contactId` on 24 months (NGN unless fx). */
  const offer = async (
    unit: string,
    contactId: string,
    o: { listPrice?: string; fx?: { rate: string; currency?: 'GBP' | 'USD' } } = {},
  ) => {
    const out = await w.client(w.grace.user).client.sales.subscriptions.create(
      saleInput({
        unitId: await w.unitId(unit),
        contactId,
        priceListId: w.list.id,
        listPrice: o.listPrice ?? '85000000.00',
        plan: w.plan24,
        emailLetter: false,
        ...(o.fx && {
          currency: o.fx.currency ?? ('GBP' as const),
          fx: { rate: o.fx.rate, source: 'cbn_official' as const, date: TODAY },
        }),
      }),
    )
    if (out.status !== 'created') throw new Error('expected created')
    return out.subscription.id
  }
  /** What the Record receipt sheet sends for `amount`, with the preview's digest. */
  const input = async (
    subscriptionId: string,
    amount: string,
    o: {
      method?: ReceiptMethod
      account?: string
      reference?: string | null
      currency?: Currency
      fx?: { rate: string; source: 'cbn_official' | 'bank' | 'manual'; date: string } | null
      receivedOn?: string
      duplicateOf?: string | null
      email?: boolean
      requestKey?: string
    } = {},
  ) => ({
    subscriptionId,
    amount,
    currency: o.currency ?? ('NGN' as Currency),
    receivedOn: o.receivedOn ?? TODAY,
    method: o.method ?? ('bank_transfer' as ReceiptMethod),
    collectionAccountId: o.account ?? wema,
    bankReference: o.reference === undefined ? null : o.reference,
    note: null,
    fx: o.fx ?? null,
    expectedAllocation: await expectedAllocation(db, w.org.id, subscriptionId, amount, TODAY),
    duplicateOf: o.duplicateOf ?? null,
    emailReceipt: o.email ?? true,
    requestKey: o.requestKey ?? null,
  })
  const record = async (user: TestUser, ...args: Parameters<typeof input>) =>
    w.client(user).client.finance.receipts.record(await input(...args))
  const status = async (id: string) =>
    (
      await db
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(and(eq(subscriptions.organizationId, w.org.id), eq(subscriptions.id, id)))
    )[0]?.status
  const reverseRule = () =>
    createApprovalRule(db, w.org, { actionKey: 'finance.receipt.reverse', steps: [['finance']] })
  return {
    ...w,
    tunde,
    ngozi,
    wema,
    vgGbp,
    vgUsd,
    access,
    offer,
    input,
    record,
    status,
    reverseRule,
  }
}

export type ReceiptsWorld = Awaited<ReturnType<typeof receiptsWorld>>
