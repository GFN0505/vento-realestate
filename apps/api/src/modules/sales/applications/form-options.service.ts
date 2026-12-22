import {
  APPLICATION_QUESTION_LABELS,
  APPLICATION_QUESTIONS,
  type ApplicationForm,
  type ApplicationQuestions,
  DEFAULT_APPLICATION_DECLARATION,
  type FormSnapshot,
  hasPermission,
  isDefaultDeclaration,
  NO_APPLICATION_QUESTIONS,
  type saveApplicationFormInput,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { applicationFormOptions, entities, users } from '@/db/schema'
import { conflict, forbidden, notFound } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'

// A company's application form options (plan §2): which optional questions it asks, its intro and
// its declaration. No row = the defaults: no optional questions, no intro and the neutral
// declaration marked "Default wording" (owner, question 4). The KYC questions can't be turned
// off, so they aren't options. Kept by Documents edit for a company the member reaches whole.

type Access = Pick<ServiceContext, 'organizationId' | 'member'>

export type FormOptions = {
  questions: ApplicationQuestions
  intro: string | null
  declaration: string
  /** 0 for the defaults. */
  version: number
}

export const DEFAULT_FORM_OPTIONS: FormOptions = {
  questions: NO_APPLICATION_QUESTIONS,
  intro: null,
  declaration: DEFAULT_APPLICATION_DECLARATION,
  version: 0,
}

function seesCompany(ctx: Access, entityId: string): boolean {
  return ctx.member.entityIds === null || ctx.member.entityIds.includes(entityId)
}

/** Sales view and Documents edit, the company in reach, and no project limit (not a company). */
export function canEditForm(ctx: Access, entityId: string): boolean {
  return (
    hasPermission(ctx.member.permissions, 'sales', 'view') &&
    hasPermission(ctx.member.permissions, 'documents', 'edit') &&
    seesCompany(ctx, entityId) &&
    ctx.member.projectIds === null
  )
}

/** The company, when the member may see it; NOT_FOUND otherwise, whatever the id. */
export async function companyOf(
  db: DbOrTx,
  ctx: Access,
  entityId: string,
): Promise<{ id: string; name: string }> {
  if (!seesCompany(ctx, entityId)) throw notFound()
  const [row] = await db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .where(and(eq(entities.organizationId, ctx.organizationId), eq(entities.id, entityId)))
  if (!row) throw notFound()
  return row
}

const columns = {
  nextOfKin: applicationFormOptions.askNextOfKin,
  employer: applicationFormOptions.askEmployer,
  preferredContact: applicationFormOptions.askPreferredContact,
  heardFrom: applicationFormOptions.askHeardFrom,
  jointApplicant: applicationFormOptions.askJointApplicant,
  intro: applicationFormOptions.intro,
  declaration: applicationFormOptions.declaration,
  version: applicationFormOptions.version,
  updatedByName: users.name,
}

async function readRow(db: DbOrTx, organizationId: string, entityId: string, lock = false) {
  const query = db
    .select(columns)
    .from(applicationFormOptions)
    .innerJoin(users, eq(users.id, applicationFormOptions.updatedByUserId))
    .where(
      and(
        eq(applicationFormOptions.organizationId, organizationId),
        eq(applicationFormOptions.entityId, entityId),
      ),
    )
  const [row] = lock ? await query.for('update', { of: applicationFormOptions }) : await query
  return row ?? null
}

type Row = NonNullable<Awaited<ReturnType<typeof readRow>>>

function optionsOf(row: Row | null): FormOptions {
  if (!row) return DEFAULT_FORM_OPTIONS
  return {
    questions: {
      nextOfKin: row.nextOfKin,
      employer: row.employer,
      preferredContact: row.preferredContact,
      heardFrom: row.heardFrom,
      jointApplicant: row.jointApplicant,
    },
    intro: row.intro,
    declaration: row.declaration,
    version: row.version,
  }
}

/** The company's options, or the defaults. No access check: callers have the company already. */
export async function optionsFor(
  db: DbOrTx,
  organizationId: string,
  entityId: string,
): Promise<FormOptions> {
  return optionsOf(await readRow(db, organizationId, entityId))
}

/** What a link is answered under, taken on its first open (PR 2) and by Preview and the PDF. */
export function snapshotOf(options: FormOptions): FormSnapshot {
  return {
    version: options.version,
    questions: options.questions,
    intro: options.intro,
    declaration: options.declaration,
    isDefaultDeclaration: isDefaultDeclaration(options.declaration),
  }
}

function view(
  ctx: Access,
  company: { id: string; name: string },
  row: Row | null,
): ApplicationForm {
  const o = optionsOf(row)
  return {
    entityId: company.id,
    companyName: company.name,
    questions: o.questions,
    intro: o.intro,
    declaration: o.declaration,
    isDefaultDeclaration: isDefaultDeclaration(o.declaration),
    version: o.version,
    updatedByName: row?.updatedByName ?? null,
    can: { edit: canEditForm(ctx, company.id) },
  }
}

/** sales.view: the company's options (or the defaults). NOT_FOUND outside the member's companies. */
export async function getApplicationForm(
  ctx: Pick<ServiceContext, 'db'> & Access,
  entityId: string,
): Promise<ApplicationForm> {
  const company = await companyOf(ctx.db, ctx, entityId)
  return view(ctx, company, await readRow(ctx.db, ctx.organizationId, company.id))
}

/** "Now asks: Next of kin", "Intro changed", "Declaration changed": never the text (plan §6). */
export function formChanges(before: FormOptions, after: Omit<FormOptions, 'version'>): string[] {
  const changes = APPLICATION_QUESTIONS.filter(
    (q) => before.questions[q] !== after.questions[q],
  ).map(
    (q) =>
      `${after.questions[q] ? 'Now asks' : 'No longer asks'}: ${APPLICATION_QUESTION_LABELS[q]}`,
  )
  if (before.intro !== after.intro) changes.push(after.intro ? 'Intro changed' : 'Intro removed')
  if (before.declaration !== after.declaration) {
    changes.push(
      isDefaultDeclaration(after.declaration)
        ? 'Declaration set to the default'
        : 'Declaration changed',
    )
  }
  return changes
}

function staleConflict(byName: string | null) {
  return conflict(
    'stale',
    `${byName ?? 'Someone'} changed this form a moment ago. Check the latest, then save again.`,
    byName ? { changedByName: byName } : undefined,
  )
}

/**
 * Documents edit with the whole company (FORBIDDEN otherwise; NOT_FOUND when it's out of reach).
 * Links already opened keep what they were answered under; new opens use the saved options.
 */
export async function saveApplicationForm(
  ctx: ServiceContext,
  input: z.output<typeof saveApplicationFormInput>,
): Promise<ApplicationForm> {
  const company = await companyOf(ctx.db, ctx, input.entityId)
  if (!canEditForm(ctx, company.id)) {
    throw forbidden(
      'permission',
      'Only people who can change documents for this company can change its form.',
    )
  }
  return ctx.db.transaction(async (tx) => {
    const row = await readRow(tx, ctx.organizationId, company.id, true)
    const before = optionsOf(row)
    if (before.version !== input.expectedVersion) throw staleConflict(row?.updatedByName ?? null)
    const after = { questions: input.questions, intro: input.intro, declaration: input.declaration }
    const changes = formChanges(before, after)
    // Nothing changed (a first save equal to the defaults included): nothing written or audited.
    if (changes.length === 0) return view(ctx, company, row)
    const values = {
      askNextOfKin: after.questions.nextOfKin,
      askEmployer: after.questions.employer,
      askPreferredContact: after.questions.preferredContact,
      askHeardFrom: after.questions.heardFrom,
      askJointApplicant: after.questions.jointApplicant,
      intro: after.intro,
      declaration: after.declaration,
      updatedByUserId: ctx.user.id,
    }
    if (!row) {
      const inserted = await tx
        .insert(applicationFormOptions)
        .values({ organizationId: ctx.organizationId, entityId: company.id, ...values })
        .onConflictDoNothing()
        .returning({ id: applicationFormOptions.id })
      if (inserted.length === 0) throw staleConflict(null)
    } else {
      await tx
        .update(applicationFormOptions)
        .set({
          ...values,
          version: sql`${applicationFormOptions.version} + 1`,
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(applicationFormOptions.organizationId, ctx.organizationId),
            eq(applicationFormOptions.entityId, company.id),
          ),
        )
    }
    await recordAudit(tx, {
      organizationId: ctx.organizationId,
      action: 'sales.application_form.updated',
      actor: actorOf(ctx),
      target: { type: 'entity', id: company.id, label: company.name },
      metadata: { entityId: company.id, companyName: company.name, changes },
    })
    return view(ctx, company, await readRow(tx, ctx.organizationId, company.id))
  })
}
