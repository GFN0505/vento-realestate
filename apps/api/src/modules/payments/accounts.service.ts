import {
  accountTail,
  bankByCode,
  type CollectionAccountRow,
  type collectionAccountById,
  collectionAccountLabel,
  type createCollectionAccountInput,
  GATEWAY_ACCOUNT_MESSAGE,
  type listCollectionAccountsInput,
  savedStatementMapping,
  type updateCollectionAccountInput,
} from '@vento/shared'
import { and, asc, count, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, entities } from '@/db/schema'
import { bankNumber } from '@/lib/collection-accounts'
import { conflict, isGuardViolation, isUniqueViolation, notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'

// Collection accounts (payments plan §2, §6): Finance → Bank accounts. Owned by a company; a
// member reaches only their companies' accounts (another's id is NOT_FOUND). Archived, never
// deleted; once a receipt names one, its number, bank and currency are frozen (0062 too).
// Finance slice 11: a gateway (the company's Paystack balance) is listed here but is made only by
// the Connect Paystack approval, and nobody edits, archives or restores it (0119 too).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>

const TARGET = 'collection_account'

const LIVE_UNIQUE = 'collection_accounts_live_number_unique'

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
}

type Selected = Awaited<ReturnType<ReturnType<typeof joined>['where']>>[number]

function toRow(r: Selected): CollectionAccountRow {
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
  }
}

const label = (a: Parameters<typeof collectionAccountLabel>[0]) => collectionAccountLabel(a)

/** Paystack keeps a gateway: the service refuses in words before 0119's trigger would. */
function refuseGateway(row: { kind: CollectionAccountRow['kind'] }) {
  if (row.kind === 'gateway') throw conflict('gateway_account', GATEWAY_ACCOUNT_MESSAGE)
}

function scope(ctx: Ctx) {
  return and(
    eq(collectionAccounts.organizationId, ctx.organizationId),
    entityScope(ctx.member, collectionAccounts.entityId),
  )
}

function joined(db: DbOrTx) {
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

async function loadRow(db: DbOrTx, ctx: Ctx, id: string, lock = false) {
  const query = joined(db).where(and(scope(ctx), eq(collectionAccounts.id, id)))
  const [row] = lock ? await query.for('update', { of: collectionAccounts }) : await query
  if (!row) throw notFound()
  return row
}

/** The company, live and within the member's companies (NOT_FOUND otherwise). */
async function writableEntity(db: DbOrTx, ctx: Ctx, entityId: string) {
  const [e] = await db
    .select({ id: entities.id })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, ctx.organizationId),
        eq(entities.id, entityId),
        isNull(entities.archivedAt),
        entityScope(ctx.member, entities.id),
      ),
    )
  if (!e) throw notFound()
}

const taken = () =>
  conflict('account_taken', 'This company already has that account. Open it instead.')

/** The list's bank name: the CBN list's for a Nigerian bank, the typed one for a bank abroad. */
function bankNameOf(input: { bankCode: string | null; bankName: string }): string {
  return input.bankCode ? (bankByCode(input.bankCode)?.name ?? input.bankName) : input.bankName
}

export async function listCollectionAccounts(
  ctx: Ctx,
  input: z.output<typeof listCollectionAccountsInput>,
) {
  const where = and(
    scope(ctx),
    input.entityId ? eq(collectionAccounts.entityId, input.entityId) : undefined,
    input.currency ? eq(collectionAccounts.currency, input.currency) : undefined,
    input.kind ? eq(collectionAccounts.kind, input.kind) : undefined,
    input.archived
      ? isNotNull(collectionAccounts.archivedAt)
      : isNull(collectionAccounts.archivedAt),
  )
  const { limit, offset } = pageOffset(input)
  const [items, [total]] = await Promise.all([
    joined(ctx.db)
      .where(where)
      .orderBy(asc(entities.name), asc(collectionAccounts.currency), asc(collectionAccounts.id))
      .limit(limit)
      .offset(offset),
    ctx.db.select({ n: count() }).from(collectionAccounts).where(where),
  ])
  return toPage(items.map(toRow), input, total?.n ?? 0)
}

export async function createCollectionAccount(
  ctx: Ctx,
  input: z.output<typeof createCollectionAccountInput>,
): Promise<CollectionAccountRow> {
  try {
    return await ctx.db.transaction(async (tx) => {
      await writableEntity(tx, ctx, input.entityId)
      const bankName = bankNameOf(input)
      const [made] = await tx
        .insert(collectionAccounts)
        .values({
          organizationId: ctx.organizationId,
          entityId: input.entityId,
          bankCode: input.bankCode,
          bankName,
          accountName: input.accountName,
          accountNumber: input.accountNumber,
          currency: input.currency,
          showOnLetters: input.showOnLetters,
          createdByUserId: ctx.user.id,
        })
        .returning({ id: collectionAccounts.id })
      if (!made) throw new Error('collection account insert returned nothing')
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.collection_account.created',
        actor: actorOf(ctx),
        target: {
          type: TARGET,
          id: made.id,
          label: label({ ...input, bankName, kind: 'bank' }),
        },
        after: { bank: bankName, currency: input.currency, showOnLetters: input.showOnLetters },
        metadata: { entityId: input.entityId },
      })
      return toRow(await loadRow(tx, ctx, made.id))
    })
  } catch (error) {
    if (isUniqueViolation(error, LIVE_UNIQUE)) throw taken()
    throw error
  }
}

export async function updateCollectionAccount(
  ctx: Ctx,
  input: z.output<typeof updateCollectionAccountInput>,
): Promise<CollectionAccountRow> {
  try {
    return await ctx.db.transaction(async (tx) => {
      const before = await loadRow(tx, ctx, input.id, true)
      refuseGateway(before)
      if (before.version !== input.expectedVersion) {
        throw conflict('stale', 'Someone changed this account. Check it and save again.')
      }
      if (input.entityId !== before.entityId) throw notFound()
      const bankName = bankNameOf(input)
      const frozenChange =
        input.accountNumber !== before.accountNumber ||
        input.bankCode !== before.bankCode ||
        input.currency !== before.currency
      if (frozenChange && before.inUse) {
        throw conflict(
          'account_in_use',
          'Receipts name this account, so its number, bank and currency stay. Archive it and add the new one.',
        )
      }
      await tx
        .update(collectionAccounts)
        .set({
          bankCode: input.bankCode,
          bankName,
          accountName: input.accountName,
          accountNumber: input.accountNumber,
          currency: input.currency,
          showOnLetters: input.showOnLetters,
          version: sql`${collectionAccounts.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(collectionAccounts.organizationId, ctx.organizationId),
            eq(collectionAccounts.id, input.id),
          ),
        )
      // The audit shows only the last four digits of an account number.
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.collection_account.updated',
        actor: actorOf(ctx),
        target: {
          type: TARGET,
          id: input.id,
          label: label({ ...input, bankName, kind: 'bank' }),
        },
        before: {
          bank: before.bankName,
          accountName: before.accountName,
          accountNumber: accountTail(bankNumber(before)),
          currency: before.currency,
          showOnLetters: before.showOnLetters,
        },
        after: {
          bank: bankName,
          accountName: input.accountName,
          accountNumber: accountTail(input.accountNumber),
          currency: input.currency,
          showOnLetters: input.showOnLetters,
        },
        metadata: { entityId: before.entityId },
      })
      return toRow(await loadRow(tx, ctx, input.id))
    })
  } catch (error) {
    if (isUniqueViolation(error, LIVE_UNIQUE)) throw taken()
    if (isGuardViolation(error, 'collection_accounts_fixed')) {
      throw conflict(
        'account_in_use',
        'Receipts name this account, so its number, bank and currency stay. Archive it and add the new one.',
      )
    }
    throw error
  }
}

async function setArchived(
  ctx: Ctx,
  input: z.output<typeof collectionAccountById>,
  archive: boolean,
): Promise<CollectionAccountRow> {
  try {
    return await ctx.db.transaction(async (tx) => {
      const before = await loadRow(tx, ctx, input.id, true)
      refuseGateway(before)
      if ((before.archivedAt !== null) === archive) return toRow(before)
      await tx
        .update(collectionAccounts)
        .set({
          archivedAt: archive ? sql`now()` : null,
          archivedByUserId: archive ? ctx.user.id : null,
          version: sql`${collectionAccounts.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(collectionAccounts.organizationId, ctx.organizationId),
            eq(collectionAccounts.id, input.id),
          ),
        )
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: archive
          ? 'finance.collection_account.archived'
          : 'finance.collection_account.restored',
        actor: actorOf(ctx),
        target: { type: TARGET, id: input.id, label: label(before) },
        metadata: { entityId: before.entityId },
      })
      return toRow(await loadRow(tx, ctx, input.id))
    })
  } catch (error) {
    if (isUniqueViolation(error, LIVE_UNIQUE)) throw taken()
    throw error
  }
}

export const archiveCollectionAccount = (ctx: Ctx, input: z.output<typeof collectionAccountById>) =>
  setArchived(ctx, input, true)

export const restoreCollectionAccount = (ctx: Ctx, input: z.output<typeof collectionAccountById>) =>
  setArchived(ctx, input, false)
