import {
  BANK_ACCOUNT_COPY,
  BANK_ACCOUNT_SHOW_ACTION,
  BANK_ACCOUNT_SUBJECT,
  type CollectionAccountRow,
  type CollectionAccountSaved,
  type collectionAccountById,
  type createCollectionAccountInput,
  type listCollectionAccountsInput,
  type restoreCollectionAccountInput,
  type ShownChange,
  shownChange,
  type updateCollectionAccountInput,
} from '@vento/shared'
import { and, asc, count, eq, isNotNull, isNull, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import { cancelPendingFor, requestOrRun } from '@/approvals/engine'
import { StaleError } from '@/approvals/errors'
import type { DbOrTx } from '@/db/client'
import { collectionAccounts, entities } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { bankNumber } from '@/lib/collection-accounts'
import { conflict, isGuardViolation, isUniqueViolation, notFound } from '@/lib/errors'
import { pageOffset, toPage } from '@/lib/paginate'
import { recordAudit } from '@/modules/audit/audit.service'
import { lockOrganization } from '@/modules/organization/organization.service'
import { bankAccountShownEmails, stoppedShowingEmails } from './account-emails'
import { bankAccountShowPlugin } from './account-show.approvals'
import type { ShowPayload } from './account-show.payload'
import { accountsDeclined, accountsWaiting } from './account-waiting'
import {
  ACCOUNT_TARGET,
  type AccountWrite,
  auditUpdated,
  bankNameOf,
  IN_USE_MESSAGE,
  joined,
  LIVE_UNIQUE,
  label,
  lastShown,
  loadRow,
  movesFrozen,
  type RowCtx,
  refuseGateway,
  type Selected,
  scope,
  shown,
  taken,
  toRow,
  writeAccount,
} from './accounts-rows'

// Collection accounts (payments plan §2, §6): Finance → Bank accounts. Owned by a company; a
// member reaches only their companies' accounts (another's id is NOT_FOUND). Archived, never
// deleted; once a receipt names one, its number, bank and currency are frozen (0062 too).
// Finance slice 11: a gateway (the company's Paystack balance) is listed here but is made only by
// the Connect Paystack approval, and nobody edits, archives or restores it (0119 too).
// Three ways to get paid B7 (decision 0098): a change buyers would see (a new account shown on
// letters, a shown one's bank, number, name or currency, *Show on letters* turned on) goes to the
// Owner through `finance.bank_account.show` and changes nothing until approved. So does restoring
// an archived account that was shown (coordinator answer 3): it comes back hidden and asks.
// Turning it off, a hidden account's edits, archive and a hidden account's restore stay instant;
// an instant save ends any waiting request, and taking a company's last shown account in a
// currency off letters emails the owners (security M2). 0141's trigger refuses any other way of
// showing an account. Lock order, as deciding takes them: the organization, then the account.

type Ctx = ServiceContext

/** A change and the owners' emails about it (B1), sent by the router after commit. */
export type AccountChange = { row: CollectionAccountSaved; emails: EmailMessage[] }

const subjectOf = (id: string) => ({ type: BANK_ACCOUNT_SUBJECT, id })

/** The row as the list shows it, with its waiting change. */
async function rowOf(db: DbOrTx, ctx: RowCtx, id: string): Promise<CollectionAccountRow> {
  const row = await loadRow(db, ctx, id)
  const waiting = await accountsWaiting(db, ctx, [id])
  const declined = await accountsDeclined(db, ctx, [id])
  return toRow(row, waiting.get(id) ?? null, declined.has(id))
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

/** The same number live at the company already (the index's rule, said before the Owner sees it). */
async function refuseTaken(tx: DbOrTx, ctx: Ctx, entityId: string, next: AccountWrite, id: string) {
  const [other] = await tx
    .select({ id: collectionAccounts.id })
    .from(collectionAccounts)
    .where(
      and(
        eq(collectionAccounts.organizationId, ctx.organizationId),
        eq(collectionAccounts.entityId, entityId),
        sql`lower(${collectionAccounts.bankName}) = lower(${next.bankName})`,
        eq(collectionAccounts.accountNumber, next.accountNumber),
        isNull(collectionAccounts.archivedAt),
        ne(collectionAccounts.id, id),
      ),
    )
    .limit(1)
  if (other) throw taken()
}

export async function listCollectionAccounts(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member'>,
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
  const ids = items.map((r) => r.id)
  const waiting = await accountsWaiting(ctx.db, ctx, ids)
  const declined = await accountsDeclined(ctx.db, ctx, ids)
  return toPage(
    items.map((r) => toRow(r, waiting.get(r.id) ?? null, declined.has(r.id))),
    input,
    total?.n ?? 0,
  )
}

/** Buyers saw this account: a bank account, live and on letters. */
const isShown = (r: Pick<Selected, 'kind' | 'showOnLetters' | 'archivedAt'>) =>
  r.kind === 'bank' && r.showOnLetters && r.archivedAt === null

/**
 * The owners' email when `before` was the company's last shown account in its currency and no
 * longer is (security M2). Read after the write, in the same transaction.
 */
async function stoppedEmails(tx: DbOrTx, ctx: Ctx, before: Selected): Promise<EmailMessage[]> {
  if (!isShown(before)) return []
  const [still] = await tx
    .select({ id: collectionAccounts.id })
    .from(collectionAccounts)
    .where(
      and(
        eq(collectionAccounts.organizationId, ctx.organizationId),
        eq(collectionAccounts.entityId, before.entityId),
        eq(collectionAccounts.currency, before.currency),
        eq(collectionAccounts.kind, 'bank'),
        eq(collectionAccounts.showOnLetters, true),
        isNull(collectionAccounts.archivedAt),
      ),
    )
    .limit(1)
  if (still) return []
  return stoppedShowingEmails(
    tx,
    ctx,
    { entityId: before.entityId, accountId: before.id },
    { ...shown(before, false), accountNumber: bankNumber(before) },
  )
}

/**
 * Asks the Owner for a change buyers would see, or makes it at once for the only owner. Returns
 * the notice when it waits, and the emails either way: the approvers' plus "waiting" to the
 * other owners, or B1's "changed" once it's done.
 */
async function askOwner(
  tx: DbOrTx,
  ctx: Ctx,
  before: Selected,
  payload: ShowPayload,
  reason: string | undefined,
): Promise<{ notice?: string; emails: EmailMessage[] }> {
  const outcome = await requestOrRun(tx, ctx, bankAccountShowPlugin, { payload, reason }).catch(
    (error: unknown) => {
      // At once for the only owner: nothing moved under the lock, so this is a race lost.
      if (error instanceof StaleError) {
        throw conflict('stale', error.note ?? BANK_ACCOUNT_COPY.stale)
      }
      throw error
    },
  )
  if (outcome.ran) return { emails: outcome.result.emails }
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'finance.collection_account.change_requested',
    actor: actorOf(ctx),
    target: { type: ACCOUNT_TARGET, id: before.id, label: label(before) },
    metadata: {
      entityId: before.entityId,
      change: payload.change,
      approvalRequestId: outcome.requestId,
      ...(reason && { reason: reason.trim() }),
    },
  })
  const was = payload.change === 'added' ? null : shown(before, false)
  const again =
    payload.change === 'shown' || payload.change === 'restored'
      ? { verb: payload.change, lastShown: lastShown(before) }
      : undefined
  const waiting = await bankAccountShownEmails(
    tx,
    ctx,
    { entityId: before.entityId, accountId: before.id },
    was,
    { ...payload.after, showOnLetters: true },
    {
      kind: 'waiting',
      requestId: outcome.requestId,
      skip: new Set(outcome.emails.map((e) => e.to)),
    },
    again,
  )
  return { notice: outcome.notice, emails: [...outcome.emails, ...waiting] }
}

const payloadOf = (before: Selected, change: ShownChange, next: AccountWrite): ShowPayload => ({
  accountId: before.id,
  entityId: before.entityId,
  version: before.version,
  change,
  after: {
    bankCode: next.bankCode,
    bankName: next.bankName,
    accountName: next.accountName,
    accountNumber: next.accountNumber,
    currency: next.currency as ShowPayload['after']['currency'],
  },
})

export async function createCollectionAccount(
  ctx: Ctx,
  input: z.output<typeof createCollectionAccountInput>,
): Promise<AccountChange> {
  try {
    return await ctx.db.transaction(async (tx) => {
      await writableEntity(tx, ctx, input.entityId)
      await lockOrganization(tx, ctx.organizationId)
      const bankName = bankNameOf(input)
      // Shown on letters waits for the Owner (B7): the account is added hidden meanwhile.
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
          showOnLetters: false,
          createdByUserId: ctx.user.id,
        })
        .returning({ id: collectionAccounts.id })
      if (!made) throw new Error('collection account insert returned nothing')
      await recordAudit(tx, {
        organizationId: ctx.organizationId,
        action: 'finance.collection_account.created',
        actor: actorOf(ctx),
        target: {
          type: ACCOUNT_TARGET,
          id: made.id,
          label: label({ ...input, bankName, kind: 'bank' }),
        },
        after: { bank: bankName, currency: input.currency, showOnLetters: false },
        metadata: { entityId: input.entityId, ...(input.showOnLetters && { showAsked: true }) },
      })
      let asked: { notice?: string; emails: EmailMessage[] } = { emails: [] }
      if (input.showOnLetters) {
        const before = await loadRow(tx, ctx, made.id, true)
        const next = { ...input, bankName, showOnLetters: true }
        asked = await askOwner(tx, ctx, before, payloadOf(before, 'added', next), input.reason)
      }
      const row = await rowOf(tx, ctx, made.id)
      return {
        row: { ...row, ...(asked.notice && { notice: asked.notice }) },
        emails: asked.emails,
      }
    })
  } catch (error) {
    if (isUniqueViolation(error, LIVE_UNIQUE)) throw taken()
    throw error
  }
}

export async function updateCollectionAccount(
  ctx: Ctx,
  input: z.output<typeof updateCollectionAccountInput>,
): Promise<AccountChange> {
  try {
    return await ctx.db.transaction(async (tx) => {
      await lockOrganization(tx, ctx.organizationId)
      const before = await loadRow(tx, ctx, input.id, true)
      refuseGateway(before)
      if (before.version !== input.expectedVersion) {
        throw conflict('stale', 'Someone changed this account. Check it and save again.')
      }
      if (input.entityId !== before.entityId) throw notFound()
      // Edited while archived would come back on letters unseen by the Owner (B7): restore first.
      if (before.archivedAt !== null) throw conflict('account_archived', BANK_ACCOUNT_COPY.archived)
      const next: AccountWrite = {
        bankCode: input.bankCode,
        bankName: bankNameOf(input),
        accountName: input.accountName,
        accountNumber: input.accountNumber,
        currency: input.currency,
        showOnLetters: input.showOnLetters,
      }
      if (before.inUse && movesFrozen(before, next)) {
        throw conflict('account_in_use', IN_USE_MESSAGE)
      }
      await refuseTaken(tx, ctx, before.entityId, next, before.id)
      const change = shownChange(shown(before, false), { ...next, archived: false })
      if (change) {
        const asked = await askOwner(tx, ctx, before, payloadOf(before, change, next), input.reason)
        const row = await rowOf(tx, ctx, input.id)
        return {
          row: { ...row, ...(asked.notice && { notice: asked.notice }) },
          emails: asked.emails,
        }
      }
      // Nothing buyers would see: at once, and a change waiting on the old version ends.
      await writeAccount(tx, ctx.organizationId, before.id, next)
      await auditUpdated(tx, ctx, before, next, {})
      await cancelPendingFor(
        tx,
        ctx,
        BANK_ACCOUNT_SHOW_ACTION,
        subjectOf(before.id),
        BANK_ACCOUNT_COPY.endedEdited,
      )
      return { row: await rowOf(tx, ctx, input.id), emails: await stoppedEmails(tx, ctx, before) }
    })
  } catch (error) {
    if (isUniqueViolation(error, LIVE_UNIQUE)) throw taken()
    if (isGuardViolation(error, 'collection_accounts_fixed')) {
      throw conflict('account_in_use', IN_USE_MESSAGE)
    }
    // 0141's guard: a write the service saw as instant would change what buyers see.
    if (isGuardViolation(error, 'collection_accounts_shown_guard')) {
      throw conflict('stale', 'Someone changed this account. Check it and save again.')
    }
    throw error
  }
}

async function setArchived(
  ctx: Ctx,
  input: z.output<typeof restoreCollectionAccountInput>,
  archive: boolean,
): Promise<{ row: CollectionAccountSaved; emails: EmailMessage[] }> {
  try {
    return await ctx.db.transaction(async (tx) => {
      await lockOrganization(tx, ctx.organizationId)
      const before = await loadRow(tx, ctx, input.id, true)
      refuseGateway(before)
      if ((before.archivedAt !== null) === archive) {
        return { row: await rowOf(tx, ctx, input.id), emails: [] }
      }
      // A shown account comes back hidden and asks the Owner to show it (answer 3).
      const asks = !archive && before.kind === 'bank' && before.showOnLetters
      await tx
        .update(collectionAccounts)
        .set({
          archivedAt: archive ? sql`now()` : null,
          archivedByUserId: archive ? ctx.user.id : null,
          ...(asks && { showOnLetters: false }),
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
        target: { type: ACCOUNT_TARGET, id: input.id, label: label(before) },
        metadata: { entityId: before.entityId, ...(asks && { showAsked: true }) },
      })
      if (archive) {
        await cancelPendingFor(
          tx,
          ctx,
          BANK_ACCOUNT_SHOW_ACTION,
          subjectOf(before.id),
          BANK_ACCOUNT_COPY.endedArchived,
        )
        return { row: await rowOf(tx, ctx, input.id), emails: await stoppedEmails(tx, ctx, before) }
      }
      if (!asks) return { row: await rowOf(tx, ctx, input.id), emails: [] }
      const restored = await loadRow(tx, ctx, input.id, true)
      const next: AccountWrite = {
        bankCode: restored.bankCode,
        bankName: restored.bankName,
        accountName: restored.accountName,
        accountNumber: bankNumber(restored),
        currency: restored.currency,
        showOnLetters: true,
      }
      const asked = await askOwner(
        tx,
        ctx,
        restored,
        payloadOf(restored, 'restored', next),
        input.reason,
      )
      const row = await rowOf(tx, ctx, input.id)
      return {
        row: { ...row, ...(asked.notice && { notice: asked.notice }) },
        emails: asked.emails,
      }
    })
  } catch (error) {
    if (isUniqueViolation(error, LIVE_UNIQUE)) throw taken()
    throw error
  }
}

export const archiveCollectionAccount = (ctx: Ctx, input: z.output<typeof collectionAccountById>) =>
  setArchived(ctx, input, true)

export const restoreCollectionAccount = (
  ctx: Ctx,
  input: z.output<typeof restoreCollectionAccountInput>,
) => setArchived(ctx, input, false)
