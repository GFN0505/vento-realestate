/**
 * The words every import kind shares (plan §9 import page; sales slice 5 §6): leaving, a job that
 * moved on, checking again. Each kind's own words spread these and add their own.
 */
export const FLOW_COPY = {
  dontImport: "Don't import",
  chooseAnother: 'Choose another file',
  cancelled: 'This import was cancelled. Choose the file again.',
  elsewhere: "This import isn't on this project. Choose the file to start one here.",
  couldNotLoad: "This import couldn't load. Check your connection and try again.",
  recheckTitle: 'Check the rows again?',
  recheckBody:
    'The fixes you made in the preview are lost, and the rows are checked again from the file.',
  recheck: 'Check rows again',
  leaveTitle: 'Leave this import?',
  /** Rows were sent: leaving discards them, and the fixes made to them. */
  leaveBody:
    "Nothing has been imported. Leaving discards the checked rows and your fixes, so you'd choose the file again to start over.",
  /** Only a file chosen: nothing was sent, and the file isn't kept. */
  leaveFileBody: "Nothing has been imported or sent. You'll need to choose the file again.",
  leave: 'Leave and discard',
  stay: 'Stay',
} as const

/** The five steps, as the board names them. */
export const IMPORT_STEP_LABELS = [
  { key: 'upload', label: 'Upload' },
  { key: 'map', label: 'Map columns' },
  { key: 'preview', label: 'Preview & fix' },
  { key: 'import', label: 'Import' },
  { key: 'summary', label: 'Summary' },
] as const

/** "612 rows", "1 row". */
export const rowsText = (n: number) => `${n.toLocaleString('en-NG')} ${n === 1 ? 'row' : 'rows'}`

/** "VG2-BoQ-rev3.xlsx · sheet “Bill of quantities” · 612 rows · 7 columns". */
export function fileLine(name: string, sheet: string, rowCount: number, columns: number): string {
  return [
    name,
    sheet && `sheet “${sheet}”`,
    rowsText(rowCount),
    `${columns} ${columns === 1 ? 'column' : 'columns'}`,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "This file has 6,200 rows. Import up to 5,000 at a time." */
export const tooManyRows = (n: number, max: number) =>
  `This file has ${n.toLocaleString('en-NG')} rows. Import up to ${max.toLocaleString('en-NG')} at a time.`
