import { useQuery } from '@tanstack/react-query'
import type { CreateReservationInput, UnitDetail } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldLabel } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { salesSettingsQuery } from '../units/units-queries'
import { focusFirst } from './focus-first'
import { useHoldActions } from './hold-actions'
import { heldUntilText, hoursText } from './hold-words'
import { PickList } from './pick-list'
import { QuickAddBuyer } from './quick-add-buyer'
import { useBuyerPicker } from './use-buyer-picker'
import { useQuickAdd } from './use-quick-add'

type QuickAdd = Extract<CreateReservationInput['buyer'], { quickAdd: unknown }>['quickAdd']

/**
 * Reserve (spec *Reserve a unit*): the buyer, found or added on the spot, a note, and "Held until
 * 12 Dec, 14:00", then **Reserve for 72 hours**. A unit someone took a moment ago, or a hold limit
 * reached, says so here and keeps what was typed.
 */
export function ReserveForm({
  unit,
  buyer,
  onDone,
  onReserved,
}: {
  unit: UnitDetail
  /** Picked already (an application just accepted): the buyer it holds the unit for. */
  buyer?: { id: string; name: string }
  /** Cancel, and done unless `onReserved` says otherwise. */
  onDone: () => void
  onReserved?: () => void
}) {
  const id = useId()
  const online = useOnline()
  const actions = useHoldActions()
  const picker = useBuyerPicker(buyer?.name)
  const settings = useQuery(salesSettingsQuery())
  const [buyerId, setBuyerId] = useState<string | undefined>(buyer?.id)
  const [adding, setAdding] = useState(false)
  const quick = useQuickAdd()
  const [note, setNote] = useState('')
  const [problems, setProblems] = useState<{ buyer?: string }>({})
  const [refusal, setRefusal] = useState<string | null>(null)
  const hours = settings.data?.holdHours
  const until = hours ? heldUntilText(new Date(Date.now() + hours * 3_600_000).toISOString()) : null

  async function submit() {
    setRefusal(null)
    let buyer: CreateReservationInput['buyer']
    if (adding) {
      const checked = quick.check()
      if (!checked.ok) return focusFirst(id)
      // createValues built the new-buyer shape; its type is the wider create union.
      buyer = { quickAdd: checked.input as QuickAdd }
    } else {
      if (!buyerId) {
        setProblems({ buyer: 'Choose the buyer, or add them' })
        return focusFirst(id)
      }
      buyer = { contactId: buyerId }
    }
    try {
      await actions.reserve({ unitId: unit.id, buyer, note })
      ;(onReserved ?? onDone)()
    } catch (error) {
      if (!quick.refused(error)) setRefusal(apiErrorMessage(error))
    }
  }

  return (
    <form
      noValidate
      aria-labelledby={`${id}-h`}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      data-form={id}
      className="flex flex-col gap-4 rounded-[10px] border p-4"
    >
      {/* A fixed buyer comes from a sheet that already says "Reserve A-14". */}
      <h3 id={`${id}-h`} className={buyer ? 'sr-only' : 'font-semibold text-sm'}>
        Reserve {unit.number}
      </h3>
      {buyer ? (
        <p className="flex flex-col gap-0.5 text-sm">
          <span className="font-medium text-muted-foreground text-xs">Buyer</span>
          <span className="font-semibold">{buyer.name}</span>
        </p>
      ) : adding ? (
        <QuickAddBuyer
          id={id}
          q={quick}
          onUsed={(contactId, name) => {
            setAdding(false)
            picker.setText(name)
            setBuyerId(contactId)
          }}
        />
      ) : (
        <PickList
          label="Buyer"
          placeholder="Name, phone or email"
          text={picker.text}
          onText={(t) => {
            picker.setText(t)
            setProblems({})
          }}
          options={picker.options}
          picked={buyerId}
          onPick={(b) => {
            setBuyerId(b)
            setProblems({})
          }}
          searching={picker.searching}
          none={
            picker.q.length < 2
              ? 'Type at least 2 letters of their name, phone or email.'
              : 'No buyers match.'
          }
          error={problems.buyer}
        />
      )}
      {!buyer && (
        <Button
          type="button"
          variant="link"
          onClick={() => setAdding((a) => !a)}
          className="h-auto self-start p-0 max-md:min-h-11"
        >
          {adding ? 'Find an existing buyer' : 'New buyer'}
        </Button>
      )}
      <Field>
        <FieldLabel htmlFor={`${id}-note`}>Note (optional)</FieldLabel>
        <Textarea
          id={`${id}-note`}
          rows={2}
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      {refusal && (
        <p role="alert" className="text-[13px] text-destructive">
          {refusal}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="submit"
          disabled={actions.busy !== null || !online}
          aria-busy={actions.busy === 'reserve' || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {actions.busy === 'reserve' && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {hours ? `Reserve for ${hoursText(hours)}` : 'Reserve'}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone} className="max-md:h-11">
          Cancel
        </Button>
        {until && (
          <span className="w-full text-[13px] text-muted-foreground tabular-nums">
            Held until {until}
          </span>
        )}
      </div>
    </form>
  )
}
