import {
  addDays,
  billDueWords,
  Decimal,
  monthKeyOf,
  type NigerianState,
  remitWhtRowLabel,
  type TaxesDueTile,
  toMoneyString,
  type WhtDueRow,
  whtAuthorityLabel,
} from '@vento/shared'
import { and, asc, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import { entityScope } from '@/access/entity-scope'
import { booksSettings, entities } from '@/db/schema'
import { dueDates, dueReader } from '@/platform/wht-due'
import { inCompanies } from '../bills/scope'
import { leftPeriods } from './periods'
import { remittanceLive } from './scope'

// What is due to the authorities (Finance slice 10 plan §5): every period with WHT left now, over
// the member's companies (and ?entity=), each with its due date from the rule. The overview's
// Taxes due next and Finance Home's WHT to remit read it. Worked out from payments and remittance
// items by the Taxes page's own sums, never stored. Company data (decision 0073): a member
// limited to projects has neither.

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'features'>

/** Home lists what is due within this many days of the Lagos today (as Bills to pay). */
const HOME_WITHIN_DAYS = 7
/** Months per company read back; WHT left older than ten years is past any return. */
const MONTHS_CAP = 120

export type DuePeriod = {
  entityId: string
  companyName: string
  /** "2026-12". */
  month: string
  authority: 'nrs' | 'state'
  state: NigerianState | null
  authorityLabel: string
  left: Decimal
  dueOn: string | null
}

/** Taxes due next and Home's rows need Taxes and the ledger, and are company data. */
export const taxesDueAvailable = (ctx: Pick<Ctx, 'features' | 'member'>): boolean =>
  ctx.features.has('finance') &&
  ctx.features.has('finance.ledger') &&
  ctx.features.has('finance.tax') &&
  ctx.member.projectIds === null

/** The live companies in scope (and ?entity=) whose books have started: WHT posts to them. */
async function companiesOf(ctx: Ctx, entityId: string | undefined) {
  return ctx.db
    .select({ id: entities.id, name: entities.name })
    .from(entities)
    .innerJoin(
      booksSettings,
      and(
        eq(booksSettings.organizationId, entities.organizationId),
        eq(booksSettings.entityId, entities.id),
        isNotNull(booksSettings.startedAt),
      ),
    )
    .where(
      and(
        eq(entities.organizationId, ctx.organizationId),
        isNull(entities.archivedAt),
        entityScope(ctx.member, entities.id),
        entityId ? eq(entities.id, entityId) : undefined,
      ),
    )
    .orderBy(asc(entities.name), asc(entities.id))
}

/** Every period with WHT left in scope, each with its due date (null: no rule). */
export async function duePeriods(
  ctx: Ctx,
  entityId: string | undefined,
): Promise<DuePeriod[] | null> {
  const companies = await companiesOf(ctx, entityId)
  if (companies.length === 0) return null
  const rows = await leftPeriods(ctx.db, ctx.organizationId, companies, null, MONTHS_CAP)
  const live = rows.filter((r) => new Decimal(r.left).gt(0))
  const dates = await dueDates(dueReader(ctx.db), live)
  const names = new Map(companies.map((c) => [c.id, c.name]))
  const out: DuePeriod[] = []
  for (const r of live) {
    const left = new Decimal(r.left)
    out.push({
      entityId: r.entity_id,
      companyName: names.get(r.entity_id) ?? '',
      month: monthKeyOf(r.month),
      authority: r.authority,
      state: r.authority_state,
      authorityLabel: whtAuthorityLabel(r.authority, r.authority_state),
      left,
      dueOn: dates.get(`${r.authority}:${r.month}`)?.dueOn ?? null,
    })
  }
  return out
}

const isOverdue = (p: DuePeriod, today: string) => p.dueOn !== null && p.dueOn < today

/** Overdue first, then by due date (no date last), then the most left. */
function byUrgency(today: string) {
  return (a: DuePeriod, b: DuePeriod) =>
    Number(isOverdue(b, today)) - Number(isOverdue(a, today)) ||
    (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31') ||
    b.left.comparedTo(a.left) ||
    a.companyName.localeCompare(b.companyName)
}

async function lastRemittedOn(ctx: Ctx, entityId: string | undefined) {
  const result = await ctx.db.execute<{ on: string | null }>(sql`
    select max(r.paid_on)::text as on from wht_remittances r
    where r.organization_id = ${ctx.organizationId} and ${remittanceLive('r')}
      and ${inCompanies(ctx.member, sql`r.entity_id`)}
      ${entityId ? sql`and r.entity_id = ${entityId}` : sql``}`)
  return result.rows[0]?.on ?? null
}

/** The overview's Taxes due next; left out while no company in scope has started its books. */
export async function readTaxesDue(
  ctx: Ctx,
  input: { entityId?: string },
  today: string,
): Promise<TaxesDueTile | undefined> {
  const found = await duePeriods(ctx, input.entityId)
  if (found === null) return undefined
  const periods = found.sort(byUrgency(today))
  const [next] = periods
  const total = periods.reduce((t, p) => t.plus(p.left), new Decimal(0))
  const overdue = periods.filter((p) => isOverdue(p, today))
  const perCompany = new Map<string, { name: string; left: Decimal; nextDueOn: string | null }>()
  for (const p of input.entityId ? [] : periods) {
    const c = perCompany.get(p.entityId) ?? {
      name: p.companyName,
      left: new Decimal(0),
      nextDueOn: null,
    }
    c.left = c.left.plus(p.left)
    if (p.dueOn && (c.nextDueOn === null || p.dueOn < c.nextDueOn)) c.nextDueOn = p.dueOn
    perCompany.set(p.entityId, c)
  }
  return {
    next: next
      ? {
          entityId: next.entityId,
          month: next.month,
          authority: next.authority,
          state: next.state,
          authorityLabel: next.authorityLabel,
          amountNgn: toMoneyString(next.left),
          dueOn: next.dueOn,
          overdue: isOverdue(next, today),
        }
      : null,
    overdueNgn: toMoneyString(overdue.reduce((t, p) => t.plus(p.left), new Decimal(0))),
    overdueCount: overdue.length,
    moreNgn: toMoneyString(next ? total.minus(next.left) : total),
    lastRemittedOn: await lastRemittedOn(ctx, input.entityId),
    perCompany: [...perCompany]
      .sort(([, a], [, b]) => b.left.comparedTo(a.left) || a.name.localeCompare(b.name))
      .map(([entityId, c]) => ({
        entityId,
        name: c.name,
        leftNgn: toMoneyString(c.left),
        nextDueOn: c.nextDueOn,
      })),
  }
}

/** Finance Home's WHT to remit: due within 7 days or overdue, by due date then amount. */
export async function whtDue(
  ctx: Ctx,
  input: { entityId?: string },
  today: string,
  limit: number,
): Promise<{ rows: WhtDueRow[]; total: number }> {
  const until = addDays(today, HOME_WITHIN_DAYS)
  const due = ((await duePeriods(ctx, input.entityId)) ?? [])
    .filter((p): p is DuePeriod & { dueOn: string } => p.dueOn !== null && p.dueOn <= until)
    .sort(
      (a, b) =>
        a.dueOn.localeCompare(b.dueOn) ||
        b.left.comparedTo(a.left) ||
        a.companyName.localeCompare(b.companyName),
    )
  return {
    total: due.length,
    rows: due.slice(0, limit).map((p) => ({
      key: { entityId: p.entityId, month: p.month, authority: p.authority, state: p.state },
      label: remitWhtRowLabel(`${p.month}-01`, toMoneyString(p.left), p.authorityLabel),
      companyName: p.companyName,
      amount: toMoneyString(p.left),
      dueOn: p.dueOn,
      dueWords: billDueWords(p.dueOn, today),
      overdue: p.dueOn < today,
    })),
  }
}
