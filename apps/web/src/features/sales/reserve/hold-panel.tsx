import { useQuery } from '@tanstack/react-query'
import type { ReservationView } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { LoaderCircleIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { salesSettingsQuery } from '../units/units-queries'
import { useHoldActions } from './hold-actions'
import { heldUntilText, holdLine, hoursText } from './hold-words'

/**
 * A unit's hold (spec *Reserve a unit*): who it's for and when it ends, who made it, and **Extend
 * hold** (once, with Why?) and **Release** (Undo). Someone else's hold is released only by a
 * person who approves sales; the server decides, this only shows its answer.
 */
export function HoldPanel({ hold }: { hold: ReservationView }) {
  const id = useId()
  const online = useOnline()
  const actions = useHoldActions()
  const settings = useQuery(salesSettingsQuery())
  const [extending, setExtending] = useState(false)
  const [why, setWhy] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const hours = settings.data?.holdHours
  const submit = async () => {
    if (why.trim().length < 3) return setProblem('Say why, in a few words')
    try {
      await actions.extend(hold, why.trim())
      setExtending(false)
      setWhy('')
    } catch (error) {
      setProblem(apiErrorMessage(error))
    }
  }
  return (
    <section
      aria-labelledby={`${id}-h`}
      className="flex flex-col gap-3 rounded-[10px] border bg-card px-4 py-3.5"
    >
      <div className="flex flex-col gap-0.5">
        <h3 id={`${id}-h`} className="font-semibold text-sm">
          {holdLine(hold)}
        </h3>
        <p className="text-[13px] text-muted-foreground tabular-nums">
          Until {heldUntilText(hold.heldUntil)} · by {hold.createdByName}
          {hold.extension && ` · extended by ${hold.extension.byName}`}
        </p>
        {hold.note && <p className="text-[13px]">{hold.note}</p>}
        {hold.approvalRequestId && (
          <p className="text-[13px] text-muted-foreground">
            Held while a discount waits for approval.
          </p>
        )}
      </div>
      {extending ? (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
          className="flex flex-col gap-3"
        >
          <Field data-invalid={!!problem}>
            <FieldLabel htmlFor={`${id}-why`}>Why extend it?</FieldLabel>
            <Input
              id={`${id}-why`}
              autoFocus
              maxLength={300}
              value={why}
              placeholder="e.g. Buyer's transfer clears Monday"
              onChange={(e) => {
                setWhy(e.target.value)
                setProblem(null)
              }}
              aria-invalid={!!problem}
              aria-describedby={problem ? `${id}-why-error` : undefined}
            />
            <FieldError id={`${id}-why-error`}>{problem}</FieldError>
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button
              type="submit"
              disabled={actions.busy !== null || !online}
              aria-busy={actions.busy === 'extend' || undefined}
              className="max-md:h-11 max-md:flex-1"
            >
              {actions.busy === 'extend' && (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              )}
              {hours ? `Extend by ${hoursText(hours)}` : 'Extend hold'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setExtending(false)}
              className="max-md:h-11"
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {hold.can.extend && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setExtending(true)}
              className="max-md:h-11"
            >
              Extend hold
            </Button>
          )}
          {hold.can.release && (
            <Button
              variant="outline"
              size="sm"
              disabled={actions.busy !== null || !online}
              aria-busy={actions.busy === 'release' || undefined}
              onClick={() => void actions.release(hold)}
              className="max-md:h-11"
            >
              {actions.busy === 'release' && (
                <LoaderCircleIcon aria-hidden className="animate-spin" />
              )}
              Release
            </Button>
          )}
          {!hold.can.release && !hold.approvalRequestId && (
            <p className="text-[13px] text-muted-foreground">
              Held by {hold.createdByName}. Ask them to release it or start the subscription, or
              pick another unit.
            </p>
          )}
          {hold.extension && !hold.can.extend && (
            <p className="text-[13px] text-muted-foreground">
              Extended once already: "{hold.extension.reason}"
            </p>
          )}
        </div>
      )}
    </section>
  )
}
