/*
 * Where a spreadsheet's headings are. QS files start with a title block (project, client, "Bill
 * of quantities"), so the heading row is the one in the first rows that names the most fields.
 */

export type Synonyms = Record<string, readonly string[]>

const ROWS_TO_SCAN = 30

/** "Rate (₦) " → "rate (₦)": how headings are compared. */
export const normalise = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()

/** The fields a heading names: exactly one of their words, else a heading that starts with one. */
export function fieldOf(heading: string, synonyms: Synonyms): string | null {
  const h = normalise(heading)
  if (!h) return null
  for (const [field, words] of Object.entries(synonyms)) if (words.includes(h)) return field
  for (const [field, words] of Object.entries(synonyms)) {
    if (words.some((w) => w.length > 2 && (h.startsWith(`${w} `) || h.startsWith(`${w}(`)))) {
      return field
    }
  }
  return null
}

/** The 1-based heading row: the first rows' best match on two fields or more, else the first row with text. */
export function findHeadingRow(rows: readonly (readonly string[])[], synonyms: Synonyms): number {
  let best = 0
  let bestScore = 1
  rows.slice(0, ROWS_TO_SCAN).forEach((row, i) => {
    const fields = new Set(row.map((c) => fieldOf(c, synonyms)).filter(Boolean))
    if (fields.size > bestScore) {
      best = i + 1
      bestScore = fields.size
    }
  })
  if (best > 0) return best
  const first = rows.findIndex((row) => row.some((c) => c.trim() !== ''))
  return first === -1 ? 1 : first + 1
}
