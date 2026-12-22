/*
 * What a file may hold before the browser will read it (security S1, S2). Generous beside the
 * 5,000 rows an import takes, so a real BoQ with a long collection page still opens and gets the
 * plain "Import up to 5,000 at a time", but small enough that a crafted file can't freeze or
 * crash a mid-range phone.
 */

/** Rows in a sheet or CSV the reader goes through at all. */
export const MAX_READ_ROWS = 20_000
/** Columns in a row. */
export const MAX_READ_COLUMNS = 200
/** Rows × columns of the widest sheet: the cells held in memory. */
export const MAX_READ_CELLS = 1_000_000
/** The XML inside an .xlsx, unzipped, in all. */
export const MAX_XML_BYTES = 50 * 1024 * 1024
/** How long reading may take before the page gives up. */
export const READ_TIMEOUT_MS = 60_000

/** A file the reader refuses, with the words for the page. */
export class TooLarge extends Error {}

export const tooManyRowsText = (rows: number) =>
  `This file has ${rows.toLocaleString('en-NG')} rows. Import up to 5,000 at a time.`
/** While reading, the count stops at the cap. */
export const overRowsText = `This file has more than ${MAX_READ_ROWS.toLocaleString('en-NG')} rows. Import up to 5,000 at a time.`
export const tooManyColumnsText = (columns: number) =>
  `This sheet has ${columns.toLocaleString('en-NG')} columns. Keep the bill to ${MAX_READ_COLUMNS} columns or fewer.`
export const tooBigText =
  'This file is too big to read here. Save just the bill sheet as its own file, then try again.'
