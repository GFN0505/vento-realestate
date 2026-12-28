import { type FxCurrency, saleUnitLabel, subscriptionRef } from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'

// A company's revaluation units as at a day (Finance slice 7 plan §5 "Revaluation units",
// decision 0078), from its own journal lines only: every *revalues* account's foreign lines
// dated on or before the day, one unit per foreign bank account's own ledger account and one per
// sale and currency on refunds payable (2220). Naira lines on those accounts are in no unit. Each
// account's lines are a range of the account-and-date index (the revalues accounts are few), so
// the read is bounded by the lines on them, never the company's whole ledger.

export type Unit = {
  /** "account:currency" for a bank account; "account:currency:sale" on refunds payable. */
  key: string
  accountId: string
  accountCode: string
  accountName: string
  /** "1150-01 Bank: Access GBP ··4410", or "SUB-0098 · Refunds payable". */
  label: string
  /** Archived in the chart. */
  archived: boolean
  /** Not on, or switched off, in the company. */
  off: boolean
  currency: FxCurrency
  collectionAccountId: string | null
  subscriptionId: string | null
  saleNumber: number | null
  /** The sale's buyer and project (2220 units), as the inputs and the entry name them. */
  contactId: string | null
  projectId: string | null
  /** Signed, debit positive. */
  balance: string
  carrying: string
}

type Raw = {
  account_id: string
  code: string
  name: string
  archived: boolean
  off: boolean
  currency: FxCurrency
  collection_account_id: string | null
  subscription_id: string | null
  sale_number: number | null
  contact_id: string | null
  project_id: string | null
  balance: string
  carrying: string
}

/**
 * The SQL alone, for the perf test's EXPLAIN. Two branches over the revalues accounts:
 *  - a bank account's ledger account (1150's children): its lines are all in its currency (each
 *    names the bank account, 0101's journal_lines_valid, and journal_lines_bank_fk ties the line's
 *    currency to the bank account's), so one sum per account reads 0098's covering index only;
 *  - any other (2220): grouped by currency and sale, which reads the matching lines' rows.
 */
export function unitsQuery(organizationId: string, entityId: string, on: string) {
  return sql`
    with u as (
      select a.id as account_id, a.currency::text as currency, null::uuid as subscription_id,
        b.balance, b.carrying
      from ledger_accounts a
      cross join lateral (
        select sum(l.currency_amount) as balance, sum(l.debit - l.credit) as carrying
        from journal_lines l
        where l.organization_id = a.organization_id and l.entity_id = ${entityId}
          and l.account_id = a.id and l.entry_date <= ${on}
      ) b
      where a.organization_id = ${organizationId} and a.revalues
        and a.collection_account_id is not null and a.currency is not null
        and a.entity_id = ${entityId}
        and (b.balance <> 0 or b.carrying <> 0)
      union all
      select a.id, g.currency, g.subscription_id, g.balance, g.carrying
      from ledger_accounts a
      cross join lateral (
        select l.currency::text as currency, l.subscription_id,
          sum(l.currency_amount) as balance, sum(l.debit - l.credit) as carrying
        from journal_lines l
        where l.organization_id = a.organization_id and l.entity_id = ${entityId}
          and l.account_id = a.id and l.entry_date <= ${on} and l.currency <> 'NGN'
        group by 1, 2
        having sum(l.currency_amount) <> 0 or sum(l.debit - l.credit) <> 0
      ) g
      where a.organization_id = ${organizationId} and a.revalues
        and a.collection_account_id is null
        and (a.entity_id is null or a.entity_id = ${entityId})
    )
    select a.id as account_id, a.code, a.name, (a.archived_at is not null) as archived,
      (c.account_id is null or c.switched_off_at is not null) as off, u.currency,
      a.collection_account_id, u.subscription_id, s.number as sale_number, s.contact_id,
      s.project_id, u.balance::text as balance, u.carrying::text as carrying
    from u
    join ledger_accounts a on a.organization_id = ${organizationId} and a.id = u.account_id
    left join ledger_account_companies c on c.organization_id = a.organization_id
      and c.entity_id = ${entityId} and c.account_id = a.id
    left join subscriptions s on s.organization_id = a.organization_id
      and s.id = u.subscription_id
    order by (a.collection_account_id is null), a.code, s.number nulls last, u.currency
  `
}

/**
 * The units with a currency balance or carrying naira other than 0, bank accounts by code first,
 * then refunds payable by sale number.
 */
export async function readUnits(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  on: string,
): Promise<Unit[]> {
  const result = await tx.execute<Raw>(unitsQuery(organizationId, entityId, on))
  return result.rows.map((r) => {
    const sale = r.sale_number === null ? null : subscriptionRef(r.sale_number)
    const bank = r.collection_account_id !== null
    return {
      key: bank
        ? `${r.account_id}:${r.currency}`
        : `${r.account_id}:${r.currency}:${r.subscription_id ?? ''}`,
      accountId: r.account_id,
      accountCode: r.code,
      accountName: r.name,
      label: sale && !bank ? saleUnitLabel(sale, r.name) : `${r.code} ${r.name}`,
      archived: r.archived,
      off: r.off,
      currency: r.currency,
      collectionAccountId: r.collection_account_id,
      subscriptionId: bank ? null : r.subscription_id,
      saleNumber: bank ? null : r.sale_number,
      contactId: bank ? null : r.contact_id,
      projectId: bank ? null : r.project_id,
      balance: r.balance,
      carrying: r.carrying,
    }
  })
}
