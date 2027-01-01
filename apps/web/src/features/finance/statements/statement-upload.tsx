import type { CollectionAccountRow, StatementField } from '@vento/shared'
import { CircleCheckIcon } from 'lucide-react'
import { FLOW_COPY } from '@/features/import/import-copy'
import type { ImportDraft } from '@/features/import/import-draft'
import { UploadStep } from '@/features/import/upload-step'
import { mappingFromSaved, savedHeadings, statementFields } from './statement-fields'
import { STATEMENT_COPY } from './statement-words'

const WORDS = {
  ...FLOW_COPY,
  uploadTitle: (account: string) => `Import a statement for ${account}`,
  promise: STATEMENT_COPY.promise,
  drop: 'Drop the statement here',
  choose: 'Choose the statement',
  replace: 'Drop another file to replace it',
  dropHint: '.xlsx or .csv, up to 10 MB and 5,000 lines',
  chooseFile: 'Choose file',
  chooseAnother: FLOW_COPY.chooseAnother,
  template: '',
  reading: 'Reading the statement…',
  note: STATEMENT_COPY.privacy,
}

type Props = {
  account: Pick<CollectionAccountRow, 'id' | 'statementMapping'>
  label: string
  draft: ImportDraft<StatementField> | null
  /** The columns were laid from last time's headings: Map columns is skipped. */
  asLast: boolean
  onDraft: (draft: ImportDraft<StatementField> | null, asLast: boolean) => void
  /** **Change**: open Map columns anyway. */
  onChange: () => void
}

/**
 * Upload (board ImportWizard, step 1) for a bank account. A file whose headings are the ones used
 * last time on this account is mapped at once: "Columns as last time · Change" (plan §7).
 */
export function StatementUpload({ account, label, draft, asLast, onDraft, onChange }: Props) {
  // The account's own (the server keeps the columns last imported); this device's copy only
  // while that isn't there yet, as on an offline retry.
  const last = account.statementMapping?.headings ?? savedHeadings(account.id)
  return (
    <div className="flex flex-col gap-3">
      <UploadStep
        projectName={label}
        fields={statementFields}
        words={WORDS}
        draft={draft}
        onDraft={(d) => {
          if (!d) return onDraft(null, false)
          const saved = mappingFromSaved(d, last)
          onDraft(saved ? { ...d, mapping: saved } : d, saved !== null)
        }}
        notice={null}
      />
      {draft && asLast && (
        <p className="flex items-center gap-2 text-sm">
          <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-status-emerald-fg" />
          <span>
            {STATEMENT_COPY.columnsAsLast} ·{' '}
            <button
              type="button"
              onClick={onChange}
              aria-label={STATEMENT_COPY.changeColumns}
              className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center"
            >
              {STATEMENT_COPY.change}
            </button>
          </span>
        </p>
      )}
    </div>
  )
}
