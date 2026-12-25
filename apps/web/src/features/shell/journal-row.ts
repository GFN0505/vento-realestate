/*
 * ⌘K's JE row value and its rank, apart from the row itself so the palette's filter (in the
 * first chunk) doesn't pull in the results chunk.
 */

/** The JE row's value prefix. */
export const JE_ROW = 'je:'
/** Above any real match (scores are at most 1), as Open Ask for "ask…". */
const JE_ROW_FIRST = 2

/** The JE row's score, or null for every other row: first, so cmdk highlights it itself. */
export const journalRowScore = (value: string): number | null =>
  value.startsWith(JE_ROW) ? JE_ROW_FIRST : null
