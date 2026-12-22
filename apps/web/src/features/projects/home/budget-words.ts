import type { ProjectsHome } from '@vento/shared'
import { revisedFrom } from '../costs/costs-words'
import { naira } from '../costs/money-words'

type Item = NonNullable<NonNullable<ProjectsHome['executive']>['budget']>['items'][number]

export const BUDGET_PANEL_COPY = {
  title: 'Budget variance',
  viewAll: 'View all',
  empty: "No budgets yet. Add a project's BoQ to see its budget here.",
  goToProjects: 'Go to Projects',
  costsFromNone: 'Spending shows once purchase orders and deliveries are recorded.',
  loadError: "Budget variance couldn't load. Check your connection and try again.",
} as const

/** One project's line: "₦0 of ₦3,100,000,000 spent", the overrun, "Revised from …". */
export function budgetRow(item: Item) {
  return {
    spent: `${naira(item.spent)} of ${naira(item.budget)} spent`,
    over: item.overBy ? `${naira(item.overBy)} over` : null,
    revised: revisedFrom(item.budget, item.originalTotal),
    /** Geometry only: the bar's width, never money arithmetic. */
    width: Math.min(100, (Number(item.spent) / Math.max(1, Number(item.budget))) * 100),
  }
}
