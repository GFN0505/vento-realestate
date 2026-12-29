import type { BillPayStart } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { useEffect, useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { rememberedOnly } from '../record/account-memory'
import { fid, RECORD_FORM_ID } from '../record/field-bits'
import { PayBillFields } from './pay-bill-fields'
import { PayBillFooter } from './pay-bill-footer'
import {
  BILL_CHANGED_REASONS,
  fieldOfReason,
  PAY_FIELDS,
  type PayProblems,
  type PayValues,
  paidOnProblem,
  payStartValues,
  payTouched,
  previewInputOf,
  settleProblem,
} from './pay-values'
import { PayWhtBlock } from './pay-wht-block'
import { whtIdleText } from './pay-words'
import { PAY_ACCOUNTS_KEY, usePayBill } from './use-pay-bill'
import { usePayPreview } from './use-pay-preview'

type Props = { start: BillPayStart; guard: Guard; onClose: () => void }

// Keep editing (after Esc, Cancel or Back) puts the cursor back in the amount, wherever focus was.
const AMOUNT = {
  get current() {
    return document.getElementById(fid('settle'))
  },
}

/** The only account, or the one this device used last; with two or more and none, none. */
const startAccount = (start: BillPayStart) =>
  start.accounts.length === 1
    ? (start.accounts[0]?.id ?? '')
    : rememberedOnly(start.accounts, PAY_ACCOUNTS_KEY)

const readable = (settle: string) => /^\d+(\.\d{1,2})?$/.test(settle.trim())

/**
 * The payment as typed and the WHT the server works out for it. **Pay** names what leaves the
 * bank and only goes once the server's figure is for what's typed now, with no refusal; it can't
 * double-submit. A field's problem (over what's left, a day out of range, a closed month) is said
 * at the field as it's typed.
 */
export function PayBillForm({ start, guard, onClose }: Props) {
  const online = useOnline()
  const [initial, setInitial] = useState(() => payStartValues(start, startAccount(start)))
  const [v, setValues] = useState<PayValues>(initial)
  const [problems, setProblems] = useState<PayProblems>({})
  // Read again after a refusal (another payment since): an amount nobody touched follows what's left.
  const [left, setLeft] = useState(start.outstanding)
  if (left !== start.outstanding) {
    setLeft(start.outstanding)
    if (v.settle === left) {
      setValues((was) => ({ ...was, settle: start.outstanding }))
      setInitial((was) => ({ ...was, settle: start.outstanding }))
    }
  }
  const discard = useDiscard(payTouched(v, initial), guard, onClose, 'sheet', {
    returnFocus: AMOUNT,
  })
  const payer = usePayBill(start, () => {
    discard.saved()
    onClose()
  })
  // While Pay is out, Esc, the overlay and ✕ do nothing: the answer decides what happens next.
  if (payer.pending) guard.current = () => false

  const input = previewInputOf(start, v)
  const preview = usePayPreview(input)
  const p = preview.current ? preview.data : undefined
  const refusal = p?.refusal ?? null
  const refusedAt = fieldOfReason(refusal?.reason)
  const canPay = Boolean(p) && refusal === null && online && !payer.pending
  // Said as it's typed: more than is left, a day out of range. An unreadable amount waits for blur.
  const over = readable(v.settle) ? settleProblem(start, v.settle) : null
  const dayProblem = paidOnProblem(start, v.paidOn)
  const shown: PayProblems = {
    ...(refusal && refusedAt && { [refusedAt]: refusal.message }),
    ...(dayProblem && { paidOn: dayProblem }),
    ...(over && { settle: over }),
    ...problems,
  }

  // The preview found the bill moved on (another payment, a void asked, the books changed): read
  // it again, once per version, so the figures, the version Pay sends and any blocked words are
  // the latest (a blocked bill shows its words instead of this form).
  const seen = useRef<number | null>(null)
  const changed = refusal !== null && BILL_CHANGED_REASONS.has(refusal.reason)
  const { refresh } = payer
  useEffect(() => {
    if (!changed || seen.current === start.version) return
    seen.current = start.version
    refresh()
  }, [changed, start.version, refresh])

  // Desktop: straight into the amount, selected, so typing replaces it. Phones keep the title.
  useEffect(() => {
    if (!hasFinePointer()) return
    const el = AMOUNT.current as HTMLInputElement | null
    el?.focus()
    el?.select()
  }, [])

  const change = (patch: Partial<PayValues>) => {
    setValues((prev) => ({ ...prev, ...patch }))
    const keys = Object.keys(patch)
    if (keys.some((k) => problems[k as keyof PayProblems])) {
      setProblems((was) =>
        Object.fromEntries(Object.entries(was).filter(([k]) => !keys.includes(k))),
      )
    }
  }
  const setSettleProblem = (problem: string | null) =>
    setProblems(({ settle: _was, ...rest }) => (problem ? { ...rest, settle: problem } : rest))

  async function submit() {
    if (!canPay) return
    const refused = await payer.pay(v)
    if (!refused) return
    setProblems(refused)
    focusFirst(RECORD_FORM_ID, PAY_FIELDS, refused)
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
      <PayBillFields
        start={start}
        v={v}
        problems={shown}
        change={change}
        bank={p ? p.bank : null}
        onSettleProblem={setSettleProblem}
        // A refused keystroke (a third decimal) is said while typing and goes on leaving the field.
        onSettleBlur={() => setSettleProblem(settleProblem(start, v.settle))}
      />
      <PayWhtBlock
        preview={preview.data}
        current={preview.current}
        idleText={
          input === null
            ? whtIdleText({
                settle: settleProblem(start, v.settle),
                paidOn: dayProblem,
                left: start.outstanding,
              })
            : null
        }
        loading={preview.loading}
        failed={preview.failed}
        onRetry={preview.retry}
        refusalAtField={refusedAt !== undefined || changed}
        vendorId={start.vendor.id}
      />
      <PayBillFooter
        bank={p && !refusal ? p.bank : null}
        canPay={canPay}
        pending={payer.pending}
        working={preview.loading && !refusal}
        online={online}
        stale={payer.stale || refusal?.reason === 'stale'}
        error={payer.error}
        onCancel={discard.cancel}
      />
      {discard.dialog}
    </form>
  )
}
