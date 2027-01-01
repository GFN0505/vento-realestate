import type { ReceiptDraft, RecordReceiptOutput, TransferNoticeItem } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon, ShieldAlertIcon } from 'lucide-react'
import { useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { rememberedAccount } from './account-memory'
import { AllocationPreview } from './allocation-preview'
import { holdNotice } from './aml-preview'
import { noticeStart } from './notice-start'
import { NoticeLine, NoticeTick } from './notice-tick'
import { RECORD_FORM_ID, RecordFields } from './record-fields'
import { DuplicatePanel, EmailLine, NoAccount } from './record-parts'
import {
  amountOf,
  confirmLabel,
  holdOf,
  previewOf,
  RECORD_FIELDS,
  type RecordValues,
  startValues,
  touched,
} from './record-values'
import { useOfferedFx } from './use-offered-fx'
import { useRecord } from './use-record'

type Props = {
  d: ReceiptDraft
  today: string
  guard: Guard
  /** ⌘K: back to the picker. */
  onChange: (() => void) | null
  onClose: () => void
  /** After a receipt is recorded; `onClose` when not given. */
  onRecorded?: (() => void) | undefined
  /** B4: filled from a buyer's transfer notice, with the seen-in-bank tick. */
  notice?: TransferNoticeItem | undefined
  onHeld: (held: { out: RecordReceiptOutput; outcome: string[] }) => void
}

/** The Record receipt form: fields, the AML notice, the preview, email, and the sticky confirm. */
export function RecordForm(p: Props) {
  const { d, today, guard, onChange, onClose, onHeld, notice } = p
  const online = useOnline()
  const [start] = useState(() => {
    const base = startValues(d, today, rememberedAccount(d.accounts))
    return notice ? noticeStart(d, notice, base) : base
  })
  const [values, setValues] = useState<RecordValues>(start)
  // The tick is for one amount in one account: changing either takes it off (plan §3 rule 7).
  const seenKey = `${values.amount}|${values.collectionAccountId}`
  const [seenFor, setSeenFor] = useState<string | null>(null)
  const seen = seenFor === seenKey
  const [problems, setProblems] = useState<Record<string, string>>({})
  const offered = useOfferedFx(d, today, values, setValues)
  const dirty = touched(values, start)
  const discard = useDiscard(dirty, guard, onClose)
  const rec = useRecord(d, today, (out, outcome) => {
    discard.saved()
    if (out.held) onHeld({ out, outcome })
    else (p.onRecorded ?? onClose)()
  })
  const preview = previewOf(d, values)
  const hold = holdOf(d, values)
  const deposit = d.subscription.status === 'offered' && !d.money.depositPaid
  const depositRowId = deposit ? (d.rows.find((r) => r.kind === 'deposit')?.id ?? null) : null

  async function submit(anyway: string | null = null) {
    // The day's CBN rate is a moment away: the receipt waits for the right figure.
    if (offered.checking) return
    const refused = await rec.record(values, anyway, notice ? { id: notice.id, seen } : null)
    if (!refused) return
    setProblems(refused.problems)
    focusFirst(RECORD_FORM_ID, RECORD_FIELDS, refused.problems)
  }

  return (
    <form
      id={RECORD_FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="flex flex-1 flex-col gap-5"
    >
      {onChange && (
        <button
          type="button"
          onClick={onChange}
          className="-mt-2 -ml-1 w-fit rounded-sm px-1 font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2.5"
        >
          Pick another subscription
        </button>
      )}
      {notice && <NoticeLine n={notice} d={d} values={values} />}
      {d.accounts.length === 0 ? (
        <NoAccount d={d} />
      ) : (
        <RecordFields
          d={d}
          today={today}
          values={values}
          problems={problems}
          offered={offered}
          onRefuse={(problem) =>
            setProblems((p) => {
              const { amount: _was, ...rest } = p
              return problem ? { ...p, amount: problem } : rest
            })
          }
          onChange={(patch) => {
            setValues((v) => ({ ...v, ...patch }))
            rec.clearDuplicate()
            const keys = Object.keys(patch).flatMap((k) =>
              k === 'fx' ? ['fx.rate', 'fx.source', 'fx.date'] : [k],
            )
            if (keys.some((k) => problems[k])) {
              setProblems((p) =>
                Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k))),
              )
            }
          }}
        />
      )}
      {hold && (
        <Alert variant="warning" role="status">
          <ShieldAlertIcon aria-hidden />
          <AlertDescription>
            {holdNotice(
              d,
              {
                method: values.method,
                amount: amountOf(values),
                receivedOn: values.receivedOn,
                rate: values.fx?.rate ?? null,
              },
              hold,
            )}
          </AlertDescription>
        </Alert>
      )}
      <AllocationPreview allocation={preview} currency={d.currency} depositRowId={depositRowId} />
      {notice && d.accounts.length > 0 && (
        <NoticeTick
          d={d}
          values={values}
          checked={seen}
          error={problems.seenInBank}
          onChange={(on) => {
            setSeenFor(on ? seenKey : null)
            if (on && problems.seenInBank) {
              setProblems(({ seenInBank: _was, ...rest }) => rest)
            }
          }}
        />
      )}
      <EmailLine
        email={d.buyerEmail}
        buyer={d.subscription.buyerName}
        on={values.emailReceipt}
        hold={hold !== null}
        onChange={(emailReceipt) => setValues((v) => ({ ...v, emailReceipt }))}
      />
      <SheetFooter>
        {rec.duplicate ? (
          <DuplicatePanel
            duplicate={rec.duplicate}
            pending={rec.pending}
            onAnyway={() => void submit(rec.duplicate?.id ?? null)}
          />
        ) : (
          <SaveErrorAlert error={rec.error} />
        )}
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={discard.cancel}
            className="shrink-0 max-md:h-12"
          >
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={
              rec.pending ||
              !online ||
              d.accounts.length === 0 ||
              rec.duplicate !== null ||
              offered.checking !== null
            }
            aria-busy={rec.pending || undefined}
            title={
              online ? undefined : "You're offline. Receipts are recorded when you're back online."
            }
            // A long amount with its naira wraps on phones rather than pushing Cancel off.
            className="max-md:h-auto max-md:min-h-12 max-md:min-w-0 max-md:flex-1 max-md:whitespace-normal max-md:py-2"
          >
            {rec.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {confirmLabel(d, values)}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}
