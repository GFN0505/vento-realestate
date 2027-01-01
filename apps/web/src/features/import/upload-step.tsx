import { NativeSelect } from '@vento/ui/components/native-select'
import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldLabel } from '@vento/ui/ui/field'
import { DownloadIcon, ShieldCheckIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { FilePick } from './file-pick'
import { HeadingPicker } from './heading-picker'
import { fileLine, tooManyRows } from './import-copy'
import {
  bodyRowCount,
  columnsOf,
  draftFor,
  type ImportDraft,
  rowsOf,
  sheetName,
  withHeadingRow,
} from './import-draft'
import { type ImportFields, templateRows } from './import-fields'
import { ReadCancelled, ReadProblem, readFile } from './read-file'
import { StepTitle } from './step-title'
import { downloadText, templateCsv } from './template-csv'

/** The Upload step's words, in the kind's own terms. */
export type UploadWords = {
  /** "Import the BoQ for Lekki Pearl". */
  uploadTitle: (projectName: string) => string
  /** The line under the title. */
  promise: string
  drop: string
  /** Phones and tablets: nothing to drop, so the pick is the whole job. */
  choose: string
  replace: string
  dropHint: string
  chooseFile: string
  /** With a file chosen. */
  chooseAnother: string
  template: string
  reading: string
  /** A line under the drop zone: what is sent, what to leave out. */
  note?: string
}

type Props<F extends string> = {
  projectName: string
  fields: ImportFields<F>
  words: UploadWords
  draft: ImportDraft<F> | null
  onDraft: (draft: ImportDraft<F> | null) => void
  /** Why the upload is back, when it is: a reload lost the file, the import was cancelled… */
  notice: string | null
}

export const NO_ROWS =
  'This file has no rows under its headings. Check the heading row or choose another file.'

const link =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * Upload (board ImportWizard, step 1): drop or choose an .xlsx or .csv, read in the browser.
 * Then the file in one line, the sheet when there are several, and the heading row found,
 * with **Change**. Too many rows is refused here, before anything is sent. Reading can be
 * cancelled: a new pick or leaving the page stops it (security S5).
 */
export function UploadStep<F extends string>({
  projectName,
  fields,
  words,
  draft,
  onDraft,
  notice,
}: Props<F>) {
  const id = useId()
  const [reading, setReading] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [changing, setChanging] = useState(false)
  // Phones and tablets have nothing to drop from: the ask is to choose (UI review polish).
  const touch = useMediaQuery('(pointer: coarse)')
  const reader = useRef<AbortController | null>(null)
  useEffect(() => () => reader.current?.abort(), [])

  async function pick(file: File) {
    reader.current?.abort()
    const controller = new AbortController()
    reader.current = controller
    setProblem(null)
    setReading(true)
    try {
      onDraft(draftFor(fields, await readFile(file, controller.signal)))
    } catch (error) {
      if (error instanceof ReadCancelled) return
      onDraft(null)
      setProblem(
        error instanceof ReadProblem ? error.message : "This file couldn't be read. Try again.",
      )
    } finally {
      if (reader.current === controller) setReading(false)
    }
  }

  const count = draft ? bodyRowCount(draft) : 0
  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <StepTitle id={`${id}-title`}>{words.uploadTitle(projectName)}</StepTitle>
        <p className="text-muted-foreground text-sm">{words.promise}</p>
      </div>
      {notice && !draft && (
        <p role="status" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
          {notice}
        </p>
      )}
      <FilePick
        title={
          draft ? (
            <span role="status" aria-live="polite">
              {fileLine(draft.file.fileName, sheetName(draft), count, columnsOf(draft).length)}
            </span>
          ) : touch ? (
            words.choose
          ) : (
            words.drop
          )
        }
        // No tick for a file with nothing under its headings: it can't go on.
        done={draft !== null && count > 0}
        hint={reading ? words.reading : draft && !touch ? words.replace : words.dropHint}
        choose={draft ? words.chooseAnother : words.chooseFile}
        reading={reading}
        onFile={(file) => void pick(file)}
      />
      {/* Right under the pick: the template is the other way to start (design review). A kind
          whose files come from elsewhere (a bank's statement) has none. */}
      {fields.template.rows.length > 0 && (
        <Button
          variant="ghost"
          className="-mt-2 w-fit max-md:min-h-11"
          onClick={() => downloadText(fields.template.fileName, templateCsv(templateRows(fields)))}
        >
          <DownloadIcon aria-hidden />
          {words.template}
        </Button>
      )}
      {words.note && (
        <p className="flex items-start gap-2 text-muted-foreground text-sm">
          <ShieldCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {words.note}
        </p>
      )}
      <p role="alert" className="text-destructive text-sm empty:hidden">
        {problem ?? ''}
      </p>
      {draft && (
        <div className="flex flex-col gap-3 rounded-lg border bg-card p-4">
          {draft.file.sheets.length > 1 && (
            <Field className="max-w-sm">
              <FieldLabel htmlFor={`${id}-sheet`}>Sheet</FieldLabel>
              <NativeSelect
                id={`${id}-sheet`}
                value={draft.sheet}
                onChange={(e) => onDraft(draftFor(fields, draft.file, Number(e.target.value)))}
              >
                {draft.file.sheets.map((s, i) => (
                  <option key={s.name} value={i}>
                    {s.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          )}
          {changing ? (
            <HeadingPicker
              rows={rowsOf(draft)}
              headingRow={draft.headingRow}
              onHeadingRow={(n) => onDraft(withHeadingRow(fields, draft, n))}
              onDone={() => setChanging(false)}
            />
          ) : (
            <p className="text-sm">
              Headings are on row {draft.headingRow} ·{' '}
              <button type="button" onClick={() => setChanging(true)} className={link}>
                Change
              </button>
            </p>
          )}
          {count === 0 && (
            <p role="alert" className="text-destructive text-sm">
              {NO_ROWS}
            </p>
          )}
          {count > fields.maxRows && (
            <p role="alert" className="text-destructive text-sm">
              {tooManyRows(count, fields.maxRows)}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
