import { type CollectionAccountKind, collectionAccountLabel } from '@vento/shared'
import { eq, type SQL } from 'drizzle-orm'
import { collectionAccounts } from '@/db/schema'

// Finance slice 11 (plan §5, decision 0061): a gateway account (the company's Paystack balance)
// never appears where money goes out or a person records a receipt. Every such reader adds
// `bankOnly()` (the SQL twin is `kind = 'bank'`; 0119's triggers are the backstop).

/** `kind = 'bank'` for Drizzle readers of collection_accounts. */
export function bankOnly(): SQL {
  return eq(collectionAccounts.kind, 'bank')
}

/**
 * A bank account's number. `collection_accounts_kind_shape` guarantees one on every bank row, so
 * a null here means the reader forgot `bankOnly()`: fail loudly rather than print "undefined".
 */
export function bankNumber(a: { accountNumber: string | null }): string {
  if (a.accountNumber === null) throw new Error('A gateway account reached a bank-only reader')
  return a.accountNumber
}

/** The columns a raw-SQL reader selects to label an account (`a.kind::text as kind, …`). */
export type RawAccount = {
  kind: CollectionAccountKind
  bank_name: string
  account_name: string
  account_number: string | null
}

/** `collectionAccountLabel` for a raw row: "Wema Bank ··6789", or a gateway's own name. */
export function rawAccountLabel(r: RawAccount): string {
  return collectionAccountLabel({
    kind: r.kind,
    bankName: r.bank_name,
    accountName: r.account_name,
    accountNumber: r.account_number,
  })
}
