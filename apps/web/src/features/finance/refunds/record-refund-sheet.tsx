import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { type Currency, displayAmountNgn, moneyText, type RefundSummary } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { useOnline } from '@vento/ui/lib/connection'
import { formatDate, todayInLagos } from '@vento/ui/lib/format'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Input } from '@vento/ui/ui/input'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Textarea } from '@vento/ui/ui/textarea'
import { ChevronDownIcon, HandCoinsIcon, LoaderCircleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { MoneyInput } from '@/components/money-input'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { can } from '@/lib/permissions'
import { rememberedAccount } from '../record/account-memory'
import { common, Field, RECORD_FORM_ID } from '../record/field-bits'
import { FxFields } from '../record/fx-fields'
import type { RecordRefundProps } from './record-refund-lazy'
import { refundAccountsQuery } from './refund-queries'
import {
  amountProblem,
  REFUND_FIELDS,
  type RefundValues,
  startValues,
  touched,
} from './refund-values'
import { REFUND_COPY } from './refund-words'
import { useRecordRefund } from './use-record-refund'

/**
 * Record refund payment (payments spec slice 5, Record receipt's layout): Finance records each
 * payment once the bank has paid it, up to what is still due. A sheet, full screen on phones with
 * the confirm stuck to the bottom; the button names the amount. Closing with anything typed asks.
 */
export function RecordRefundSheet(props: RecordRefundProps) {
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(props.open)
  return (
    <Sheet
      open={props.open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        props.onClose()
      }}
    >
      {props.open && (
        <SheetFrame
          height={height}
          className="sm:w-[min(100vw,560px)]"
          title={REFUND_COPY.record}
          description={props.sale.line}
          lead={<HandCoinsIcon aria-hidden className="size-5 text-muted-foreground" />}
          onOpenAutoFocus={(event) => {
            // The title, not the first field: on phones the keyboard stays down until they tap.
            event.preventDefault()
            ;(event.currentTarget as HTMLElement)
              .querySelector<HTMLElement>('[data-slot="sheet-title"]')
              ?.focus()
          }}
        >
          <Body {...props} guard={guard} />
        </SheetFrame>
      )}
    </Sheet>
  )
}

function Body({ refund, sale, onClose, guard }: RecordRefundProps & { guard: Guard }) {
  const accounts = useQuery(refundAccountsQuery(sale.entityId, refund.currency))
  // Banks only (the query asks for them), each with its number.
  const items = accounts.data?.items.flatMap((a) =>
    a.kind === 'bank' && a.accountNumber !== null ? [{ ...a, accountNumber: a.accountNumber }] : [],
  )
  if (accounts.isError && !items) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-[13px]">
          The company’s accounts couldn’t load. Check your connection and try again.
        </p>
        <Button
          variant="outline"
          onClick={() => void accounts.refetch()}
          disabled={accounts.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!items) {
    return (
      <div aria-hidden className="flex flex-col gap-4">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    )
  }
  if (items.length === 0) return <NoAccount currency={refund.currency} company={sale.entityName} />
  return (
    <RefundForm
      key={refund.id}
      refund={refund}
      sale={sale}
      accounts={items}
      guard={guard}
      onClose={onClose}
    />
  )
}

function NoAccount({ currency, company }: { currency: string; company: string }) {
  const edits = can(useEffectiveAccess().permissions, 'finance', 'edit')
  return (
    <div className="flex flex-col items-start gap-3 text-[13px] leading-relaxed">
      <p role="alert">
        {company} has no {currency} account to pay the refund from.{' '}
        {edits ? 'Add one first.' : 'Ask someone in Finance who manages bank accounts to add one.'}
      </p>
      {edits && (
        <Button asChild variant="outline" className="max-md:h-11">
          <Link to="/finance/bank-accounts">Open Bank accounts</Link>
        </Button>
      )}
    </div>
  )
}

type Account = { id: string; bankName: string; accountNumber: string; currency: string }

function RefundForm({
  refund,
  sale,
  accounts,
  guard,
  onClose,
}: {
  refund: RefundSummary
  sale: RecordRefundProps['sale']
  accounts: readonly Account[]
  guard: Guard
  onClose: () => void
}) {
  const online = useOnline()
  const [today] = useState(todayInLagos)
  const [start] = useState(() => startValues(refund, today, rememberedAccount(accounts)))
  const [v, setValues] = useState<RefundValues>(start)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [more, setMore] = useState(false)
  const discard = useDiscard(touched(v, start), guard, onClose)
  const rec = useRecordRefund(refund, sale.subscriptionId, {
    today,
    endedOn: sale.endedOn,
    number: sale.number,
    onDone: () => {
      discard.saved()
      onClose()
    },
  })
  const currency = refund.currency as Currency
  const ngn =
    v.fx && /^\d+(\.\d+)?$/.test(v.fx.rate) && /^\d+(\.\d{1,2})?$/.test(v.amount)
      ? displayAmountNgn(v.amount, v.fx.rate)
      : null
  const change = (patch: Partial<RefundValues>) => {
    setValues((prev) => ({ ...prev, ...patch }))
    const keys = Object.keys(patch).flatMap((k) =>
      k === 'fx' ? ['fx.rate', 'fx.source', 'fx.date'] : [k],
    )
    if (keys.some((k) => problems[k])) {
      setProblems((p) => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k))))
    }
  }

  async function submit() {
    const refused = await rec.record(v)
    if (!refused) return
    setProblems(refused)
    focusFirst(RECORD_FORM_ID, REFUND_FIELDS, refused)
  }

  return (
    <form
      id={RECORD_FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      className="flex flex-1 flex-col gap-4"
    >
      <p className="rounded-[10px] border bg-muted/40 px-3.5 py-3 text-[13px] tabular-nums">
        <span className="font-semibold">{moneyText(refund.outstanding, currency)}</span> still due
        of {moneyText(refund.due, currency)}
      </p>
      <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-[1fr_11rem]">
        <Field id="amount" label="Amount" error={problems.amount}>
          <MoneyInput
            {...common('amount', problems.amount)}
            currency={currency}
            value={v.amount}
            placeholder="0.00"
            onChange={(amount) => change({ amount })}
            onRefuse={(problem) =>
              setProblems((p) => {
                const { amount: _was, ...rest } = p
                return problem ? { ...p, amount: problem } : rest
              })
            }
            onBlur={() => {
              const problem = amountProblem(refund, v.amount)
              if (problem) setProblems((p) => ({ ...p, amount: problem }))
            }}
            className="h-11 font-semibold text-base"
          />
          {ngn && (
            <p className="pt-1 text-muted-foreground text-xs tabular-nums">
              ≈ {moneyText(ngn, 'NGN')}
            </p>
          )}
          {v.amount !== refund.outstanding && (
            <button
              type="button"
              onClick={() => change({ amount: refund.outstanding })}
              className="-ml-1 inline-flex min-h-11 w-fit items-center rounded-sm px-1 font-semibold text-[13px] text-primary tabular-nums outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
            >
              Pay all {moneyText(refund.outstanding, currency)}
            </button>
          )}
        </Field>
        <Field
          id="paidOn"
          label="Paid on"
          hint={/^\d{4}-\d{2}-\d{2}$/.test(v.paidOn) ? formatDate(v.paidOn) : undefined}
          error={problems.paidOn}
        >
          <Input
            {...common('paidOn', problems.paidOn, /^\d{4}-\d{2}-\d{2}$/.test(v.paidOn))}
            type="date"
            min={sale.endedOn ?? undefined}
            max={today}
            value={v.paidOn}
            onChange={(e) => change({ paidOn: e.target.value })}
            className="h-11 tabular-nums"
          />
        </Field>
      </div>
      {v.fx && (
        <FxFields
          d={{ currency, lastRate: null }}
          today={today}
          fx={v.fx}
          problems={problems}
          onChange={(fx) => change({ fx })}
        />
      )}
      <Field id="collectionAccountId" label="From account" error={problems.collectionAccountId}>
        <NativeSelect
          {...common('collectionAccountId', problems.collectionAccountId)}
          value={v.collectionAccountId}
          onChange={(e) => change({ collectionAccountId: e.target.value })}
          className="h-11"
        >
          {accounts.length !== 1 && <option value="">Choose an account</option>}
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {REFUND_COPY.accountOption(a)}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field
        id="bankReference"
        label="Reference (optional)"
        hint="The bank’s transfer reference"
        error={problems.bankReference}
      >
        <Input
          {...common('bankReference', problems.bankReference, true)}
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={80}
          value={v.bankReference}
          placeholder="e.g. FT26346XY"
          onChange={(e) => change({ bankReference: e.target.value })}
          className="h-11"
        />
      </Field>
      {more ? (
        <Field id="note" label="Note (optional)" error={problems.note}>
          <Textarea
            {...common('note', problems.note)}
            rows={2}
            maxLength={300}
            value={v.note}
            onChange={(e) => change({ note: e.target.value })}
          />
        </Field>
      ) : (
        <button
          type="button"
          aria-expanded={false}
          onClick={() => setMore(true)}
          className="-ml-1 inline-flex min-h-11 w-fit items-center gap-1 rounded-sm px-1 font-semibold text-[13px] text-muted-foreground outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8"
        >
          <ChevronDownIcon aria-hidden className="size-4" />
          Add a note
        </button>
      )}
      <SheetFooter>
        <SaveErrorAlert error={rec.error} />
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
            disabled={rec.pending || !online}
            aria-busy={rec.pending || undefined}
            title={
              online ? undefined : "You're offline. Refunds are recorded when you're back online."
            }
            className="max-md:h-auto max-md:min-h-12 max-md:min-w-0 max-md:flex-1 max-md:whitespace-normal max-md:py-2"
          >
            {rec.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {/* An amount that can't be recorded is never named on the button. */}
            {amountProblem(refund, v.amount)
              ? 'Record refund'
              : REFUND_COPY.confirm(v.amount, currency)}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}
