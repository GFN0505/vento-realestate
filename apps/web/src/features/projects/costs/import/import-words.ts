import { formatDate } from '@/lib/format'
import { naira } from '../money-words'

/** Import BoQ's words (plan §9 import page; spec UI copy). */
export const IMPORT_COPY = {
  title: 'Import BoQ',
  promise: 'Nothing is saved until you press Import. You can undo an import for 7 days.',
  drop: 'Drop an .xlsx or .csv file',
  /** Phones and tablets: nothing to drop, so the pick is the whole job. */
  choose: "Choose the QS's Excel file",
  replace: 'Drop another file to replace it.',
  dropHint: 'First row should be headings. Up to 5,000 rows.',
  chooseFile: 'Choose file',
  template: 'Download template',
  reading: 'Reading the file…',
  dontImport: "Don't import",
  onlyErrors: 'Show only rows that need fixing',
  offline: "You're offline. Import when you're back online.",
  pickAgain: "Your file isn't kept after a reload. Choose it again to carry on.",
  cancelled: 'This import was cancelled. Choose the file again.',
  elsewhere: "This import isn't on this project. Choose the file to start one here.",
  notFound: "This import isn't on this project, or it was cancelled. Nothing was imported.",
  notFinished: "This import isn't finished. Nothing has been added to the BoQ yet.",
  /** Step 4 on a kept budget: "Send 3 items for approval". */
  sendTitle: (items: string) => `Send ${items} for approval`,
  addedOnceApproved:
    "They're added to the BoQ once the request is approved. Phase budgets and progress weights update then.",
  /** Import history's chip for an import not yet imported or sent for approval. */
  notFinishedChip: 'Not finished',
  notAllowed: 'You need permission to add BoQ items. Ask an owner or admin.',
  hiddenName:
    'The file name has hidden characters. Rename the file without them, then choose it again.',
  recheckTitle: 'Check the rows again?',
  recheckBody:
    'The fixes you made in the preview are lost, and the rows are checked again from the file.',
  recheck: 'Check rows again',
  leaveTitle: 'Leave this import?',
  /** Rows were sent: leaving discards them, and the fixes made to them. */
  leaveBody: 'Nothing has been imported. The rows you checked, and any fixes, are discarded.',
  /** Only a file chosen: nothing was sent, and the file isn't kept. */
  leaveFileBody: "Nothing has been imported or sent. You'll need to choose the file again.",
  cancelTitle: 'Cancel this import?',
  cancelBody: 'The rows you fixed are discarded. Nothing was added to the BoQ.',
  cancelImport: 'Cancel import',
  keepWaiting: 'Keep it',

  leave: 'Leave and discard',
  stay: 'Stay',
  undoTitle: 'Undo this import?',
  keepImport: 'Keep import',
  undone: 'Import undone',
} as const

/** A waiting import's rows, read-only, from its approval request (decision 0038). */
export const REVIEW_COPY = {
  back: 'Back to the request',
  title: 'Rows waiting for approval',
  line: "Every row of the file as it will be imported. Nothing is added to the BoQ until it's approved.",
  notWaiting:
    "This import isn't waiting for approval any more, so its rows aren't shown here. The request says what happened.",
} as const

export const steps = [
  { key: 'upload', label: 'Upload' },
  { key: 'map', label: 'Map columns' },
  { key: 'preview', label: 'Preview & fix' },
  { key: 'import', label: 'Import' },
  { key: 'summary', label: 'Summary' },
] as const

const items = (n: number) => `${n.toLocaleString('en-NG')} ${n === 1 ? 'item' : 'items'}`
const rows = (n: number) => `${n.toLocaleString('en-NG')} ${n === 1 ? 'row' : 'rows'}`

export { items as itemsText, rows as rowsText }

const itemsTextOf = items

/** "VG2-BoQ-rev3.xlsx · sheet “Bill of quantities” · 612 rows · 7 columns". */
export function fileLine(name: string, sheet: string, rowCount: number, columns: number): string {
  return [
    name,
    sheet && `sheet “${sheet}”`,
    rows(rowCount),
    `${columns} ${columns === 1 ? 'column' : 'columns'}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "This file has 6,200 rows. Import up to 5,000 at a time." */
export const tooManyRows = (n: number, max: number) =>
  `This file has ${n.toLocaleString('en-NG')} rows. Import up to ${max.toLocaleString('en-NG')} at a time.`

/**
 * "609 ready · 3 need fixing · 2 headings · 4 subtotals skipped · 2 rows skipped". The server's
 * counts as they are: `skipped` is rows a person skipped, apart from headings and subtotals.
 */
export function countsLine(c: {
  ready: number
  needsFix: number
  headings: number
  subtotals: number
  skipped: number
}): string {
  return [
    `${c.ready.toLocaleString('en-NG')} ready`,
    c.needsFix > 0 && `${c.needsFix.toLocaleString('en-NG')} need fixing`,
    c.headings > 0 && `${c.headings} ${c.headings === 1 ? 'heading' : 'headings'}`,
    c.subtotals > 0 && `${c.subtotals} ${c.subtotals === 1 ? 'subtotal' : 'subtotals'} skipped`,
    c.skipped > 0 && `${rows(c.skipped)} skipped`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/**
 * "File total ₦3,100,000,012.40 · Imported total ₦3,099,000,000.00 · 1 row still needs fixing".
 * When the two differ, why: rows still to fix, then rows skipped (the rest is rounding).
 */
export function totalsLine(c: {
  fileTotal: string
  total: string
  needsFix: number
  skipped: number
}): string {
  const line = `File total ${naira(c.fileTotal)} · Imported total ${naira(c.total)}`
  if (c.fileTotal === c.total) return line
  const why =
    c.needsFix > 0
      ? `${rows(c.needsFix)} still ${c.needsFix === 1 ? 'needs' : 'need'} fixing`
      : c.skipped > 0
        ? `${rows(c.skipped)} skipped`
        : 'rates rounded to the kobo'
  return `${line} · ${why}`
}

/** "Undo is available until 8 Dec 2026." */
export const undoUntilLine = (iso: string) =>
  `Undo is available until ${formatDate(iso)}. It removes exactly what this import added.`

/** The 7-day promise from today, before the import exists. */
export function undoFromToday(now = new Date()): string {
  const until = new Date(now.getTime() + 7 * 86_400_000)
  return formatDate(until.toISOString())
}

/** "Removes the 612 items it added. Items added by hand since are kept." (+ edited since). */
export function undoBody(items: number, editedSince: number): string {
  const edited =
    editedSince > 0
      ? ` ${editedSince} of them ${editedSince === 1 ? 'was' : 'were'} changed since; ${editedSince === 1 ? 'it goes' : 'they go'} too.`
      : ''
  return `Removes the ${itemsTextOf(items)} it added.${edited} Items added by hand since are kept.`
}

/** "These 3 items will be added to the 40 already in the BoQ (₦420,000,000.00)." */
export function addedToLine(adding: number, already: number, total: string): string {
  const these = adding === 1 ? 'This item' : `These ${adding.toLocaleString('en-NG')} items`
  return `${these} will be added to the ${already.toLocaleString('en-NG')} already in the BoQ (${naira(total)}).`
}
