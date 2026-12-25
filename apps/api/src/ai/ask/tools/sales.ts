import {
  applicationsToReviewCountInput,
  hasPermission,
  listUnitsInput,
  type PermissionSet,
  SUBSCRIPTION_STATUS_LABELS,
  salesHomeInput,
} from '@vento/shared'
import { applicationsToReviewCount } from '@/modules/sales/applications/review-read'
import { salesHome } from '@/modules/sales/sales-home.service'
import { subscriptionStatusCounts } from '@/modules/sales/subscription-status-counts'
import { listUnits } from '@/modules/sales/units-read'
import { basisLine, money } from './format'
import { type ToolContext, withParts } from './parts'
import { narrow, searchOf, whereOf } from './scope'

// sales_figures (plan §7): Units' counts, Sales home's tiles with the subscription chips' counts
// (`subscriptionStatusCounts`) and the applications badge. Counts and values only: Sales home's
// queue (applicants, buyers) and every list row are dropped.

const canView = (p: PermissionSet) => hasPermission(p, 'sales', 'view')

type Narrowed = Awaited<ReturnType<typeof narrow>>

function narrowed(run: (ctx: ToolContext, n: Narrowed) => Promise<Record<string, unknown>>) {
  return async (ctx: ToolContext, input: { company: string; project: string }) => {
    const n = await narrow(ctx, input)
    return n.problem ?? run(ctx, n)
  }
}

function label(base: string, n: Narrowed): string {
  const where = whereOf(n)
  return where ? `${base} · ${where}` : base
}

async function unitCounts(ctx: ToolContext, n: Narrowed) {
  const list = await listUnits(
    ctx,
    listUnitsInput.parse({ entityId: n.company?.id, projectId: n.project?.id, pageSize: 1 }),
    ctx.today,
  )
  const c = list.counts
  return {
    units: c,
    basis: basisLine(c.total, 'unit', 'units', whereOf(n)),
    link: ctx.links.mint('units', { label: label('Units', n), search: searchOf(n) }),
  }
}

async function saleCounts(ctx: ToolContext, n: Narrowed) {
  const f = { entityId: n.company?.id, projectId: n.project?.id }
  const home = await salesHome(ctx, salesHomeInput.parse(f), ctx.today)
  const statuses = await subscriptionStatusCounts(ctx, f)
  const total = statuses.reduce((s, r) => s + r.count, 0)
  return {
    sold_this_month: {
      sales: home.soldThisMonth.count,
      value: money(home.soldThisMonth.value),
    },
    booked_this_year: money(home.booked.valueThisYear),
    offers_waiting: {
      total: home.offersWaiting.count,
      waiting_for_deposit: home.offersWaiting.forDeposit,
      deposit_paid_waiting_for_kyc: home.offersWaiting.forKyc,
      // Brick 1's eval miss (brick 2 spec point 6): the offers have their own page to link.
      link: ctx.links.mint('subscriptions', {
        label: label('Subscriptions · Offered', n),
        search: { ...searchOf(n), status: 'offered' },
      }),
    },
    units_available: { units: home.unitsAvailable.count, value: money(home.unitsAvailable.value) },
    sales_by_status: statuses.map((s) => ({
      status: SUBSCRIPTION_STATUS_LABELS[s.status],
      sales: s.count,
      contract_value: money(s.valueNgn),
    })),
    basis: basisLine(total, 'sale', 'sales', whereOf(n)),
    link: ctx.links.mint('subscriptions', {
      label: label('Subscriptions', n),
      search: searchOf(n),
    }),
  }
}

async function applications(ctx: ToolContext, n: Narrowed) {
  const r = await applicationsToReviewCount(
    ctx,
    applicationsToReviewCountInput.parse({ entityId: n.company?.id, projectId: n.project?.id }),
  )
  return {
    applications_to_review: r.count,
    basis: basisLine(r.count, 'application', 'applications', whereOf(n)),
    link: ctx.links.mint('applications', { label: 'Applications' }),
  }
}

export const salesFigures = withParts({
  name: 'sales_figures',
  description:
    'Sales figures, as Sales → Units, Sales → Subscriptions, Sales home and Applications show them.',
  fields: {
    project: 'A project name to narrow to, or "" for all the person can open.',
    company:
      'One of the organization’s companies to narrow to, or "" for all (never the organization’s own name).',
  },
  parts: {
    units: {
      says: 'units by status (available, reserved, sold, not released, blocked by the land, total)',
      feature: 'sales',
      can: canView,
      run: narrowed(unitCounts),
    },
    sales: {
      says: 'sold this month, booked this year, offers waiting, units available and their value, sales per status with contract value',
      feature: 'sales',
      can: canView,
      run: narrowed(saleCounts),
    },
    applications: {
      says: 'buyer applications waiting for review',
      feature: 'sales.applications',
      can: canView,
      run: narrowed(applications),
    },
  },
})
