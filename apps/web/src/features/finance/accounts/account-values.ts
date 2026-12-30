import {
  bankByCode,
  type CollectionAccountRow,
  type Currency,
  createCollectionAccountInput,
  updateCollectionAccountInput,
} from '@vento/shared'
import { type Issues, problemsOf } from '@/features/sales/form-parts'

/** The collection account sheet's values, as typed. `bankCode` 'abroad' is a bank abroad. */
export type AccountValues = {
  entityId: string
  bankCode: string
  bankName: string
  accountName: string
  accountNumber: string
  currency: Currency
  showOnLetters: boolean
}

export const ABROAD = 'abroad'

export const ACCOUNT_FIELDS = [
  'entityId',
  'bankCode',
  'bankName',
  'accountName',
  'accountNumber',
] as const

export function newAccount(entityId: string): AccountValues {
  return {
    entityId,
    bankCode: '',
    bankName: '',
    accountName: '',
    accountNumber: '',
    currency: 'NGN',
    showOnLetters: true,
  }
}

export function valuesFromAccount(a: CollectionAccountRow): AccountValues {
  return {
    entityId: a.entityId,
    bankCode: a.bankCode ?? ABROAD,
    bankName: a.bankName,
    accountName: a.accountName,
    // A gateway has none, but it never opens this sheet (Paystack keeps it, slice 11).
    accountNumber: a.accountNumber ?? '',
    currency: a.currency,
    showOnLetters: a.showOnLetters,
  }
}

function body(v: AccountValues) {
  const abroad = v.bankCode === ABROAD
  return {
    entityId: v.entityId,
    bankCode: abroad || v.bankCode === '' ? null : v.bankCode,
    // A Nigerian bank's name comes from the list; only a bank abroad is typed.
    bankName: abroad ? v.bankName : (bankByCode(v.bankCode)?.name ?? ''),
    accountName: v.accountName,
    accountNumber: v.accountNumber,
    currency: v.currency,
    showOnLetters: v.showOnLetters,
  }
}

type Parsed<T> = { ok: true; input: T } | { ok: false; problems: Record<string, string> }
type NewInput = ReturnType<typeof createCollectionAccountInput.parse>
type UpdateInput = ReturnType<typeof updateCollectionAccountInput.parse>

function problems(error: Issues, v: AccountValues): Record<string, string> {
  const found = problemsOf(error)
  if (!v.entityId) found.entityId = 'Pick the company'
  if (v.bankCode === '') found.bankCode = 'Pick the bank'
  // An unpicked bank isn't a missing bank name: one message, on the bank.
  if (v.bankCode !== ABROAD) delete found.bankName
  return found
}

/** A new account, checked with the create's own schema. */
export function parseNewAccount(v: AccountValues): Parsed<NewInput> {
  const result = createCollectionAccountInput.safeParse(body(v))
  if (result.success && v.bankCode !== '') return { ok: true, input: result.data }
  return {
    ok: false,
    problems: problems(result.success ? { issues: [] } : (result.error as Issues), v),
  }
}

/** An edit: the whole account again, with the version it was loaded at. */
export function parseAccountUpdate(
  v: AccountValues,
  a: Pick<CollectionAccountRow, 'id' | 'version'>,
): Parsed<UpdateInput> {
  const result = updateCollectionAccountInput.safeParse({
    ...body(v),
    id: a.id,
    expectedVersion: a.version,
  })
  return result.success
    ? { ok: true, input: result.data }
    : { ok: false, problems: problems(result.error as Issues, v) }
}

export function sameAccount(a: AccountValues, b: AccountValues): boolean {
  return (
    a.entityId === b.entityId &&
    a.bankCode === b.bankCode &&
    a.bankName.trim() === b.bankName.trim() &&
    a.accountName.trim() === b.accountName.trim() &&
    a.accountNumber.replace(/\s/g, '') === b.accountNumber.replace(/\s/g, '') &&
    a.currency === b.currency &&
    a.showOnLetters === b.showOnLetters
  )
}
