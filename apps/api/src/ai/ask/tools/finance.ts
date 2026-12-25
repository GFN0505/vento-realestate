import { financeOverviewInput, hasPermission, type PermissionSet } from '@vento/shared'
import { financeOverview } from '@/modules/finance/overview.service'
import { basisLine, money, nairaFigure, perCurrency } from './format'
import { type ToolContext, withParts } from './parts'
import { findCompany } from './scope'

// finance_figures (plan §7, settled 4): the Finance overview's own tiles. Brick 1 has Owed to you
// and Collected (this month vs last); Cash, You owe and Taxes due next aren't built yet, and the
// prompt says so. Company names only.

const financeView = (p: PermissionSet) => hasPermission(p, 'finance', 'view')

async function overviewFor(ctx: ToolContext, company: string) {
  const found = await findCompany(ctx, company)
  if (found.problem) return { problem: found.problem, overview: null, company: null }
  const overview = await financeOverview(
    ctx,
    financeOverviewInput.parse({ entityId: found.found?.id }),
    ctx.today,
  )
  return { problem: null, overview, company: found.found }
}

function overviewLink(ctx: ToolContext, entityId: string | undefined) {
  return ctx.links.mint('finance_overview', {
    label: 'Finance overview',
    search: entityId ? { entity: entityId } : {},
  })
}

export const financeFigures = withParts({
  name: 'finance_figures',
  description:
    'The Finance overview: what buyers owe now and money collected this month against last month. Cash, what you owe and taxes are not in Vento Real Estate yet.',
  fields: {
    company:
      'One of the organization’s companies to narrow to, or "" for all (never the organization’s own name).',
  },
  parts: {
    owed_to_you: {
      says: 'owed to you: overdue plus due this week, per currency, per company, buyers late',
      feature: 'finance',
      can: financeView,
      async run(ctx, input) {
        const { problem, overview, company } = await overviewFor(ctx, input.company)
        if (problem) return problem
        const o = overview?.owed
        if (!o) return { owed: null }
        return {
          owed: nairaFigure(o.amountNgnApprox, o.approximate),
          per_currency: perCurrency(o.byCurrency),
          overdue: nairaFigure(o.overdue.amountNgnApprox, o.overdue.approximate),
          due_this_week: nairaFigure(o.dueSoon.amountNgnApprox, o.dueSoon.approximate),
          buyers_late: o.buyersLate,
          oldest_overdue_band: o.oldestBucket,
          by_company: o.byEntity.map((e) => ({
            company: e.name,
            owed: nairaFigure(e.amountNgnApprox, e.approximate),
          })),
          basis: basisLine(
            o.byCurrency.reduce((s, c) => s + c.sales, 0),
            'sale',
            'sales',
            company?.name,
          ),
          link: overviewLink(ctx, company?.id),
        }
      },
    },
    this_month_vs_last: {
      says: 'collected this month to today against the whole of last month, per company',
      feature: 'finance',
      can: financeView,
      async run(ctx, input) {
        const { problem, overview, company } = await overviewFor(ctx, input.company)
        if (problem) return problem
        const c = overview?.collected
        if (!c) return { collected: null }
        return {
          this_month: { collected: money(c.thisMonth.amountNgn), receipts: c.thisMonth.count },
          last_month: { collected: money(c.lastMonth.amountNgn), receipts: c.lastMonth.count },
          this_month_by_company: c.byEntity.map((e) => ({
            company: e.name,
            collected: money(e.amountNgn),
            receipts: e.count,
          })),
          basis: basisLine(c.thisMonth.count, 'receipt', 'receipts', company?.name),
          link: overviewLink(ctx, company?.id),
        }
      },
    },
  },
})
