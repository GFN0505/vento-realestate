import { COLLECTION_ACCOUNT_KINDS } from '@vento/shared'
import { pgEnum } from 'drizzle-orm/pg-core'

/**
 * Finance slice 11 (decision 0061): a bank account, or a company's Paystack balance. In its own
 * file so receipts.ts and paystack.ts can point at each other's tables (their keys are read
 * lazily) without either needing the other loaded first.
 */
export const collectionAccountKind = pgEnum('collection_account_kind', COLLECTION_ACCOUNT_KINDS)
