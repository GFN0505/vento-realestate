import type { ComponentProps } from 'react'
import { Input } from '@/components/ui/input'
import { FieldError } from '../site-diary/form/choice-chips'
import type { GoodsState } from './use-goods-values'

const field = 'flex min-w-0 flex-col gap-1.5'
const label = 'font-semibold text-[13px]'

/** Delivery note number and Signed for by: a labelled input with its problem under it. */
export function TextField({
  form,
  name,
  label: text,
  optional = false,
  input,
}: {
  form: GoodsState
  name: 'deliveryNoteNumber' | 'signedForBy'
  label: string
  optional?: boolean
  input: ComponentProps<typeof Input>
}) {
  const id = `goods-${name}`
  const problem = form.shown(name)
  return (
    <div className={field}>
      <label htmlFor={id} className={label}>
        {text}
        {optional && <span className="font-normal text-muted-foreground"> (optional)</span>}
      </label>
      <Input
        id={id}
        name={name}
        autoComplete="off"
        {...input}
        value={form.values[name]}
        onChange={(e) => form.set({ [name]: e.target.value })}
        onBlur={() => form.blur(name)}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-error` : undefined}
        className="h-11"
      />
      <FieldError id={`${id}-error`} message={problem} />
    </div>
  )
}
