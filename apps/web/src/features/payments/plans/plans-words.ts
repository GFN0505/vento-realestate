import {
  type PlanTemplateRow,
  planPercentText,
  priceChangeWords,
  templateProjectsText,
} from '@vento/shared'

/** Settings → Payment plans' words (payments spec *UI copy*; ux-writing). */
export const PLANS_COPY = {
  title: 'Payment plans',
  description:
    'Sales picks one of these for each subscription. Changing a plan never changes existing subscriptions.',
  newPlan: 'New plan',
  live: 'Live',
  retired: 'Retired',
  columns: ['Plan', 'Deposit', 'Months', 'Price change', 'Projects', 'In use'] as const,
  default: 'Default',
  empty: 'No payment plans yet. A plan sets the deposit and how many months a buyer has to pay.',
  emptyRetired: 'No retired plans. A plan you retire stays on the subscriptions that used it.',
  loadFailed: "Payment plans couldn't load. Check your connection and try again.",
  readOnly: 'Only owners and admins change the plans below.',
  // The sheet.
  name: 'Name',
  deposit: 'Deposit at least',
  months: 'Months, up to',
  priceChange: 'Price change',
  priceChangeHint: 'Use a minus for a discount, like -5 for 5% off.',
  projects: 'Projects',
  allProjects: 'All projects',
  chosenProjects: 'Chosen projects',
  isDefault: 'Use as default',
  isDefaultHint: 'The plan step picks it first when a project offers it.',
  outrightHint: '0 months and a 100% deposit makes an outright plan.',
  save: 'Save plan',
  create: 'Create plan',
  edit: 'Edit',
  makeDefault: 'Make default',
  retire: 'Retire',
  restore: 'Restore',
  delete: 'Delete',
  discardTitle: 'Discard this plan?',
  // Toasts.
  saved: (name: string) => `${name} saved. New subscriptions use it; existing ones don't change.`,
  created: (name: string) => `${name} created`,
  retiredToast: (name: string) => `${name} retired`,
  restored: (name: string) => `${name} restored`,
  deleted: (name: string) => `${name} deleted`,
  defaultSet: (name: string) => `${name} is the default plan`,
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteBody: 'No subscription has used it, so it goes for good.',
  /** The list shows at most 100 plans per chip. */
  capped: (shown: number, total: number) =>
    `Showing the first ${shown} of ${total} plans. Delete unused ones to see the rest.`,
  noProjects: 'No projects yet. Choose All projects, or add a project first.',
} as const

/** "30%", "12.5%". */
export const depositText = (t: Pick<PlanTemplateRow, 'depositMinPercent'>) =>
  planPercentText(t.depositMinPercent)

/** "Outright", "1 month", "Up to 24 months". */
export function monthsText(t: Pick<PlanTemplateRow, 'maxMonths'>): string {
  if (t.maxMonths === 0) return 'Outright'
  return t.maxMonths === 1 ? '1 month' : `Up to ${t.maxMonths} months`
}

/** "+12%", "5% off", or "No price change". */
export const changeText = (t: Pick<PlanTemplateRow, 'priceChangePercent'>) =>
  priceChangeWords(t.priceChangePercent) ?? 'No price change'

export const projectsText = templateProjectsText

/** "In use · 33" on cards, "33" in the table. */
export const inUseText = (n: number) => (n === 0 ? 'Not used yet' : `In use · ${n}`)
