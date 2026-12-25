import type { UploadWords } from '@/features/import/upload-step'

/* Import trial balance's words (plan §8). "Company", never "entity". */

export type Skipped = { code: string; ngn: string; why: string }

export const TB_UPLOAD_WORDS: UploadWords = {
  uploadTitle: (companyName) => `Import the trial balance for ${companyName}`,
  promise:
    'Each account’s code and its debit or credit, with the project where the account needs one.',
  drop: 'Drop your trial balance here',
  choose: 'Choose your trial balance',
  replace: 'Drop another file to replace it',
  dropHint: 'Excel (.xlsx) or CSV, up to 2,000 rows',
  chooseFile: 'Choose file',
  chooseAnother: 'Choose another file',
  template: 'Download template',
  reading: 'Reading your file…',
  note: 'The file stays on this device: only the columns you map are sent.',
}

const n = (count: number) => count.toLocaleString('en-NG')

/** "1 row is" / "2 rows are". */
export const rowsText = (count: number) => (count === 1 ? '1 row is' : `${n(count)} rows are`)

/** "Replace 2 typed lines with 3 from the file?" */
export const replaceTitle = (replacing: number, added: number) =>
  `Replace ${replacing === 1 ? '1 typed line' : `${n(replacing)} typed lines`} with ${n(added)} from the file?`

/** File rows on the worked-out accounts the server left out (it lists each account once). */
export function leftOutRows(rows: readonly { code: string }[], skipped: readonly Skipped[]) {
  const codes = new Set(skipped.map((s) => s.code))
  return rows.filter((r) => codes.has(r.code.trim())).length
}

/** "42 lines imported · 2 rows left out". */
export function importedToast(added: number, leftOut: number): string {
  const lines = added === 1 ? '1 line imported' : `${n(added)} lines imported`
  if (leftOut === 0) return lines
  return `${lines} · ${leftOut === 1 ? '1 row' : `${n(leftOut)} rows`} left out`
}
