import {
  type AccountWaiting,
  accountTail,
  bankByCode,
  type CollectionAccountRow,
  collectionAccountLabel,
  GATEWAY_ACCOUNT_MESSAGE,
  type ShownAccount,
  savedStatementMapping,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, entities } from '@/db/schema'
import { bankNumber } from '@/lib/collection-accounts'
import { conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'

// The bank account rows as Finance → Bank accounts reads them, shared by the service and the
// Owner's approval (B7), which both lock and re-read the same row.

export type RowCtx = Pick<ServiceContext, 'organizationId' | 'member'>

export const ACCOUNT_TARGET = 'collection_account'

export const LIVE_UNIQUE = 'collection_accounts_live_number_unique'

const inUseSql = sql<boolean>`exists (select 1 from receipts r
  where r.organization_id = ${collectionAccounts.organizationId}
    and r.collection_account_id = ${collectionAccounts.id})`

const rowColumns = {
  id: collectionAccounts.id,
  entityId: collectionAccounts.entityId,
  entityName: entities.name,
  kind: collectionAccounts.kind,
  bankCode: collectionAccounts.bankCode,
  bankName: collectionAccounts.bankName,
  accountName: collectionAccounts.accountName,
  accountNumber: collectionAccounts.accountNumber,
  currency: collectionAccounts.currency,
  showOnLetters: collectionAccounts.showOnLetters,
  archivedAt: collectionAccounts.archivedAt,
  inUse: inUseSql,
  version: collectionAccounts.version,
  statementMapping: collectionAccounts.statementMapping,
  lastShownBankName: collectionAccounts.lastShownBankName,
  lastShownAccountName: collectionAccounts.lastShownAccountName,
  lastShownAccountNumber: collectionAccounts.lastShownAccountNumber,
  lastShownCurrency: collectionAccounts.lastShownCurrency,
  lastShownAt: collectionAccounts.lastShownAt,
}

export function joined(db: DbOrTx) {
  return db
    .select(rowColumns)
    .from(collectionAccounts)
    .innerJoin(
      entities,
      and(
        eq(entities.organizationId, collectionAccounts.organizationId),
        eq(entities.id, collectionAccounts.entityId),
      ),
    )
}

export type Selected = Awaited<ReturnType<ReturnType<typeof joined>['where']>>[number]

export function toRow(
  r: Selected,
  waiting: AccountWaiting | null = null,
  declined = false,
): CollectionAccountRow {
  return {
    id: r.id,
    entityId: r.entityId,
    entityName: r.entityName,
    kind: r.kind,
    bankCode: r.bankCode,
    bankName: r.bankName,
    accountName: r.accountName,
    accountNumber: r.accountNumber,
    currency: r.currency as CollectionAccountRow['currency'],
    showOnLetters: r.showOnLetters,
    archived: r.archivedAt !== null,
    inUse: r.inUse,
    version: r.version,
    // Written by the statement import only; anything unreadable maps by hand again.
    statementMapping: savedStatementMapping.safeParse(r.statementMapping).data ?? null,
    waiting,
    declinedShow: declined && !r.showOnLetters && r.archivedAt === null && waiting === null,
  }
}

export function scope(ctx: RowCtx) {
  return and(
    eq(collectionAccounts.organizationId, ctx.organizationId),
    entityScope(ctx.member, collectionAccounts.entityId),
  )
}

export async function loadRow(db: DbOrTx, ctx: RowCtx, id: string, lock = false) {
  const query = joined(db).where(and(scope(ctx), eq(collectionAccounts.id, id)))
  const [row] = lock ? await query.for('update', { of: collectionAccounts }) : await query
  if (!row) throw notFound()
  return row
}

/** A bank account's buyer-visible fields (a gateway never reaches here: refused first). */
export const shown = (
  a: Omit<ShownAccount, 'accountNumber' | 'archived'> & { accountNumber: string | null },
  archived: boolean,
): ShownAccount => ({
  bankName: a.bankName,
  accountName: a.accountName,
  accountNumber: bankNumber(a),
  currency: a.currency,
  showOnLetters: a.showOnLetters,
  archived,
})

export const label = (a: Parameters<typeof collectionAccountLabel>[0]) => collectionAccountLabel(a)

/** Paystack keeps a gateway: the service refuses in words before 0119's trigger would. */
export function refuseGateway(row: { kind: CollectionAccountRow['kind'] }) {
  if (row.kind === 'gateway') throw conflict('gateway_account', GATEWAY_ACCOUNT_MESSAGE)
}

/** The list's bank name: the CBN list's for a Nigerian bank, the typed one for a bank abroad. */
export function bankNameOf(input: { bankCode: string | null; bankName: string }): string {
  return input.bankCode ? (bankByCode(input.bankCode)?.name ?? input.bankName) : input.bankName
}

export const IN_USE_MESSAGE =
  'Receipts name this account, so its number, bank and currency stay. Archive it and add the new one.'

export const taken = () =>
  conflict('account_taken', 'This company already has that account. Open it instead.')

/** The fields an edit writes, whether at once or once the Owner approves (B7). */
export type AccountWrite = {
  bankCode: string | null
  bankName: string
  accountName: string
  accountNumber: string
  currency: string
  showOnLetters: boolean
}

/** Number, bank or currency moved: frozen once a receipt names the account (0062). */
export const movesFrozen = (before: Selected, next: AccountWrite) =>
  next.accountNumber !== before.accountNumber ||
  next.bankCode !== before.bankCode ||
  next.currency !== before.currency

/**
 * What buyers last saw on this account (0141's trigger keeps it), or null if it never showed.
 * Showing it again is compared with this, not with a hidden account's edits (security M1).
 */
export function lastShown(r: Selected): (ShownAccount & { at: Date }) | null {
  if (
    r.lastShownAt === null ||
    r.lastShownBankName === null ||
    r.lastShownAccountName === null ||
    r.lastShownAccountNumber === null ||
    r.lastShownCurrency === null
  ) {
    return null
  }
  return {
    bankName: r.lastShownBankName,
    accountName: r.lastShownAccountName,
    accountNumber: r.lastShownAccountNumber,
    currency: r.lastShownCurrency,
    showOnLetters: true,
    at: r.lastShownAt,
  }
}

/**
 * Lets this transaction show the account, or change what buyers see on it (0141's guard): only
 * the approval's execute, the only owner's at-once path and the seed call it. Cleared with
 * `closeShownWrite` right after the write, so nothing later in the transaction rides on it.
 */
export async function openShownWrite(tx: DbOrTx, id: string): Promise<void> {
  await tx.execute(sql`select set_config('vento.bank_show_request', ${id}, true)`)
}

export async function closeShownWrite(tx: DbOrTx): Promise<void> {
  await tx.execute(sql`select set_config('vento.bank_show_request', '', true)`)
}

/** Writes the fields and bumps the version, so a request asked before it is stale. */
export async function writeAccount(
  tx: DbOrTx,
  organizationId: string,
  id: string,
  next: AccountWrite,
): Promise<void> {
  await tx
    .update(collectionAccounts)
    .set({
      bankCode: next.bankCode,
      bankName: next.bankName,
      accountName: next.accountName,
      accountNumber: next.accountNumber,
      currency: next.currency,
      showOnLetters: next.showOnLetters,
      version: sql`${collectionAccounts.version} + 1`,
      updatedAt: sql`now()`,
    })
    .where(
      and(eq(collectionAccounts.organizationId, organizationId), eq(collectionAccounts.id, id)),
    )
}

/** "Changed a bank account": each field buyers see, the number only as its last four. */
export async function auditUpdated(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
  before: Selected,
  next: AccountWrite,
  metadata: Record<string, unknown>,
): Promise<void> {
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.collection_account.updated',
    actor: actorOf(ctx),
    target: { type: ACCOUNT_TARGET, id: before.id, label: label({ ...next, kind: 'bank' }) },
    before: {
      bank: before.bankName,
      accountName: before.accountName,
      accountNumber: accountTail(bankNumber(before)),
      currency: before.currency,
      showOnLetters: before.showOnLetters,
    },
    after: {
      bank: next.bankName,
      accountName: next.accountName,
      accountNumber: accountTail(next.accountNumber),
      currency: next.currency,
      showOnLetters: next.showOnLetters,
    },
    metadata: { entityId: before.entityId, ...metadata },
  })
}
