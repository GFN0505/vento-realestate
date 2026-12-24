import { type Currency, moneyText } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'

/**
 * Import sales register's words (Sales slice 5 plan §6; ux-writing). The steps' shared words
 * (FLOW_COPY) join them on the page only: the history sheet and the Units pages read these
 * without the import steps' chunk.
 */
export const REGISTER_COPY = {
  title: 'Import sales register',
  uploadTitle: (projectName: string) => `Sales register for ${projectName}`,
  promise: 'One row per unit. Fill the buyer columns for units already sold.',
  drop: 'Drop an .xlsx or .csv file',
  choose: 'Choose your sales register',
  replace: 'Drop another file to replace it.',
  dropHint: 'First row should be headings. Up to 2,000 rows.',
  chooseFile: 'Choose file',
  template: 'Download template',
  reading: 'Reading the file…',
  privacy: 'Only the columns you match are sent. Leave out ID numbers and BVNs.',
  onlyErrors: 'Show only rows that need fixing',
  rounding:
    'Instalments follow Vento Real Estate’s schedule: each rounds up and the last is shorter, so one can differ from your sheet by up to ₦1. Totals match.',
  offline: "You're offline. Import when you're back online.",
  pickAgain: "Your file isn't kept after a reload. Choose it again to carry on.",
  notFound: "This import isn't on this project, or it was cancelled. Nothing was imported.",
  notFinished: "This import isn't finished. Nothing has been added yet.",
  hiddenName:
    'The file name has hidden characters. Rename the file without them, then choose it again.',
  noMessages: "Buyers won't be messaged. Automatic reminders stay off until finance turns them on.",
  pickProject: 'Choose the project whose sales register you’re importing.',
  undoTitle: 'Undo this import?',
  keepImport: 'Keep import',
  undoImport: 'Undo import',
  undone: 'Import undone',
  complete: 'Import complete',
  historyTitle: 'Import history',
  historyEmpty: 'No imports yet. Imported sales registers show here with Undo for 7 days.',
  historyError: "Import history couldn't load.",
  cancelImport: 'Cancel import',
  cancelTitle: 'Cancel this import?',
  cancelBody: 'The rows you checked and any fixes are discarded. Nothing was imported.',
  keepIt: 'Keep it',
} as const

const n = (count: number) => count.toLocaleString('en-NG')

/** "612 rows", "1 row". */
export const rowsText = (count: number) => `${n(count)} ${count === 1 ? 'row' : 'rows'}`
export const plural = (count: number, one: string, many: string) =>
  `${n(count)} ${count === 1 ? one : many}`

type Strip = {
  ready: number
  needsFix: number
  skipped: number
  buyers: { new: number; matched: number }
}

/** "238 rows · 226 ready · 12 need fixing · 159 new buyers · 12 already in Vento Real Estate". */
export function stripLine(c: Strip): string {
  const total = c.ready + c.needsFix + c.skipped
  return [
    rowsText(total),
    `${n(c.ready)} ready`,
    c.needsFix > 0 && `${n(c.needsFix)} need fixing`,
    c.skipped > 0 && `${n(c.skipped)} skipped`,
    c.buyers.new > 0 && plural(c.buyers.new, 'new buyer', 'new buyers'),
    c.buyers.matched > 0 && `${n(c.buyers.matched)} already in Vento Real Estate`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "₦40,000,000.00 · £120,000.00", or null with none. */
export function paidLine(paid: readonly { currency: Currency; amount: string }[]): string | null {
  return paid.length === 0 ? null : paid.map((p) => moneyText(p.amount, p.currency)).join(' · ')
}

/** "Undo is available until 21 Dec 2026. It removes exactly what this import added." */
export const undoUntilLine = (iso: string) =>
  `Undo is available until ${formatDate(iso)}. It removes exactly what this import added.`

/** The 7-day promise from today, before the import exists. */
export function undoFromToday(now = new Date()): string {
  return formatDate(new Date(now.getTime() + 7 * 86_400_000).toISOString())
}

type Added = {
  units: { new: number; existing: number }
  sales: number
  buyers: { new: number; matched: number }
  paid: readonly unknown[]
}

/**
 * The Undo confirm: "Removes the 238 units, 186 sales, 159 new buyers and paid to date this
 * import added. Buyers already in Vento Real Estate stay." Units it marked sold go back to
 * available.
 */
export function undoBody(s: Added): string {
  const parts = [
    s.units.new > 0 && `the ${plural(s.units.new, 'unit', 'units')}`,
    s.sales > 0 && plural(s.sales, 'sale', 'sales'),
    s.buyers.new > 0 && plural(s.buyers.new, 'new buyer', 'new buyers'),
    s.paid.length > 0 && 'paid to date',
  ].filter((p): p is string => Boolean(p))
  const what =
    parts.length === 0
      ? 'everything'
      : parts.length === 1
        ? parts[0]
        : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  const existing =
    s.units.existing > 0
      ? s.units.existing === 1
        ? ' The unit that was already in Vento Real Estate goes back to available.'
        : ` The ${n(s.units.existing)} units that were already in Vento Real Estate go back to available.`
      : ''
  const stay = s.buyers.matched > 0 ? ' Buyers already in Vento Real Estate stay.' : ''
  return `Removes ${what} this import added.${existing}${stay}`
}

/** "1 allocated before Vento Real Estate" / "12 allocated before Vento Real Estate" */
export const allocatedLine = (count: number) =>
  `${count.toLocaleString('en-NG')} allocated before Vento Real Estate`

/** The end of last month in Lagos: the usual paid-up-to date of a register. */
export function lastMonthEnd(today: string): string {
  const [y, m] = today.split('-').map(Number) as [number, number]
  const end = new Date(Date.UTC(y, m - 1, 0))
  return end.toISOString().slice(0, 10)
}

/** "1 row skipped, by you." / "3 rows skipped, by you." */
export const skippedLine = (count: number) => `${rowsText(count)} skipped, by you.`

/** "1 row still needs fixing." / "3 rows still need fixing." */
export const stillNeedFixing = (count: number) =>
  `${rowsText(count)} still ${count === 1 ? 'needs' : 'need'} fixing.`

/**
 * A register's sales started months ago, so their schedules have instalments due before today.
 * The check doesn't count them, so this says what happens without a number.
 */
export const OVERDUE_NOTE =
  'Sales whose instalments fell due before today will show as overdue for anything their paid to date doesn’t cover.'
