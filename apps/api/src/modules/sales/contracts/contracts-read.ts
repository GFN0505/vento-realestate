import {
  type ContractVersion,
  hasPermission,
  type listContractsInput,
  type SubscriptionContract,
  type SubscriptionStatus,
} from '@vento/shared'
import { and, desc, eq, isNull, type SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { files, salesContractVersions, subscriptions, users } from '@/db/schema'
import { notFound } from '@/lib/errors'
import { subscriptionScope } from '../subscription-access'

// Reading signed contracts (slice 6 plan §5, question 8). A contract carries the buyer's identity
// and address like KYC, so seeing one needs Compliance view as well as Sales view; without it the
// procedures answer NOT_FOUND and the detail shows only the version number on file. Company and
// project limits come through the subscription (subscriptionScope).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/** A contract can change while the sale is live; an ended sale keeps what it has, read-only. */
export const CONTRACT_OPEN: readonly SubscriptionStatus[] = ['offered', 'active', 'completed']

/** Compliance view: the second permission the router's Sales view doesn't cover. */
export function seesContracts(member: ServiceContext['member']): boolean {
  return hasPermission(member.permissions, 'compliance', 'view')
}

/** Removed versions are listed and opened only by people who can remove them (Owner, Admin). */
export function managesContracts(member: ServiceContext['member']): boolean {
  return seesContracts(member) && hasPermission(member.permissions, 'sales', 'delete')
}

export function assertSeesContracts(member: ServiceContext['member']): void {
  if (!seesContracts(member)) throw notFound()
}

/** The subscription in the member's reach (no lock), or NOT_FOUND. */
export async function subscriptionInScope(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
): Promise<{ id: string; number: number; status: SubscriptionStatus; subscribedOn: string }> {
  const [row] = await db
    .select({
      id: subscriptions.id,
      number: subscriptions.number,
      status: subscriptions.status,
      subscribedOn: subscriptions.subscribedOn,
    })
    .from(subscriptions)
    .where(and(subscriptionScope(ctx), eq(subscriptions.id, id)))
  if (!row) throw notFound()
  return row
}

const uploader = alias(users, 'contract_uploader')
const remover = alias(users, 'contract_remover')

/** Versions matching `where`, newest first, with names and sizes (never the file name). */
async function versionsWhere(db: DbOrTx, where: SQL): Promise<ContractVersion[]> {
  const rows = await db
    .select({
      id: salesContractVersions.id,
      subscriptionId: salesContractVersions.subscriptionId,
      versionNo: salesContractVersions.versionNo,
      signedOn: salesContractVersions.signedOn,
      note: salesContractVersions.note,
      sizeBytes: files.sizeBytes,
      uploadedAt: salesContractVersions.createdAt,
      uploadedByName: uploader.name,
      removedAt: salesContractVersions.removedAt,
      removedByName: remover.name,
      removedReason: salesContractVersions.removedReason,
    })
    .from(salesContractVersions)
    .innerJoin(
      files,
      and(
        eq(files.organizationId, salesContractVersions.organizationId),
        eq(files.id, salesContractVersions.fileId),
      ),
    )
    .innerJoin(uploader, eq(uploader.id, salesContractVersions.uploadedByUserId))
    .leftJoin(remover, eq(remover.id, salesContractVersions.removedByUserId))
    .where(where)
    .orderBy(desc(salesContractVersions.versionNo))
  const currentNo = rows.find((r) => !r.removedAt)?.versionNo ?? null
  return rows.map((r) => ({
    id: r.id,
    subscriptionId: r.subscriptionId,
    versionNo: r.versionNo,
    signedOn: r.signedOn,
    note: r.note,
    sizeBytes: r.sizeBytes ?? 0,
    uploadedAt: r.uploadedAt.toISOString(),
    uploadedByName: r.uploadedByName,
    current: r.versionNo === currentNo,
    removed:
      r.removedAt && r.removedReason
        ? {
            at: r.removedAt.toISOString(),
            byName: r.removedByName ?? 'Someone',
            reason: r.removedReason,
          }
        : null,
  }))
}

function ofSubscription(organizationId: string, subscriptionId: string): SQL {
  return and(
    eq(salesContractVersions.organizationId, organizationId),
    eq(salesContractVersions.subscriptionId, subscriptionId),
  ) as SQL
}

/** All of a subscription's versions, removed ones included (for the remove and add answers). */
export function contractVersionsOf(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<ContractVersion[]> {
  return versionsWhere(db, ofSubscription(organizationId, subscriptionId))
}

/** One version as the list shows it (`current` worked out against its siblings). */
export async function contractVersionById(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
  versionId: string,
): Promise<ContractVersion> {
  const all = await contractVersionsOf(db, organizationId, subscriptionId)
  const found = all.find((v) => v.id === versionId)
  if (!found) throw new Error('The contract version did not read back')
  return found
}

/**
 * `contracts.list` (sales.view in the router): Compliance view, then the sale in reach. Removed
 * versions only for Owner and Admin (Sales delete), marked.
 */
export async function listContracts(
  ctx: Ctx,
  input: z.output<typeof listContractsInput>,
): Promise<ContractVersion[]> {
  assertSeesContracts(ctx.member)
  const sub = await subscriptionInScope(ctx.db, ctx, input.subscriptionId)
  const where = managesContracts(ctx.member)
    ? ofSubscription(ctx.organizationId, sub.id)
    : (and(
        ofSubscription(ctx.organizationId, sub.id),
        isNull(salesContractVersions.removedAt),
      ) as SQL)
  return versionsWhere(ctx.db, where)
}

export type ContractFacts = {
  /** The current version's summary. */
  current: SubscriptionContract['current']
  /** Versions not removed. */
  versions: number
  /** Every version number used, removed ones included (the cap counts them). */
  highestNo: number
}

/** The detail's contract facts in one query (the subscription is already in scope). */
export async function contractFactsOf(
  db: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<ContractFacts> {
  const all = await contractVersionsOf(db, organizationId, subscriptionId)
  const kept = all.filter((v) => !v.removed)
  const c = kept[0]
  return {
    current: c
      ? {
          id: c.id,
          versionNo: c.versionNo,
          signedOn: c.signedOn,
          uploadedAt: c.uploadedAt,
          uploadedByName: c.uploadedByName,
          sizeBytes: c.sizeBytes,
        }
      : null,
    versions: kept.length,
    highestNo: all[0]?.versionNo ?? 0,
  }
}
