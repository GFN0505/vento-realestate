import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { expireApplications } from '@/modules/sales/applications/expire'
import {
  getApplicationForm,
  saveApplicationForm,
} from '@/modules/sales/applications/form-options.service'
import { formFacts, lookupApplicationLink } from '@/modules/sales/applications/public-model'
import { sendApplication } from '@/modules/sales/applications/send.service'
import { checkSubmission, submitApplication } from '@/modules/sales/applications/submit'
import { liveFeatureStore } from '@/platform/feature-store'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { sampleJpeg } from './sample-files'
import { entities, projects, salesApplications } from './schema'
import {
  APPLICATION_COMPANY,
  APPLICATION_OPTIONS_SEED,
  APPLICATION_PROJECT,
  EXPIRED_SEED,
  SENT_SEED,
  SUBMITTED_SEED,
} from './seed-applications-data'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's application form (Sales slice 4 plan §10), through the real services:
// Victoria Gardens Dev. Ltd's options, a link Grace sent Tolu Adebayo today and one sent Seyi
// Martins 20 days ago that the sweep has expired, and Emeka Obi's application, submitted through
// the public form's own checks and transaction (his NIN sealed, a specimen ID photo under
// `review/`). Idempotent: options already saved and links already sent to these names are left
// alone.

export type ApplicationsSeedInput = {
  organizationId: string
  grace: Person
  storage: Storage
  now?: Date
}

export type ApplicationsSeedResult = {
  options: number
  sent: number
  expired: number
  submitted: number
  /** The new link to Tolu, shown once on the console (a credential, never stored in plain). */
  url: string | null
}

const DAY_MS = 86_400_000

async function idOf(ctx: ServiceContext, table: 'entity' | 'project', name: string) {
  const t = table === 'entity' ? entities : projects
  const [row] = await ctx.db
    .select({ id: t.id })
    .from(t)
    .where(and(eq(t.organizationId, ctx.organizationId), eq(t.name, name)))
  if (!row) throw new Error(`${name} is missing: run the projects seed first`)
  return row.id
}

async function sentTo(ctx: ServiceContext, name: string): Promise<boolean> {
  const [row] = await ctx.db
    .select({ id: salesApplications.id })
    .from(salesApplications)
    .where(
      and(
        eq(salesApplications.organizationId, ctx.organizationId),
        eq(salesApplications.prefillName, name),
      ),
    )
    .limit(1)
  return Boolean(row)
}

export async function seedApplications(
  db: DbOrTx,
  input: ApplicationsSeedInput,
): Promise<ApplicationsSeedResult> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const ctx = await seedContextOf(db, input)
  const now = input.now ?? new Date()
  const out: ApplicationsSeedResult = { options: 0, sent: 0, expired: 0, submitted: 0, url: null }
  const entityId = await idOf(ctx, 'entity', APPLICATION_COMPANY)
  const projectId = await idOf(ctx, 'project', APPLICATION_PROJECT)
  if ((await getApplicationForm(ctx, entityId)).version === 0) {
    await saveApplicationForm(ctx, { entityId, expectedVersion: 0, ...APPLICATION_OPTIONS_SEED })
    out.options++
  }
  if (!(await sentTo(ctx, SUBMITTED_SEED.link.name))) {
    await submitEmeka(db, ctx, input.storage, projectId, now)
    out.submitted++
  }
  if (!(await sentTo(ctx, SENT_SEED.name))) {
    const sent = await sendApplication(ctx, { projectId, prospect: SENT_SEED }, now)
    out.sent++
    out.url = sent.url
  }
  if (!(await sentTo(ctx, EXPIRED_SEED.name))) {
    const then = new Date(now.getTime() - EXPIRED_SEED.daysAgo * DAY_MS)
    const { name, phone } = EXPIRED_SEED
    const old = await sendApplication(ctx, { projectId, prospect: { name, phone } }, then)
    // What the sales sweep does, for this link only (a seed never sweeps others' rows).
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(salesApplications)
        .where(eq(salesApplications.id, old.application.id))
        .for('update')
      if (row) {
        out.expired += await expireApplications(
          tx,
          [{ ...row, projectName: APPLICATION_PROJECT }],
          now,
        )
      }
    })
  }
  return out
}

/** Emeka opens his link and submits, as the public route does (the token never leaves here). */
async function submitEmeka(
  db: DbOrTx,
  ctx: ServiceContext,
  storage: Storage,
  projectId: string,
  now: Date,
): Promise<void> {
  const sent = await sendApplication(ctx, { projectId, prospect: SUBMITTED_SEED.link }, now)
  const token = sent.url.split('/apply/')[1] ?? ''
  const lookup = await lookupApplicationLink(db, liveFeatureStore(db), token, now)
  if (lookup.state !== 'live')
    throw new Error('Emeka’s link is not live: is sales.applications on?')
  const facts = await formFacts(db, lookup.link, lookup.landOn, now, { take: true })
  const unit = facts.interest.units.find((u) => u.label.startsWith(`${SUBMITTED_SEED.unit} `))
  const plan = facts.interest.plans.find((p) => p.label === SUBMITTED_SEED.plan)
  const fields = {
    ...SUBMITTED_SEED.fields,
    interest: unit?.value ?? '',
    planTemplateId: plan?.value ?? '',
  }
  // A plain specimen block: the server strips any marking a JPEG could carry (comments included).
  const photo = sampleJpeg([196, 160, 120], 640, 400)
  const checked = checkSubmission(facts, fields, { idScanFile: photo, cacFile: null })
  if (!checked.ok)
    throw new Error(`Emeka’s seed answers are refused: ${Object.keys(checked.errors).join(', ')}`)
  const outcome = await submitApplication(db, storage, lookup.link, facts.snapshot, checked)
  if (outcome.status !== 'submitted') throw new Error('Emeka’s link was used before the seed')
}
