import { randomBytes } from 'node:crypto'
import {
  APPLICATION_LINK_DAYS,
  APPLICATION_WORDS,
  type ApplicationRow,
  lagosTodayIso,
  MAX_OPEN_APPLICATION_LINKS,
  MAX_OPEN_APPLICATION_LINKS_PER_SENDER,
  type SendApplicationInput,
  type SendApplicationOutput,
  type sendApplicationInput,
} from '@vento/shared'
import { and, eq, gt, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { salesApplications } from '@/db/schema'
import { env } from '@/env'
import { nextNumber } from '@/lib/counters'
import { badRequest, conflict, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { loadProject, type ProjectRecord } from '@/modules/projects/project-access'
import { hashToken } from '../price-sheet-links'
import { lockWritableProject } from '../sales-access'
import {
  type ApplicationRecord,
  applicationMetadata,
  applicationTarget,
  canSendAgain,
  liveStatus,
  loadApplication,
} from './application-access'
import { type InterestChoice, interestFacts } from './application-interest'
import { expireApplications } from './expire'
import { applicationRowOf } from './review-read'

// Send, Send again and Withdraw (plan §4). A link is a 128-bit token shown once; only its SHA-256
// is stored (decision 0046), so nobody can copy an old link again: Send again makes a new one.
// The prefill (a name and phone the agent typed) is never audited: it's erased on its own clock.

type Ctx = Pick<
  ServiceContext,
  'db' | 'organizationId' | 'member' | 'features' | 'user' | 'organizationName'
>

const TOKEN_BYTES = 16
const DAY_MS = 86_400_000

export function applicationUrl(token: string): string {
  return `${env.WEB_ORIGIN.replace(/\/$/, '')}/apply/${token}`
}

/**
 * The interest named on a new link: on this project and sellable now. A unit or type of another
 * project or organization, or a plan not offered on this project, is NOT_FOUND (so ids can't be
 * probed across companies); a home that can't be sold now is BAD_REQUEST.
 */
async function checkedInterest(
  tx: DbOrTx,
  ctx: Ctx,
  projectId: string,
  choice: InterestChoice,
  now: Date,
): Promise<void> {
  const facts = await interestFacts(tx, ctx.organizationId, projectId, choice, {
    today: lagosTodayIso(now),
    landOn: ctx.features.has('land'),
  })
  if (!facts) return
  if (facts.missing || !facts.planOffered) throw notFound()
  if (!facts.sellable) {
    throw badRequest(
      'interest_invalid',
      'That home or plan can’t be offered right now. Choose another, or leave it blank.',
    )
  }
}

/**
 * The organization's open links (500) and this sender's (100), counted under the organization's
 * lock, so two sends can't both pass either cap.
 */
async function assertUnderCap(
  tx: DbOrTx,
  organizationId: string,
  senderId: string,
  now: Date,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`applications:${organizationId}`}::text, 0))`,
  )
  const [open] = await tx
    .select({
      all: sql<number>`count(*)::int`,
      mine: sql<number>`(count(*) filter (where ${salesApplications.sentByUserId} = ${senderId}))::int`,
    })
    .from(salesApplications)
    .where(
      and(
        eq(salesApplications.organizationId, organizationId),
        eq(salesApplications.status, 'sent'),
        gt(salesApplications.expiresAt, now),
      ),
    )
  if ((open?.all ?? 0) >= MAX_OPEN_APPLICATION_LINKS) {
    throw conflict('too_many_open_links', APPLICATION_WORDS.tooManyOpen)
  }
  if ((open?.mine ?? 0) >= MAX_OPEN_APPLICATION_LINKS_PER_SENDER) {
    throw conflict('too_many_open_links', APPLICATION_WORDS.tooManyOpenForSender)
  }
}

type NewLink = {
  prefillName: string | null
  prefillPhone: string | null
  choice: InterestChoice
  replacesApplicationId: string | null
}

/** Inserts the link and audits it; the caller holds the project's lock. */
async function insertLink(
  tx: DbOrTx,
  ctx: Ctx,
  project: ProjectRecord,
  link: NewLink,
  now: Date,
): Promise<{ row: ApplicationRecord; token: string }> {
  await assertUnderCap(tx, ctx.organizationId, ctx.user.id, now)
  const token = randomBytes(TOKEN_BYTES).toString('base64url')
  const number = await nextNumber(tx, ctx.organizationId, 'application')
  const [row] = await tx
    .insert(salesApplications)
    .values({
      organizationId: ctx.organizationId,
      entityId: project.entityId,
      projectId: project.id,
      number,
      tokenHash: hashToken(token),
      // Set together, so the 14-day check reads the same clock (and the seed can backdate).
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() + APPLICATION_LINK_DAYS * DAY_MS),
      sentByUserId: ctx.user.id,
      prefillName: link.prefillName,
      prefillPhone: link.prefillPhone,
      prefillUnitId: link.choice.unitId,
      prefillUnitTypeId: link.choice.unitTypeId,
      prefillPlanTemplateId: link.choice.planTemplateId,
      replacesApplicationId: link.replacesApplicationId,
    })
    .returning()
  if (!row) throw new Error('sales_applications insert returned nothing')
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.application.sent',
    actor: actorOf(ctx),
    target: applicationTarget(row, project.name),
    metadata: {
      ...applicationMetadata(row),
      hasInterest: Boolean(
        link.choice.unitId || link.choice.unitTypeId || link.choice.planTemplateId,
      ),
      replacesId: link.replacesApplicationId,
    },
    at: now,
  })
  return { row, token }
}

async function output(
  tx: DbOrTx,
  ctx: Ctx,
  row: ApplicationRecord,
  token: string,
  now: Date,
): Promise<SendApplicationOutput> {
  const application: ApplicationRow = await applicationRowOf(tx, ctx, row.id, now)
  return {
    application,
    url: applicationUrl(token),
    expiresOn: lagosTodayIso(row.expiresAt),
  }
}

/** A new single-use link for a project (sales.create). The URL is in the answer only. */
export async function sendApplication(
  ctx: Ctx,
  input: z.output<typeof sendApplicationInput> | SendApplicationInput,
  now: Date = new Date(),
): Promise<SendApplicationOutput> {
  const interest = input.interest
  const choice: InterestChoice = {
    unitId: interest && 'unitId' in interest ? interest.unitId : null,
    unitTypeId: interest && 'unitTypeId' in interest ? interest.unitTypeId : null,
    planTemplateId: input.planTemplateId ?? null,
  }
  return ctx.db.transaction(async (tx) => {
    const project = await lockWritableProject(tx, ctx, input.projectId)
    await checkedInterest(tx, ctx, project.id, choice, now)
    const { row, token } = await insertLink(
      tx,
      ctx,
      project,
      {
        prefillName: input.prospect?.name ?? null,
        prefillPhone: input.prospect?.phone ?? null,
        choice,
        replacesApplicationId: null,
      },
      now,
    )
    return output(tx, ctx, row, token, now)
  })
}

/** The link can't be withdrawn or sent again: it's been used, ended or replaced already. */
function notSent(): Error {
  return conflict('not_sent', 'This link has already been used or replaced. Refresh to see it.')
}

/** Ends a live link, as a person or because it's sent again. Locks held by the caller. */
async function endLink(
  tx: DbOrTx,
  ctx: Ctx,
  app: ApplicationRecord,
  projectName: string,
  reason: 'person' | 'replaced',
  now: Date,
): Promise<void> {
  await tx
    .update(salesApplications)
    .set({
      status: 'withdrawn',
      withdrawnAt: now,
      withdrawnByUserId: ctx.user.id,
      withdrawnReason: reason,
      version: sql`${salesApplications.version} + 1`,
      updatedAt: now,
    })
    .where(
      and(
        eq(salesApplications.organizationId, ctx.organizationId),
        eq(salesApplications.id, app.id),
      ),
    )
  await recordAudit(tx, {
    organizationId: ctx.organizationId,
    action: 'sales.application.withdrawn',
    actor: actorOf(ctx),
    target: applicationTarget(app, projectName),
    metadata: { ...applicationMetadata(app), reason },
    at: now,
  })
}

/** Has a newer link already been sent in this one's place? */
async function replacedAlready(tx: DbOrTx, organizationId: string, id: string): Promise<boolean> {
  const [n] = await tx
    .select({ id: salesApplications.id })
    .from(salesApplications)
    .where(
      and(
        eq(salesApplications.organizationId, organizationId),
        eq(salesApplications.replacesApplicationId, id),
      ),
    )
  return Boolean(n)
}

/**
 * A new link with the same prefill (sales.create). A live link is withdrawn (`replaced`); an
 * expired or withdrawn one stays as it is. A prefill unit, type or plan that can't be offered any
 * more is left off rather than refusing. CONFLICT `not_sent` once it's used, replaced, locked
 * (10 refused submits) or erased.
 */
export async function resendApplication(
  ctx: Ctx,
  id: string,
  now: Date = new Date(),
): Promise<SendApplicationOutput> {
  return ctx.db.transaction(async (tx) => {
    // Project first (the lock order), then the application.
    const peek = await loadApplication(tx, ctx, id)
    const project = await lockWritableProject(tx, ctx, peek.projectId)
    const app = await loadApplication(tx, ctx, id, { lock: true })
    const status = liveStatus(app, now)
    // The row lock serialises two Send agains; the unique replaces index backs it up.
    const replaced = await replacedAlready(tx, ctx.organizationId, app.id)
    if (!canSendAgain(app, status, replaced)) throw notSent()
    if (status === 'sent') await endLink(tx, ctx, app, project.name, 'replaced', now)
    else if (app.status === 'sent')
      await expireApplications(tx, [{ ...app, projectName: project.name }], now)
    const choice = await stillOffered(tx, ctx, project.id, app, now)
    const { row, token } = await insertLink(
      tx,
      ctx,
      project,
      {
        prefillName: app.prefillName,
        prefillPhone: app.prefillPhone,
        choice,
        replacesApplicationId: app.id,
      },
      now,
    )
    return output(tx, ctx, row, token, now)
  })
}

/** The old link's interest, without any part that can't be offered now. */
async function stillOffered(
  tx: DbOrTx,
  ctx: Ctx,
  projectId: string,
  app: ApplicationRecord,
  now: Date,
): Promise<InterestChoice> {
  const at = { today: lagosTodayIso(now), landOn: ctx.features.has('land') }
  const home: InterestChoice = {
    unitId: app.prefillUnitId,
    unitTypeId: app.prefillUnitTypeId,
    planTemplateId: null,
  }
  const plan: InterestChoice = {
    unitId: null,
    unitTypeId: null,
    planTemplateId: app.prefillPlanTemplateId,
  }
  const homeOk = Boolean(
    (home.unitId || home.unitTypeId) &&
      (await interestFacts(tx, ctx.organizationId, projectId, home, at))?.sellable,
  )
  const planOk = Boolean(
    plan.planTemplateId &&
      (await interestFacts(tx, ctx.organizationId, projectId, plan, at))?.sellable,
  )
  return {
    unitId: homeOk ? home.unitId : null,
    unitTypeId: homeOk ? home.unitTypeId : null,
    planTemplateId: planOk ? plan.planTemplateId : null,
  }
}

/** The link stops working at once (sales.create). CONFLICT `not_sent` once used or ended. */
export async function withdrawApplication(
  ctx: Ctx,
  id: string,
  now: Date = new Date(),
): Promise<ApplicationRow> {
  return ctx.db.transaction(async (tx) => {
    const peek = await loadApplication(tx, ctx, id)
    // Withdrawing is allowed on a read-only project too: it only stops a link.
    const project = await loadProject(tx, ctx, peek.projectId, { lock: true })
    const app = await loadApplication(tx, ctx, id, { lock: true })
    if (liveStatus(app, now) !== 'sent') throw notSent()
    await endLink(tx, ctx, app, project.name, 'person', now)
    return applicationRowOf(tx, ctx, app.id, now)
  })
}
