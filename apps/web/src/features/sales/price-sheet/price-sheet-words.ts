import { PRICE_SHEET_WORDS, type PriceSheetView } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'

/** The price sheet sheet's words (Sales spec *UI copy*, Price sheet (staff) and toasts). */
export const PRICE_SHEET_COPY = {
  button: 'Price sheet',
  title: 'Availability and price sheet',
  share: 'Share',
  download: 'Download PDF',
  making: 'Making the PDF…',
  pdfFailed: PRICE_SHEET_WORDS.pdfFailed,
  noneAvailable: PRICE_SHEET_WORDS.noneAvailableStaff,
  noList: PRICE_SHEET_WORDS.noListStaff,
  loadFailed: "The price sheet couldn't load. Check your connection and try again.",
  preview: 'Preview',
  previewFailed: "The preview couldn't load.",
  pickProject: 'Pick a project to make its price sheet.',
  project: 'Project',
  needsParcel: 'Nothing is for sale until land is linked to this project.',
  nudge: 'Add your logo, colours and contact details in Branding.',
  goToBranding: 'Go to Branding',
  // The share link.
  linkTitle: 'Share link',
  linkExplainer:
    'Anyone with the link sees available units, prices and payment plans. Nothing about buyers.',
  createLink: 'Create link',
  copyLink: 'Copy link',
  shareLink: 'Share link',
  turnOff: 'Turn off link',
  linkCreated: 'Link created. Anyone with it sees available units and prices.',
  linkCopied: 'Link copied',
  linkOff: 'Link turned off',
  linkRestored: 'Link is on again',
  linkCreatedBy: (name: string, iso: string) => `Created by ${name} on ${formatDate(iso)}`,
  linkUnreadable: "This link can't be shown again. Turn it off and create a new one.",
  linkManagedBy: 'Only sales staff can share price links. Ask your organization owner.',
  copyFailed: "The link couldn't be copied. Select it and copy it yourself.",
  // The combined sheet.
  combinedTitle: (company: string) => `All projects in ${company}`,
  combinedExplainer: 'One PDF with a table per project, for buyers weighing your projects.',
  combinedDownload: 'Download combined PDF',
  combinedShare: 'Share combined PDF',
  combinedFew: 'A combined sheet needs at least two projects with prices.',
  combinedLoading: 'Checking projects…',
} as const

/** "Victoria Gardens Phase 2 · 18 of 60 units available · prices as at 8 Dec 2026, 14:05". */
export function sheetSubtitle(
  view: Pick<PriceSheetView, 'project' | 'available' | 'total' | 'asAt'>,
) {
  // Staff see the whole: "0 of 60 units" says the project isn't empty, it's taken.
  const units = `${view.available} of ${view.total} ${view.total === 1 ? 'unit' : 'units'} available`
  return `${view.project.name} · ${units} · prices as at ${formatDateTimeYear(view.asAt)}`
}

/** "From Phase 2 prices, current since 1 Nov 2026". */
export const listLine = (list: NonNullable<PriceSheetView['list']>) =>
  `From ${list.name}, current since ${formatDate(list.since)}`

/** "Left out: 24 blocked by the caveat on Plot 22 · 3 without a price", or null. */
export function leftOutLine(leftOut: PriceSheetView['leftOut']): string | null {
  const parts: string[] = []
  if (leftOut.blocked > 0) {
    const by = leftOut.blocks
      .map((b) => `the ${b.what}${b.parcel ? ` on ${b.parcel}` : ''}`)
      .join(' and ')
    parts.push(`${leftOut.blocked} blocked${by ? ` by ${by}` : ''}`)
  }
  if (leftOut.noPrice > 0) parts.push(`${leftOut.noPrice} without a price`)
  return parts.length > 0 ? `Left out: ${parts.join(' · ')}` : null
}

/** "Left out: Parkview, no current price list · Lekki Pearl, nothing to sell". */
export function combinedLeftOutLine(
  leftOut: readonly { name: string; reason: 'no_current_list' | 'none_available' }[],
): string | null {
  if (leftOut.length === 0) return null
  const why = { no_current_list: 'no current price list', none_available: 'nothing to sell' }
  return `Left out: ${leftOut.map((p) => `${p.name}, ${why[p.reason]}`).join(' · ')}`
}
