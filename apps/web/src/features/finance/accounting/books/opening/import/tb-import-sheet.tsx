import type { TrialBalanceProblem } from '@vento/shared'
import { dueDateText } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { useOnline } from '@vento/ui/lib/connection'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { FileSpreadsheetIcon, LoaderCircleIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { bodyRowCount, type ImportDraft } from '@/features/import/import-draft'
import { ImportSteps } from '@/features/import/import-steps'
import { MapStep } from '@/features/import/map-step'
import { UploadStep } from '@/features/import/upload-step'
import type { OpeningActions } from '../use-opening-actions'
import { TB_FIELDS, type TbField } from './tb-fields'
import { TbProblems } from './tb-problems'
import { checkDraft } from './tb-rows'
import {
  importedToast,
  leftOutRows,
  replaceTitle,
  rowsText,
  type Skipped,
  TB_UPLOAD_WORDS,
} from './tb-words'

type Step = 'upload' | 'map' | 'check'
const STEPS = [
  { key: 'upload', label: 'Upload' },
  { key: 'map', label: 'Map columns' },
  { key: 'check', label: 'Check' },
] as const

type Props = {
  open: boolean
  onClose: () => void
  companyName: string
  startOn: string | null
  /** Typed lines the import would replace. */
  replacing: number
  actions: OpeningActions
  onImported: (skipped: Skipped[]) => void
}

/**
 * Import trial balance (plan §8, `?sheet=import`): the shared import steps in a wide sheet. The
 * file is read here and never kept (decision 0033); every row is checked before anything is sent,
 * and the server replaces the typed lines only when every row is clean.
 */
export function TbImportSheet({ open, onClose, ...rest }: Props) {
  return (
    <Sheet open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        title="Import trial balance"
        description={`Your old books' closing balances${rest.startOn ? ` at ${dueDateText(rest.startOn)}` : ''}. Nothing is saved until every row is clean.`}
        lead={<FileSpreadsheetIcon aria-hidden className="size-5 text-muted-foreground" />}
        className="sm:w-[min(100vw,960px)]"
      >
        {open && <Steps {...rest} onClose={onClose} />}
      </SheetFrame>
    </Sheet>
  )
}

function Steps({ companyName, replacing, actions, onImported, onClose }: Omit<Props, 'open'>) {
  const online = useOnline()
  const [step, setStep] = useState<Step>('upload')
  const [draft, setDraft] = useState<ImportDraft<TbField> | null>(null)
  const [problems, setProblems] = useState<TrialBalanceProblem[]>([])
  const [asking, setAsking] = useState<{ added: number; leftOut: number } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const count = draft ? bodyRowCount(draft) : 0
  const nextOff =
    !draft ||
    (step === 'upload' && (count === 0 || count > TB_FIELDS.maxRows)) ||
    (step === 'map' && TB_FIELDS.mappingProblem(draft.mapping) !== null)

  /**
   * Every row checked here, then the clean ones by the server without saving: the problems of
   * both are shown together, and only a clean file is confirmed, with the real counts.
   */
  async function send(confirmed: boolean) {
    if (!draft || pending) return
    const checked = checkDraft(draft)
    setAsking(null)
    setPending(true)
    setError(null)
    try {
      const askFirst = !confirmed && (replacing > 0 || checked.problems.length > 0)
      const out =
        checked.rows.length === 0
          ? null
          : await actions.importLines(checked.rows, { check: askFirst })
      const problems = [...checked.problems, ...(out && !out.ok ? out.problems : [])]
      if (problems.length > 0 || !out?.ok) {
        setProblems(problems.sort((a, b) => a.row - b.row))
        return setStep('check')
      }
      const leftOut = leftOutRows(checked.rows, out.skipped) + checked.totals
      if (askFirst) return setAsking({ added: out.added, leftOut })
      toast.success(importedToast(out.added, leftOut))
      onImported(out.skipped)
      onClose()
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="flex flex-1 flex-col gap-5">
      <ImportSteps steps={STEPS} current={step} />
      {step === 'upload' && (
        <UploadStep
          projectName={companyName}
          fields={TB_FIELDS}
          words={TB_UPLOAD_WORDS}
          draft={draft}
          onDraft={(d) => {
            setDraft(d)
            setProblems([])
          }}
          notice={null}
        />
      )}
      {step === 'map' && draft && (
        <MapStep
          fields={TB_FIELDS}
          words={{ dontImport: "Don't import" }}
          draft={draft}
          onDraft={setDraft}
          unmappedTone="slate"
        />
      )}
      {step === 'check' && <TbProblems problems={problems} />}
      <div className="sticky -bottom-5 -mx-5 -mb-5 mt-auto flex flex-col gap-3 border-t bg-card px-5 pt-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
        <SaveErrorAlert error={error} />
        <div className="flex items-center gap-2">
          {step !== 'upload' && (
            <Button
              variant="outline"
              onClick={() => setStep(step === 'check' ? 'map' : 'upload')}
              disabled={pending}
              className="max-md:h-11"
            >
              Back
            </Button>
          )}
          <span className="flex-1" />
          {step === 'check' ? (
            <Button variant="outline" onClick={() => setStep('upload')} className="max-md:h-11">
              Choose another file
            </Button>
          ) : (
            <Button
              onClick={() => (step === 'upload' ? setStep('map') : void send(false))}
              disabled={nextOff || pending || (step === 'map' && !online)}
              aria-busy={pending || undefined}
              className="max-md:h-11"
            >
              {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {step === 'upload' ? 'Next' : 'Import lines'}
            </Button>
          )}
        </div>
      </div>
      <ConfirmDialog
        open={asking !== null}
        onOpenChange={(o) => !o && setAsking(null)}
        title={replaceTitle(replacing, asking?.added ?? 0)}
        confirmLabel="Replace lines"
        onConfirm={() => void send(true)}
      >
        {asking && asking.leftOut > 0 && `${rowsText(asking.leftOut)} left out. `}
        Every typed line goes, hand-typed ones included. The worked-out lines stay.
      </ConfirmDialog>
    </div>
  )
}
