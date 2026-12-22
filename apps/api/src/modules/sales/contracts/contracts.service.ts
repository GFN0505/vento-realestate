import {
  type addContractInput,
  type ContractVersion,
  type contractLinkInput,
  dueDateText,
  lagosTodayIso,
  type removeContractInput,
  SALES_CONTRACT_VERSIONS_MAX,
  type SubscriptionStatus,
  subscriptionRef,
} from '@vento/shared'
import { and, eq, isNull, max } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { files, salesContractVersions, subscriptions } from '@/db/schema'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { attachFile, keepUpload, signDownload } from '@/modules/files/files.records'
import { lockSubscription, subscriptionScope, subscriptionTarget } from '../subscription-access'
import {
  assertSeesContracts,
  CONTRACT_OPEN,
  contractVersionById,
  managesContracts,
  subscriptionInScope,
} from './contracts-read'

// Writing signed contracts (slice 6 plan §5, question 8). Each upload is the next version of the
// sale's one contract, under the subscription's lock (the 0077 guard checks the number and the
// file's purpose again). Removing hides a wrong upload; nothing is ever deleted, and the file
// stays under kept/ (decision 0025). The audit never carries the file's name or the note: either
// may name the buyer.

/**
 * Upload signed contract (sales.edit): the caller's finished `sales_contract` upload (sniffed as
 * a PDF at completion) becomes version n+1. NOT_FOUND outside the sale's company and project;
 * BAD_REQUEST `file_unavailable` for any file that isn't the caller's free upload of this purpose
 * (another organization's included).
 */
export async function addContract(
  ctx: ServiceContext,
  input: z.output<typeof addContractInput>,
  today: string = lagosTodayIso(),
): Promise<ContractVersion> {
  // Scope first, so another company's sale is NOT_FOUND before anything touches the bucket. The
  // same refusals run unlocked here, so a refused upload is never copied to kept/ (where nothing
  // can be deleted); the locked checks below stay the authority.
  const seen = await subscriptionInScope(ctx.db, ctx, input.subscriptionId)
  assertAccepts(
    seen,
    input.signedOn,
    await highestVersion(ctx.db, ctx.organizationId, seen.id),
    today,
  )
  // The bucket copy runs before the subscription's lock is taken (keepUpload is idempotent).
  await keepUpload(ctx, input.fileId, 'sales_contract')
  return ctx.db.transaction(async (tx) => {
    const sub = await lockSubscription(tx, ctx, input.subscriptionId)
    const versionNo = (await highestVersion(tx, ctx.organizationId, sub.id)) + 1
    assertAccepts(sub, input.signedOn, versionNo - 1, today)
    await attachFile(tx, ctx, input.fileId, 'sales_contract', { kept: true })
    // The uploader's own file name may name the buyer ("Adaeze Okonkwo contract.pdf"): replaced.
    await tx
      .update(files)
      .set({ originalName: contractFileName(versionNo) })
      .where(and(eq(files.organizationId, ctx.organizationId), eq(files.id, input.fileId)))
    const [row] = await tx
      .insert(salesContractVersions)
      .values({
        organizationId: ctx.organizationId,
        entityId: sub.entityId,
        subscriptionId: sub.id,
        versionNo,
        fileId: input.fileId,
        signedOn: input.signedOn ?? null,
        note: input.note ?? null,
        uploadedByUserId: ctx.user.id,
      })
      .returning({ id: salesContractVersions.id })
    if (!row) throw new Error('contract version insert failed')
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.document.uploaded',
      actor: actorOf(ctx),
      target: subscriptionTarget(sub),
      metadata: {
        kind: 'sales_contract',
        entityId: sub.entityId,
        projectId: sub.projectId,
        versionNo,
        ...(input.signedOn && { signedOn: input.signedOn }),
      },
    })
    return contractVersionById(tx, ctx.organizationId, sub.id, row.id)
  })
}

/** "Signed contract v2.pdf": the stored name of every contract file. */
export function contractFileName(versionNo: number): string {
  return `Signed contract v${versionNo}.pdf`
}

/** The add's refusals: the sale ended, a signed date outside the sale and today, the cap. */
function assertAccepts(
  sub: { status: SubscriptionStatus; subscribedOn: string },
  signedOn: string | undefined,
  highest: number,
  today: string,
): void {
  if (signedOn && signedOn > today) {
    throw badRequest('signed_on_future', "The signed date can't be after today.")
  }
  if (!CONTRACT_OPEN.includes(sub.status)) {
    throw conflict('sale_ended', "This sale has ended, so its contract can't change.")
  }
  if (signedOn && signedOn < sub.subscribedOn) {
    throw badRequest(
      'signed_on_before_sale',
      `The signed date can't be before the sale was made on ${dueDateText(sub.subscribedOn)}.`,
    )
  }
  if (highest >= SALES_CONTRACT_VERSIONS_MAX) {
    throw conflict(
      'too_many_versions',
      `This contract has ${SALES_CONTRACT_VERSIONS_MAX} versions, the most it can have.`,
    )
  }
}

async function highestVersion(
  tx: DbOrTx,
  organizationId: string,
  subscriptionId: string,
): Promise<number> {
  const [row] = await tx
    .select({ n: max(salesContractVersions.versionNo) })
    .from(salesContractVersions)
    .where(
      and(
        eq(salesContractVersions.organizationId, organizationId),
        eq(salesContractVersions.subscriptionId, subscriptionId),
      ),
    )
  return row?.n ?? 0
}

type VersionRef = {
  id: string
  subscriptionId: string
  versionNo: number
  fileId: string
  removedAt: Date | null
  number: number
  entityId: string
  projectId: string
}

/** A version of a sale in the member's reach (no lock), or NOT_FOUND. */
async function versionInScope(
  db: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'member'>,
  id: string,
): Promise<VersionRef> {
  const [row] = await db
    .select({
      id: salesContractVersions.id,
      subscriptionId: salesContractVersions.subscriptionId,
      versionNo: salesContractVersions.versionNo,
      fileId: salesContractVersions.fileId,
      removedAt: salesContractVersions.removedAt,
      number: subscriptions.number,
      entityId: subscriptions.entityId,
      projectId: subscriptions.projectId,
    })
    .from(salesContractVersions)
    .innerJoin(
      subscriptions,
      and(
        eq(subscriptions.organizationId, salesContractVersions.organizationId),
        eq(subscriptions.id, salesContractVersions.subscriptionId),
      ),
    )
    .where(and(subscriptionScope(ctx), eq(salesContractVersions.id, id)))
  if (!row) throw notFound()
  return row
}

/**
 * Remove (sales.delete, with Compliance view): hides a wrong upload with a reason. Allowed on an
 * ended sale too, since the usual reason is a contract filed against the wrong buyer. CONFLICT
 * `already_removed`.
 */
export async function removeContract(
  ctx: ServiceContext,
  input: z.output<typeof removeContractInput>,
): Promise<ContractVersion> {
  assertSeesContracts(ctx.member)
  return ctx.db.transaction(async (tx) => {
    const found = await versionInScope(tx, ctx, input.id)
    const sub = await lockSubscription(tx, ctx, found.subscriptionId)
    const [removed] = await tx
      .update(salesContractVersions)
      .set({ removedAt: new Date(), removedByUserId: ctx.user.id, removedReason: input.reason })
      .where(
        and(
          eq(salesContractVersions.organizationId, ctx.organizationId),
          eq(salesContractVersions.id, found.id),
          isNull(salesContractVersions.removedAt),
        ),
      )
      .returning({ id: salesContractVersions.id })
    if (!removed) {
      throw conflict('already_removed', 'This contract version was removed already.')
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.contract.removed',
      actor: actorOf(ctx),
      target: subscriptionTarget(sub),
      metadata: {
        entityId: sub.entityId,
        projectId: sub.projectId,
        versionNo: found.versionNo,
        reason: input.reason,
      },
    })
    return contractVersionById(tx, ctx.organizationId, sub.id, found.id)
  })
}

/**
 * A 5-minute link to a version (sales.view in the router; Compliance view here, because
 * signDownload checks only the purpose and organization). Always a download: the buyer signed it
 * outside and it isn't malware-scanned (decision 0025), so the browser never opens it inline. A
 * removed version opens only for Owner and Admin. Audited in the same transaction; the file name
 * is the sale's reference, never the buyer's name.
 */
export async function contractLink(
  ctx: ServiceContext,
  input: z.output<typeof contractLinkInput>,
): Promise<{ url: string; expiresAt: string; fileName: string }> {
  assertSeesContracts(ctx.member)
  return ctx.db.transaction(async (tx) => {
    const v = await versionInScope(tx, ctx, input.id)
    if (v.removedAt && !managesContracts(ctx.member)) throw notFound()
    const fileName = `${subscriptionRef(v.number)} · Signed contract v${v.versionNo}`
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.contract.link_issued',
      actor: actorOf(ctx),
      target: subscriptionTarget({ id: v.subscriptionId, number: v.number }),
      metadata: {
        entityId: v.entityId,
        projectId: v.projectId,
        versionNo: v.versionNo,
        ...(v.removedAt && { removed: true }),
      },
    })
    const link = await signDownload({ ...ctx, db: tx }, v.fileId, {
      purpose: 'sales_contract',
      disposition: 'attachment',
      filename: fileName,
    })
    return { ...link, fileName: `${fileName}.pdf` }
  })
}
