import { alwaysBlocksMessage } from '@vento/shared'
import { LockIcon } from 'lucide-react'
import { useId } from 'react'
import { Controller, type UseFormReturn, useWatch } from 'react-hook-form'
import { Switch } from '@/components/ui/switch'
import {
  blocksSales,
  type EncumbranceContext,
  type EncumbranceFormValues,
} from './encumbrance-values'

/**
 * **Block sales on this parcel's units** (spec question 2): locked on for a court order, caveat,
 * lien or family dispute, saying so; a switch, off, for a mortgage. Fixed once recorded.
 */
export function BlockSalesField({
  form,
}: {
  form: UseFormReturn<EncumbranceFormValues, EncumbranceContext>
}) {
  const id = useId()
  const [type, chosen] = useWatch({ control: form.control, name: ['type', 'blocksSales'] })
  const locked = type !== 'mortgage'
  const on = blocksSales({ type, blocksSales: chosen })
  const hint = !type
    ? 'Every type except a mortgage always blocks sales.'
    : locked
      ? alwaysBlocksMessage(type)
      : on
        ? 'New reservations and subscriptions on its units are refused until it’s cleared.'
        : 'Most construction mortgages allow sales with the lender’s release.'

  return (
    <div className="flex items-start gap-3 rounded-[10px] border bg-muted/30 px-3.5 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={`${id}-block`} className="cursor-pointer font-semibold text-[13px]">
          Block sales on this parcel's units
        </label>
        <p id={`${id}-hint`} className="flex items-start gap-1.5 text-muted-foreground text-xs">
          {locked && <LockIcon aria-hidden className="mt-px size-3 shrink-0" />}
          {hint}
        </p>
      </div>
      <Controller
        control={form.control}
        name="blocksSales"
        render={({ field }) => (
          <Switch
            id={`${id}-block`}
            name={field.name}
            ref={field.ref}
            checked={on}
            disabled={locked}
            aria-describedby={`${id}-hint`}
            onCheckedChange={(checked) => field.onChange(checked)}
            onBlur={field.onBlur}
            className="mt-0.5"
          />
        )}
      />
    </div>
  )
}
