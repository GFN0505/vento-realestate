import { and, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { expireApplications } from '@/modules/sales/applications/expire'
import {
  getApplicationForm,
  saveApplicationForm,
} from '@/modules/sales/applications/form-options.service'
import { sendApplication } from '@/modules/sales/applications/send.service'
import type { Storage } from '@/storage'
import type { DbOrTx } from './client'
import { entities, projects, salesApplications } from './schema'
import {
  APPLICATION_COMPANY,
  APPLICATION_OPTIONS_SEED,
  APPLICATION_PROJECT,
  EXPIRED_SEED,
  SENT_SEED,
} from './seed-applications-data'
import { type Person, seedContextOf } from './seed-subscriptions'

// The golden thread's application form (Sales slice 4 plan §10), through the real services:
// Victoria Gardens Dev. Ltd's options, a link Grace sent Tolu Adebayo today and one sent Seyi
// Martins 20 days ago that the sweep has expired. Emeka's submission arrives with the public form
// (PR 2). Idempotent: options already saved and links already sent to these names are left alone.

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
  const out: ApplicationsSeedResult = { options: 0, sent: 0, expired: 0, url: null }
  const entityId = await idOf(ctx, 'entity', APPLICATION_COMPANY)
  const projectId = await idOf(ctx, 'project', APPLICATION_PROJECT)
  if ((await getApplicationForm(ctx, entityId)).version === 0) {
    await saveApplicationForm(ctx, { entityId, expectedVersion: 0, ...APPLICATION_OPTIONS_SEED })
    out.options++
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
