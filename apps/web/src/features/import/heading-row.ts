/*
 * Where a spreadsheet's headings are. QS files start with a title block (project, client, "Bill
 * of quantities"), so the heading row is the one in the first rows that names the most fields.
 */

export type Synonyms = Record<string, readonly string[]>

/** A kind's own way to name a heading's field, instead of its synonyms. */
export type Match = (heading: string) => string | null

/** Synonyms, or the kind's own matcher, as one matcher. */
export const matcher = (m: Synonyms | Match): Match =>
  typeof m === 'function' ? m : (heading) => fieldOf(heading, m)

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
export function findHeadingRow(
  rows: readonly (readonly string[])[],
  synonyms: Synonyms | Match,
): number {
  const match = matcher(synonyms)
  let best = 0
  let bestScore = 1
  rows.slice(0, ROWS_TO_SCAN).forEach((row, i) => {
    const fields = new Set(row.map((c) => match(c)).filter(Boolean))
    if (fields.size > bestScore) {
      best = i + 1
      bestScore = fields.size
    }
  })
  if (best > 0) return best
  const first = rows.findIndex((row) => row.some((c) => c.trim() !== ''))
  return first === -1 ? 1 : first + 1
}
