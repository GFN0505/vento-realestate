import { Link } from '@tanstack/react-router'
import type { ReceiptDraft, RecordReceiptOutput } from '@vento/shared'
import { CopyIcon, LoaderCircleIcon, ShieldAlertIcon } from 'lucide-react'
import { useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { useOnline } from '@/lib/connection'
import { rememberedAccount } from './account-memory'
import { AllocationPreview } from './allocation-preview'
import { RECORD_FORM_ID, RecordFields } from './record-fields'
import {
  amlNotice,
  confirmLabel,
  holdLikely,
  previewOf,
  RECORD_FIELDS,
  type RecordValues,
  startValues,
  touched,
} from './record-values'
import { useRecord } from './use-record'

type Props = {
  d: ReceiptDraft
  today: string
  guard: Guard
  /** ⌘K: back to the picker. */
  onChange: (() => void) | null
  onClose: () => void
  onHeld: (out: RecordReceiptOutput) => void
}

/** The Record receipt form: fields, the AML notice, the preview, email, and the sticky confirm. */
export function RecordForm({ d, today, guard, onChange, onClose, onHeld }: Props) {
  const online = useOnline()
  const [start] = useState(() => startValues(d, today, rememberedAccount(d.accounts)))
  const [values, setValues] = useState<RecordValues>(start)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const dirty = touched(values, start)
  const discard = useDiscard(dirty, guard, onClose)
  const rec = useRecord(d, today, (out) => {
    discard.saved()
    if (out.held) onHeld(out)
    else onClose()
  })
  const preview = previewOf(d, values)
  const hold = holdLikely(d, values)
  const deposit = d.subscription.status === 'offered' && !d.money.depositPaid
  const depositRowId = deposit ? (d.rows.find((r) => r.kind === 'deposit')?.id ?? null) : null

  async function submit(anyway: string | null = null) {
    const refused = await rec.record(values, anyway)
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
      {d.accounts.length === 0 ? (
        <NoAccount d={d} />
      ) : (
        <RecordFields
          d={d}
          today={today}
          values={values}
          problems={problems}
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
          <AlertDescription>{amlNotice(d)}</AlertDescription>
        </Alert>
      )}
      <AllocationPreview allocation={preview} currency={d.currency} depositRowId={depositRowId} />
      <EmailLine
        email={d.buyerEmail}
        buyer={d.subscription.buyerName}
        on={values.emailReceipt}
        hold={hold}
        onChange={(emailReceipt) => setValues((v) => ({ ...v, emailReceipt }))}
      />
      <SheetFooter>
        {rec.duplicate ? (
          <Alert variant="warning" aria-live="polite">
            <CopyIcon aria-hidden />
            <AlertDescription className="gap-2.5">
              <p>{rec.duplicate.message}</p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void submit(rec.duplicate?.id ?? null)}
                  disabled={rec.pending}
                  className="max-md:h-11"
                >
                  Record anyway
                </Button>
                <Button asChild type="button" size="sm" variant="outline" className="max-md:h-11">
                  <Link
                    to="/finance/receipts/{-$receiptId}"
                    params={{ receiptId: rec.duplicate.id }}
                    target="_blank"
                    rel="noopener"
                  >
                    Open {rec.duplicate.number}
                  </Link>
                </Button>
              </div>
            </AlertDescription>
          </Alert>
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
            disabled={rec.pending || !online || d.accounts.length === 0 || rec.duplicate !== null}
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

function EmailLine({
  email,
  buyer,
  on,
  hold,
  onChange,
}: {
  email: string | null
  buyer: string
  on: boolean
  hold: boolean
  onChange: (on: boolean) => void
}) {
  const first = buyer.trim().split(/\s+/)[0] ?? buyer
  if (!email) {
    return (
      <p className="text-[13px] text-muted-foreground">
        {first} has no email, so the receipt isn't emailed. Share it once it's recorded.
      </p>
    )
  }
  return (
    <div className="flex items-start justify-between gap-4 rounded-lg border px-3.5 py-3">
      <div className="flex flex-col gap-0.5">
        <Label htmlFor="record-email" className="font-semibold text-[13px]">
          Email the receipt to {email}
        </Label>
        {hold && <p className="text-muted-foreground text-xs">It goes once the cash is cleared.</p>}
      </div>
      <Switch id="record-email" checked={on} onCheckedChange={onChange} />
    </div>
  )
}

/** No account in the plan's currency for this company: say so, and where to add one. */
function NoAccount({ d }: { d: ReceiptDraft }) {
  return (
    <Alert variant="warning">
      <ShieldAlertIcon aria-hidden />
      <AlertDescription className="gap-2">
        <p>
          {d.subscription.entityName} has no {d.currency} bank account yet. Add the account the
          money came into, then record it.
        </p>
        <Link
          to="/finance/bank-accounts"
          search={{ account: 'new' }}
          className="w-fit rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
        >
          Add account
        </Link>
      </AlertDescription>
    </Alert>
  )
}
