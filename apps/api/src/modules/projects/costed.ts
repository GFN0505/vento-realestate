import { type SQL, sql } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { conflict, isForeignKeyViolation } from '@/lib/errors'

// What purchasing holds on the plan and the BoQ (plan §2 *Invariants*, §5 *Existing procedures
// that change*): a BoQ item named by any PO line or request line stays (risk 4: even on a
// cancelled PO), so does a phase with PO lines, and a project with POs stays in its company and
// can't be archived while one is open or waiting. Each is pre-checked here; the restrict keys
// are the backstop.

const COSTED_KEYS = ['purchase_order_lines_boq_item_fk', 'material_request_lines_boq_item_fk']

/** The first PO (or request) that names this item, by number. */
async function itemHolder(tx: DbOrTx, org: string, itemId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ reference: string }>(sql`
    (select po.reference from purchase_order_lines l
      join purchase_orders po on po.organization_id = l.organization_id
        and po.id = l.purchase_order_id
      where l.organization_id = ${org} and l.boq_item_id = ${itemId}
      order by po.reference limit 1)
    union all
    (select r.reference from material_request_lines rl
      join material_requests r on r.organization_id = rl.organization_id and r.id = rl.request_id
      where rl.organization_id = ${org} and rl.boq_item_id = ${itemId}
      order by r.reference limit 1)
    limit 1`)
  return rows[0]?.reference ?? null
}

function itemCosted(reference: string | null) {
  return conflict(
    'item_costed',
    reference
      ? `${reference} uses this item, so it stays. Change its quantity instead.`
      : 'A purchase order uses this item, so it stays. Change its quantity instead.',
  )
}

/** CONFLICT `item_costed` when a PO line or request line names the item (remove, phase move). */
export async function assertItemNotCosted(tx: DbOrTx, org: string, itemId: string): Promise<void> {
  const reference = await itemHolder(tx, org, itemId)
  if (reference) throw itemCosted(reference)
}

/** The restrict key refused the delete (a PO line arrived after the pre-check). */
export function itemCostedRace(error: unknown): never {
  throw COSTED_KEYS.some((k) => isForeignKeyViolation(error, k)) ? itemCosted(null) : error
}

/** CONFLICT `import_costed` when a PO or request line names any of the import's items. */
export async function assertImportNotCosted(tx: DbOrTx, org: string, jobId: string): Promise<void> {
  const { rows } = await tx.execute<{ reference: string }>(sql`
    select coalesce(
      (select po.reference from boq_items b
        join purchase_order_lines l on l.organization_id = b.organization_id and l.boq_item_id = b.id
        join purchase_orders po on po.organization_id = l.organization_id
          and po.id = l.purchase_order_id
        where b.organization_id = ${org} and b.import_job_id = ${jobId}
        order by po.reference limit 1),
      (select r.reference from boq_items b
        join material_request_lines rl on rl.organization_id = b.organization_id
          and rl.boq_item_id = b.id
        join material_requests r on r.organization_id = rl.organization_id and r.id = rl.request_id
        where b.organization_id = ${org} and b.import_job_id = ${jobId}
        order by r.reference limit 1)) as reference`)
  const reference = rows[0]?.reference
  if (reference) throw importCosted(reference)
}

function importCosted(reference: string | null) {
  return conflict(
    'import_costed',
    reference
      ? `${reference} uses items from this import, so it can't be undone. Change those items instead.`
      : "Purchase orders use items from this import, so it can't be undone.",
  )
}

/** The restrict key refused Undo's delete. */
export function importCostedRace(error: unknown): never {
  throw COSTED_KEYS.some((k) => isForeignKeyViolation(error, k)) ? importCosted(null) : error
}

/** Phases (of these) that PO lines are in. */
export async function phasesWithPos(
  tx: DbOrTx,
  org: string,
  phaseIds: readonly string[],
): Promise<Set<string>> {
  if (phaseIds.length === 0) return new Set()
  const { rows } = await tx.execute<{ phase_id: string }>(sql`
    select distinct l.phase_id from purchase_order_lines l
    where l.organization_id = ${org} and l.phase_id in (${sql.join(
      phaseIds.map((id) => sql`${id}::uuid`),
      sql`, `,
    )})`)
  return new Set(rows.map((r) => r.phase_id))
}

/**
 * An open or waiting PO on the project (approved, partly received, or a draft waiting for
 * approval), by number: archiving refuses it (`po_open`).
 */
export function openPoOn(tx: DbOrTx, org: string, projectId: string): Promise<string | null> {
  return firstOpenPo(tx, org, sql`po.project_id = ${projectId}`)
}

/**
 * An open or waiting PO of the company (risk 8): archiving it would freeze the PO's project, so
 * receiving and closing it would stop.
 */
export function openPoInCompany(tx: DbOrTx, org: string, entityId: string): Promise<string | null> {
  return firstOpenPo(tx, org, sql`po.entity_id = ${entityId}`)
}

async function firstOpenPo(tx: DbOrTx, org: string, where: SQL): Promise<string | null> {
  const { rows } = await tx.execute<{ reference: string }>(sql`
    select po.reference from purchase_orders po
    where po.organization_id = ${org} and ${where}
      and (po.status in ('approved', 'partially_received') or (po.status = 'draft'
        and exists (select 1 from approval_requests ar where ar.organization_id = po.organization_id
          and ar.action_key = 'projects.po.approve' and ar.subject_type = 'purchase_order'
          and ar.subject_id = po.id and ar.status = 'pending')))
    order by po.reference limit 1`)
  return rows[0]?.reference ?? null
}

/** Whether any PO (any status) is on the project: it then stays in its company. */
export async function hasPos(tx: DbOrTx, org: string, projectId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ any: boolean }>(sql`
    select exists (select 1 from purchase_orders po
      where po.organization_id = ${org} and po.project_id = ${projectId}) as any`)
  return rows[0]?.any ?? false
}

export const PROJECT_HAS_POS = 'Projects with purchase orders stay in their company.'

export function projectHasPos() {
  return conflict('project_has_pos', PROJECT_HAS_POS)
}

/** The PO's FK on (project, company) refused the move. */
export function projectHasPosRace(error: unknown): never {
  throw isForeignKeyViolation(error, 'purchase_orders_project_fk') ? projectHasPos() : error
}
