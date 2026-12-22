import {
  type ApprovalChange,
  type ApprovalSubject,
  Decimal,
  inPhaseOrder,
  lineAmount,
  movedByEdit,
  PHASE_LABELS,
  type ProjectPhase,
  toMoneyString,
} from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { Applies, ApprovalPlugin } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { boqItems, importJobs } from '@/db/schema'
import { formatDate, formatNaira } from '@/lib/format'
import { loadJob } from '@/modules/imports/import-jobs'
import {
  type AddItemPayload,
  addItemPayload,
  applyAddItem,
  applyRemoveItem,
  applyUpdateItem,
  type EditItemPayload,
  editItemPayload,
  type ItemApplied,
  type ItemWords,
  prepareEdit,
  type RemoveApplied,
  removeItemPayload,
} from './boq-change-apply'
import {
  applyCommit,
  applyUndo,
  type ImportPayload,
  importPayload,
  type JobApplied,
  type UndoPayload,
  undoPayload,
} from './boq-import-apply'
import { plural } from './boq-import-read'
import { BOQ_SUBJECT } from './boq-pending'
import { itemProjectId, loadPhase } from './costs-access'
import { loadProject, type ProjectRecord } from './project-access'

// "Change the BoQ after the original budget is kept" (projects.boq.change, decision 0038). On a project whose original
// budget is kept, adding or removing an item, editing its quantity, rate, unit or phase, an import
// and an import's Undo run through here, with the money they move as the amount. Approvers need
// Projects approve and access to the project and its company (the engine checks all three, from
// the request's project, security H1); the maker can't approve their own (the engine), and
// nobody else is excluded.

export const boqChangePayload = z.discriminatedUnion('kind', [
  addItemPayload,
  editItemPayload,
  removeItemPayload,
  importPayload,
  undoPayload,
])
export type BoqChangePayload = z.infer<typeof boqChangePayload>

/** What ran: the kind's own result, for the service to answer with. */
export type BoqChangeResult =
  | ({ kind: 'add' } & ItemApplied)
  | ({ kind: 'edit' } & ItemApplied)
  | ({ kind: 'remove' } & RemoveApplied)
  | ({ kind: 'import' } & JobApplied)
  | ({ kind: 'undo' } & JobApplied)

const naira = formatNaira

/** "18400.000" → "18,400"; "12.500" → "12.5". */
function quantityWords(value: string, unit: string): string {
  const [whole = '', fraction = ''] = value.split('.')
  const kept = fraction.replace(/0+$/, '')
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${kept ? `.${kept}` : ''} ${unit}`
}

/** The project's BoQ total and original total, as the budget row reads them. */
async function budgetTotals(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId'>,
  projectId: string,
): Promise<{ total: string; original: string }> {
  const result = await tx.execute<{ total: string; original: string }>(sql`
    select coalesce(sum(budget), 0)::numeric(14, 2)::text as total,
      coalesce(sum(original_budget), 0)::numeric(14, 2)::text as original
    from project_phases
    where organization_id = ${ctx.organizationId} and project_id = ${projectId}`)
  return result.rows[0] ?? { total: '0.00', original: '0.00' }
}

type Change = {
  /** "Add Lift shaft wall panel L10 · Superstructure", "Import rev4.csv". */
  title: string
  changes: ApprovalChange[]
  /** A line under the changes ("Undo available until 9 Dec 2026"). */
  note?: string
  /** The money it moves (the request's amount). */
  moved: string
  /** What it does to the project's budget (signed). */
  delta: string
  actionLabel: string
}

async function describeAdd(tx: DbOrTx, ctx: ServiceContext, p: ProjectRecord, a: AddItemPayload) {
  const phase = await loadPhase(tx, ctx, p.id, a.phaseId)
  const amount = lineAmount(a.quantity, a.rate)
  return {
    title: `Add ${a.description} · ${PHASE_LABELS[phase.phase]}`,
    changes: [
      { field: 'Item', before: null, after: a.description },
      { field: 'Quantity', before: null, after: quantityWords(a.quantity, a.unit) },
      { field: 'Rate', before: null, after: naira(a.rate) },
      { field: 'Amount', before: null, after: naira(amount) },
    ],
    moved: amount,
    delta: amount,
    actionLabel: 'Approve and add the item',
  } satisfies Change
}

async function loadItem(tx: DbOrTx, ctx: ServiceContext, projectId: string, itemId: string) {
  const [item] = await tx
    .select()
    .from(boqItems)
    .where(
      and(
        eq(boqItems.organizationId, ctx.organizationId),
        eq(boqItems.projectId, projectId),
        eq(boqItems.id, itemId),
      ),
    )
  if (!item) throw new Error('BoQ change on an item that is gone')
  return item
}

/** "18,400 bag", "₦8,600": an item's words as the approver reads them; null stays null. */
function shown(key: keyof ItemWords, w: ItemWords): string | null {
  if (key === 'quantity') return quantityWords(w.quantity, w.unit)
  if (key === 'rate' || key === 'amount') return naira(w[key])
  return w[key]
}

/** Every field an edit changes, in the item sheet's order (security L1: wording included). */
const EDIT_FIELDS: readonly (readonly [keyof ItemWords, string])[] = [
  ['description', 'Description'],
  ['phase', 'Phase'],
  ['quantity', 'Quantity'],
  ['rate', 'Rate'],
  ['amount', 'Amount'],
  ['specification', 'Specification'],
  ['material', 'Material'],
  ['siteArea', 'Site area'],
  ['itemRef', 'Item ref'],
  ['section', 'Section'],
]

function editedRows(before: ItemWords, after: ItemWords): ApprovalChange[] {
  const same = (key: keyof ItemWords): boolean => {
    if (key === 'quantity')
      return new Decimal(before.quantity).eq(after.quantity) && before.unit === after.unit
    if (key === 'rate' || key === 'amount') return new Decimal(before[key]).eq(after[key])
    return before[key] === after[key]
  }
  return EDIT_FIELDS.filter(([key]) => !same(key)).map(([key, field]) => ({
    field,
    before: shown(key, before),
    after: shown(key, after),
  }))
}

async function describeEdit(tx: DbOrTx, ctx: ServiceContext, p: ProjectRecord, e: EditItemPayload) {
  const item = await loadItem(tx, ctx, p.id, e.itemId)
  // The item as the edit would leave it, named as the approver sees it (material and area names).
  const { next, before, after } = await prepareEdit(tx, ctx, p, item, e.changes)
  const to = await loadPhase(tx, ctx, p.id, next.phaseId)
  return {
    title: `Change ${item.description} · ${PHASE_LABELS[to.phase]}`,
    changes: editedRows(before, after),
    moved: movedByEdit(item, { amount: next.amount, phaseId: next.phaseId }),
    delta: toMoneyString(new Decimal(next.amount).minus(item.amount)),
    actionLabel: 'Approve the change',
  } satisfies Change
}

async function describeRemove(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  r: { itemId: string },
) {
  const item = await loadItem(tx, ctx, p.id, r.itemId)
  const phase = await loadPhase(tx, ctx, p.id, item.phaseId)
  return {
    title: `Remove ${item.description} · ${PHASE_LABELS[phase.phase]}`,
    changes: [
      { field: 'Item', before: item.description, after: null },
      { field: 'Amount', before: naira(item.amount), after: null },
    ],
    moved: item.amount,
    delta: toMoneyString(new Decimal(item.amount).negated()),
    actionLabel: 'Approve and remove the item',
  } satisfies Change
}

/** How many lines an import's approver sees by name (security M1). */
const LARGEST_LINES = 5

type JobLines = {
  phases: { phase: ProjectPhase; items: number; total: string }[]
  largest: { description: string; amount: string }[]
}

/**
 * What an import adds, from its ready rows as Import checked and stored them (frozen while it
 * waits): per phase, and the largest lines.
 */
async function jobLines(tx: DbOrTx, ctx: ServiceContext, jobId: string): Promise<JobLines> {
  const lines = sql`select r.phase::text as phase,
      coalesce(r.values->>'description', '') as description,
      (r.values->>'amount')::numeric(14, 2) as amount
    from import_job_rows r
    where r.organization_id = ${ctx.organizationId} and r.job_id = ${jobId}
      and r.kind = 'item' and r.status = 'ready' and r.phase is not null`
  const phases = await tx.execute<{ phase: ProjectPhase; items: number; total: string }>(sql`
    with lines as (${lines})
    select phase, count(*)::int as items, sum(amount)::numeric(14, 2)::text as total
    from lines group by phase`)
  const largest = await tx.execute<{ description: string; amount: string }>(sql`
    with lines as (${lines})
    select description, amount::numeric(14, 2)::text as amount
    from lines order by lines.amount desc, description limit ${LARGEST_LINES}`)
  return { phases: inPhaseOrder(phases.rows), largest: largest.rows }
}

async function describeJob(
  tx: DbOrTx,
  ctx: ServiceContext,
  j: ImportPayload | UndoPayload,
): Promise<Change> {
  const job = await loadJob(tx, ctx, 'boq', j.jobId)
  if (j.kind === 'undo') {
    // One line of what goes; the Undo's own 7 days may close before the request's do (review
    // 4), so the note says until when it can run.
    return {
      title: `Undo import ${job.fileName}`,
      changes: [
        {
          field: 'Removes',
          before: `${plural(j.items, 'item', 'items')} · ${naira(j.total)}`,
          after: null,
        },
      ],
      ...(job.undoUntil && { note: `Undo available until ${formatDate(job.undoUntil)}` }),
      moved: j.total,
      delta: toMoneyString(new Decimal(j.total).negated()),
      actionLabel: 'Approve and undo the import',
    }
  }
  const { phases, largest } = await jobLines(tx, ctx, job.id)
  const added = (words: string) => ({ before: null, after: words })
  return {
    title: `Import ${job.fileName}`,
    changes: [
      { field: 'Items', ...added(`${j.items.toLocaleString('en-NG')} from ${job.fileName}`) },
      ...phases.map((ph) => ({
        field: PHASE_LABELS[ph.phase],
        ...added(`${plural(ph.items, 'item', 'items')} · ${naira(ph.total)}`),
      })),
      ...largest.map((line) => ({
        field: 'Largest line',
        ...added(`${line.description} · ${naira(line.amount)}`),
      })),
      { field: 'Amount', ...added(naira(j.total)) },
    ],
    moved: j.total,
    delta: j.total,
    actionLabel: 'Approve and import',
  }
}

function describeChange(
  tx: DbOrTx,
  ctx: ServiceContext,
  p: ProjectRecord,
  payload: BoqChangePayload,
): Promise<Change> {
  switch (payload.kind) {
    case 'add':
      return describeAdd(tx, ctx, p, payload)
    case 'edit':
      return describeEdit(tx, ctx, p, payload)
    case 'remove':
      return describeRemove(tx, ctx, p, payload)
    default:
      return describeJob(tx, ctx, payload)
  }
}

/** The record each change is about: one pending request per item, new item and import. */
function subjectOf(p: BoqChangePayload): ApprovalSubject {
  switch (p.kind) {
    case 'add':
      return { type: BOQ_SUBJECT.add, id: p.changeId }
    case 'edit':
    case 'remove':
      return { type: BOQ_SUBJECT.item, id: p.itemId }
    default:
      return { type: BOQ_SUBJECT.job, id: p.jobId }
  }
}

/** The project a preview subject belongs to, in the viewer's scope (else NOT_FOUND). */
async function subjectProject(
  tx: DbOrTx,
  ctx: ServiceContext,
  subject: ApprovalSubject,
): Promise<ProjectRecord | null> {
  if (subject.type === 'project') return loadProject(tx, ctx, subject.id)
  if (subject.type === BOQ_SUBJECT.item) {
    return loadProject(tx, ctx, await itemProjectId(tx, ctx, subject.id))
  }
  if (subject.type === BOQ_SUBJECT.job) {
    const job = await loadJob(tx, ctx, 'boq', subject.id)
    return job.projectId ? loadProject(tx, ctx, job.projectId) : null
  }
  return null
}

async function execute(
  tx: DbOrTx,
  ctx: ServiceContext,
  payload: BoqChangePayload,
  meta: Parameters<ApprovalPlugin<BoqChangePayload>['execute']>[3],
): Promise<BoqChangeResult> {
  switch (payload.kind) {
    case 'add':
      return { kind: 'add', ...(await applyAddItem(tx, ctx, payload, meta)) }
    case 'edit':
      return { kind: 'edit', ...(await applyUpdateItem(tx, ctx, payload, meta)) }
    case 'remove':
      return { kind: 'remove', ...(await applyRemoveItem(tx, ctx, payload, meta)) }
    case 'import':
      return { kind: 'import', ...(await applyCommit(tx, ctx, payload, meta)) }
    default:
      return { kind: 'undo', ...(await applyUndo(tx, ctx, payload, meta)) }
  }
}

export const boqChangePlugin: ApprovalPlugin<BoqChangePayload, BoqChangeResult> = {
  key: 'projects.boq.change',
  // Adding is Projects create; edits, removals and Undo also need edit, which each executor
  // checks again on the maker when the last approval lands.
  permission: { module: 'projects', action: 'create' },
  payload: boqChangePayload,
  subject: subjectOf,
  async describe(tx, ctx, payload) {
    const p = await loadProject(tx, ctx, payload.projectId)
    const change = await describeChange(tx, ctx, p, payload)
    const { total, original } = await budgetTotals(tx, ctx, p.id)
    const after = toMoneyString(new Decimal(total).plus(change.delta))
    return {
      entityId: p.entityId,
      // Approvers must cover the project too, not only its company (security H1).
      projectId: p.id,
      summary: {
        title: change.title,
        // The detail's link to the record reads as the project; the title names the change.
        recordLabel: p.name,
        recordLink: `/projects/${p.id}?tab=boq`,
        amount: { value: change.moved, currency: 'NGN', ngnValue: change.moved },
        changes: [
          ...change.changes,
          {
            field: `Budget (original ${naira(original)})`,
            before: naira(total),
            after: naira(after),
          },
        ],
        actionLabel: change.actionLabel,
        ...(change.note && { note: change.note }),
        // An import's approver opens its rows from here, read-only (boqImport.rows).
        ...((payload.kind === 'import' || payload.kind === 'undo') && {
          subjectRef: {
            kind: 'import_job' as const,
            change: payload.kind,
            jobId: payload.jobId,
            projectId: p.id,
          },
        }),
      },
    }
  },
  excluded: async () => [],
  execute,
  async appliesTo(tx, ctx, subject): Promise<Applies> {
    // The company is the project's, read here, never the caller's (security M4). Outside the
    // viewer's scope: NOT_FOUND, as every project id.
    const p = await subjectProject(tx, ctx, subject)
    if (!p) return { applies: false, entityId: null }
    return { applies: p.budgetBaselinedAt !== null, entityId: p.entityId, projectId: p.id }
  },
  async released(tx, organizationId, payload, ended) {
    if (payload.kind !== 'import') return
    // Staged again, with 24 fresh hours before the sweep may discard it.
    await tx
      .update(importJobs)
      .set({
        status: 'staged',
        approvalRequestId: null,
        // Kept so its maker sees why it's staged again (BoqImportJob.lastRequest).
        lastApprovalRequestId: ended.requestId,
        updatedAt: ended.at,
      })
      .where(
        and(
          eq(importJobs.organizationId, organizationId),
          eq(importJobs.id, payload.jobId),
          eq(importJobs.status, 'waiting'),
          eq(importJobs.approvalRequestId, ended.requestId),
        ),
      )
  },
}
