import {
  type ApprovalChange,
  auditDateText,
  PRICE_CHARGE_DUE_LABELS,
  type PriceCharge,
  percentText,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { Applies, ApprovalPlugin } from '@/approvals/plugin'
import type { DbOrTx } from '@/db/client'
import { priceLists } from '@/db/schema'
import { formatNaira } from '@/lib/format'
import { loadProject } from '@/modules/projects/project-access'
import {
  applyPriceListApproval,
  type PriceListApplied,
  type PriceListApprovePayload,
  priceListApprovePayload,
} from './price-list-approve'
import { priceListDetail } from './price-lists-read'
import { PRICE_LIST_SUBJECT, projectIdOf } from './sales-access'

// "Change a price list" (sales.price_list.approve, plan §6): Finance approves by default, any
// amount, all companies. Approvers need Sales approve and access to the list's company and
// project (the engine, from the request's company and project); whoever drafted or changed the
// list doesn't approve it (excluded), nor does the maker (the engine).

const AUTHOR_REASON = 'Drafted or changed these prices'

/** The list's drafter and everyone who changed the draft, from the list and its audit trail. */
async function listAuthors(
  tx: DbOrTx,
  organizationId: string,
  listId: string,
): Promise<{ userId: string; reason: string }[]> {
  const { rows } = await tx.execute<{ user_id: string }>(sql`
    select l.created_by_user_id as user_id from price_lists l
    where l.organization_id = ${organizationId} and l.id = ${listId}
    union
    select e.actor_user_id from audit_events e
    where e.organization_id = ${organizationId} and e.target_type = ${PRICE_LIST_SUBJECT}
      and e.target_id = ${listId} and e.action = 'sales.price_list.updated'
      and e.actor_user_id is not null`)
  return rows.map((r) => ({ userId: r.user_id, reason: AUTHOR_REASON }))
}

/** "Legal fee · 5% · with the deposit", "Survey plan · ₦1,500,000 · with the last instalment". */
export function chargeWords(c: Pick<PriceCharge, 'name' | 'basis' | 'amount' | 'percent' | 'due'>) {
  const value =
    c.basis === 'percent' ? percentText(c.percent ?? '0') : formatNaira(c.amount ?? '0.00')
  return `${c.name} · ${value} · ${PRICE_CHARGE_DUE_LABELS[c.due]}`
}

export const priceListApprovePlugin: ApprovalPlugin<PriceListApprovePayload, PriceListApplied> = {
  key: 'sales.price_list.approve',
  // Sending a list is Sales edit; checked on the maker again when the last approval lands.
  permission: { module: 'sales', action: 'edit' },
  payload: priceListApprovePayload,
  subject: (p) => ({ type: PRICE_LIST_SUBJECT, id: p.priceListId }),
  async describe(tx, ctx, payload) {
    const p = await loadProject(tx, ctx, payload.projectId)
    const l = await priceListDetail({ ...ctx, db: tx }, payload.priceListId)
    const typeLines: ApprovalChange[] = l.prices.flatMap((row) => {
      if (!row.price) return []
      const now = formatNaira(row.price)
      const was = row.currentPrice
      const after =
        was && row.changePercent && row.changePercent !== 'new'
          ? `${formatNaira(was)} → ${now} · ${row.changePercent}`
          : `${now} · new`
      return [{ field: row.type.name, before: null, after }]
    })
    const unitLines: ApprovalChange[] = l.unitPrices.map((u) => ({
      field: `Unit ${u.unit.number}`,
      before: null,
      after: formatNaira(u.price),
    }))
    const chargeLines: ApprovalChange[] = l.charges.map((c) => ({
      field: 'Charge',
      before: null,
      after: chargeWords(c),
    }))
    const missing: ApprovalChange[] = l.missingTypes.map((t) => ({
      field: t.name,
      before: null,
      after: 'No price',
    }))
    const n = l.repricesAvailable
    return {
      entityId: p.entityId,
      projectId: p.id,
      summary: {
        title: `${l.name} · ${p.name}`,
        recordLabel: l.name,
        recordLink: `/sales/price-lists?project=${p.id}&list=${l.id}`,
        amount: null,
        changes: [
          { field: 'Project', before: null, after: `${p.name} · ${p.entityName}` },
          { field: 'Effective from', before: null, after: auditDateText(l.effectiveFrom) },
          ...typeLines,
          ...missing,
          ...unitLines,
          ...chargeLines,
          {
            field: 'Available units',
            before: null,
            after: `Reprices ${n === 1 ? '1 available unit' : `${n} available units`}`,
          },
        ],
        note: l.note ?? null,
      },
    }
  },
  // Separation (as POs): whoever drafted or changed the list doesn't approve it, even when
  // someone else sends it. The engine keeps the sender out itself.
  excluded: (tx, ctx, payload) => listAuthors(tx, ctx.organizationId, payload.priceListId),
  execute: (tx, ctx, payload, meta) => applyPriceListApproval(tx, ctx, payload, meta),
  async appliesTo(tx, ctx, subject): Promise<Applies> {
    // The company and project are the list's (or the project's, for a list not drafted yet),
    // read here, never the caller's (security M4). Outside scope: NOT_FOUND.
    if (subject.type === PRICE_LIST_SUBJECT) {
      const p = await loadProject(tx, ctx, await projectIdOf(tx, ctx, priceLists, subject.id))
      return { applies: true, entityId: p.entityId, projectId: p.id }
    }
    if (subject.type === 'project') {
      const p = await loadProject(tx, ctx, subject.id)
      return { applies: true, entityId: p.entityId, projectId: p.id }
    }
    return { applies: false, entityId: null }
  },
}
