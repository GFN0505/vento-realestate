import { useQuery } from '@tanstack/react-query'
import { type Currency, moneyText, type OpeningLine } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { LoaderCircleIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst, LabeledField } from '@/features/sales/form-parts'
import { lineAccountsQuery } from '../../lines/line-accounts'
import {
  AccountAmountFields,
  LINE_FORM_ID,
  LineFxFields,
  lineFieldId,
  lineFieldProps,
} from '../../lines/line-fields'
import { OtherCompanyField, ProjectField } from '../../lines/line-pickers'
import {
  blankLine,
  LINE_FIELDS,
  type LineValues,
  lineTouched,
  lineValues,
  parseLine,
  REASON_FIELDS,
} from '../../lines/line-values'
import type { OpeningActions } from './use-opening-actions'

type Props = {
  entityId: string
  startOn: string | null
  /** Edit this line, or add a new one. */
  line: OpeningLine | null
  actions: OpeningActions
  guard: Guard
  onClose: () => void
}

/**
 * Add or edit a typed opening line (plan §8). Adding keeps the sheet open for the next line, as
 * a trial balance is typed row after row; Enter saves. Refusals land under their field with what
 * was typed kept.
 */
export function LineForm({ entityId, startOn, line, actions, guard, onClose }: Props) {
  const online = useOnline()
  const accounts = useQuery(lineAccountsQuery(entityId, false, true)).data
  const [start, setStart] = useState(() => (line ? lineValues(line) : blankLine(startOn)))
  const [values, setValues] = useState<LineValues>(start)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const [added, setAdded] = useState('')
  const [more, setMore] = useState(Boolean(line?.projectId))
  const refocus = useRef(false)
  useEffect(() => {
    if (pending || !refocus.current) return
    refocus.current = false
    document.getElementById(lineFieldId('accountId'))?.focus()
  }, [pending])
  const discard = useDiscard(lineTouched(values, start), guard, onClose)
  const account = accounts?.find((a) => a.id === values.accountId)
  const set = (patch: Partial<LineValues>) => {
    setValues((v) => ({ ...v, ...patch }))
    const keys = Object.keys(patch).flatMap((k) =>
      k === 'fx' ? ['fx.rate', 'fx.source', 'fx.date'] : [k],
    )
    setProblems((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k))))
  }

  async function submit() {
    if (pending) return
    const parsed = parseLine(values, account, line?.id)
    if (!parsed.ok) {
      setProblems(parsed.problems)
      focusFirst(LINE_FORM_ID, LINE_FIELDS, parsed.problems)
      return
    }
    setPending(true)
    setError(null)
    try {
      await actions.setLine(parsed.input)
      if (line) {
        discard.saved()
        onClose()
        return
      }
      // The next line starts on the same side, the cursor back on Account.
      const next = blankLine(startOn, values.side)
      setStart(next)
      setValues(next)
      setMore(false)
      setAdded(addedLine(account?.code ?? '', values, account?.currency ?? 'NGN'))
      // Once the form is live again (the fields are off while saving): Account, for the next.
      refocus.current = true
    } catch (caught) {
      const field = REASON_FIELDS[errorReason(caught) ?? '']
      if (field) {
        setProblems({ [field]: apiErrorMessage(caught) })
        focusFirst(LINE_FORM_ID, LINE_FIELDS, { [field]: true })
      } else setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      id={LINE_FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="flex flex-1 flex-col gap-5"
    >
      <AccountAmountFields
        values={values}
        set={set}
        problems={problems}
        accounts={accounts}
        account={account}
      />
      {account?.currency && (
        <LineFxFields
          values={values}
          set={set}
          problems={problems}
          currency={account.currency}
          rateOnOrBefore={startOn}
        />
      )}
      {account?.intercompany && (
        <OtherCompanyField entityId={entityId} values={values} set={set} problems={problems} />
      )}
      {account?.needsProject || more || problems.projectId ? (
        <ProjectField
          entityId={entityId}
          required={account?.needsProject === true}
          values={values}
          set={set}
          problems={problems}
        />
      ) : (
        <button
          type="button"
          onClick={() => setMore(true)}
          className="-mt-2 w-fit rounded-sm font-semibold text-link text-sm underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
        >
          Add a project
        </button>
      )}
      <LabeledField id={lineFieldId('memo')} label="Memo (optional)" error={problems.memo}>
        <Input
          {...lineFieldProps('memo', problems.memo)}
          maxLength={200}
          value={values.memo}
          placeholder="e.g. Insurance paid for 2027"
          onChange={(e) => set({ memo: e.target.value })}
          className="h-11"
        />
      </LabeledField>
      <SheetFooter>
        <p role="status" className="text-[13px] text-status-emerald-fg empty:hidden">
          {added}
        </p>
        <SaveErrorAlert error={error} />
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-12">
            {line || !added ? 'Cancel' : 'Done'}
          </Button>
          <Button
            type="submit"
            disabled={pending || !online}
            aria-busy={pending || undefined}
            title={online ? undefined : "You're offline. Save when you're back online."}
            className="max-md:h-12 max-md:flex-1"
          >
            {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {line ? 'Save line' : 'Add line'}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}

/** "Added 1240 · ₦2,000,000.00 debit. Add the next line, or Done." */
function addedLine(code: string, v: LineValues, currency: Currency): string {
  const amount = /^\d/.test(v.amount) ? moneyText(v.amount, currency) : v.amount
  return `Added ${code} · ${amount} ${v.side}. Add the next line, or Done.`
}
