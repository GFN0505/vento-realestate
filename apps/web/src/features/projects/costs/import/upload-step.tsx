import { BOQ_FIELD_LABELS, BOQ_IMPORT_FIELDS, MAX_IMPORT_ROWS } from '@vento/shared'
import { DownloadIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { FilePick } from '@/features/import/file-pick'
import { ReadCancelled, ReadProblem, readFile } from '@/features/import/read-file'
import { downloadText, templateCsv } from '@/features/import/template-csv'
import { useMediaQuery } from '@/lib/use-media-query'
import { HeadingPicker } from './heading-picker'
import { bodyRowCount, columnsOf, type Draft, draftFor, sheetName } from './import-draft'
import { fileLine, IMPORT_COPY, tooManyRows } from './import-words'
import { StepTitle } from './step-title'

type Props = {
  projectName: string
  draft: Draft | null
  onDraft: (draft: Draft | null) => void
  /** Why the upload is back, when it is: a reload lost the file, the import was cancelled… */
  notice: string | null
}

/** Example rows that import cleanly into any project: no area (T7), phases every project has. */
const TEMPLATE = [
  BOQ_IMPORT_FIELDS.map((f) => BOQ_FIELD_LABELS[f]),
  [
    'Cement for foundations',
    'Dangote 42.5R, 50 kg',
    'bag',
    '1575',
    '8600',
    '',
    'Substructure',
    '2.1',
    'Cement 42.5R',
    '',
  ],
  [
    'Provisional sum, external works',
    '',
    'sum',
    '1',
    '',
    '15000000',
    'External works',
    '7.9',
    '',
    '',
  ],
]

const link =
  'rounded-sm font-semibold text-link outline-hidden underline-offset-4 hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * Upload (board ImportWizard, step 1): drop or choose an .xlsx or .csv, read in the browser.
 * Then the file in one line, the sheet when there are several, and the heading row found,
 * with **Change**. Too many rows is refused here, before anything is sent. Reading can be
 * cancelled: a new pick or leaving the page stops it (security S5).
 */
export function UploadStep({ projectName, draft, onDraft, notice }: Props) {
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
      onDraft(draftFor(await readFile(file, controller.signal)))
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
        <StepTitle id={`${id}-title`}>Import the BoQ for {projectName}</StepTitle>
        <p className="text-muted-foreground text-sm">{IMPORT_COPY.promise}</p>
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
            IMPORT_COPY.choose
          ) : (
            IMPORT_COPY.drop
          )
        }
        done={draft !== null}
        hint={
          reading
            ? IMPORT_COPY.reading
            : draft && !touch
              ? IMPORT_COPY.replace
              : IMPORT_COPY.dropHint
        }
        choose={draft ? 'Choose another file' : IMPORT_COPY.chooseFile}
        reading={reading}
        onFile={(file) => void pick(file)}
      />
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
                onChange={(e) => onDraft(draftFor(draft.file, Number(e.target.value)))}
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
            <HeadingPicker draft={draft} onDraft={onDraft} onDone={() => setChanging(false)} />
          ) : (
            <p className="text-sm">
              Headings are on row {draft.headingRow} ·{' '}
              <button type="button" onClick={() => setChanging(true)} className={link}>
                Change
              </button>
            </p>
          )}
          {count > MAX_IMPORT_ROWS && (
            <p role="alert" className="text-destructive text-sm">
              {tooManyRows(count, MAX_IMPORT_ROWS)}
            </p>
          )}
        </div>
      )}
      <Button
        variant="ghost"
        className="w-fit max-md:min-h-11"
        onClick={() => downloadText('boq-template.csv', templateCsv(TEMPLATE))}
      >
        <DownloadIcon aria-hidden />
        {IMPORT_COPY.template}
      </Button>
    </section>
  )
}
