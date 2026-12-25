import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { codeTakenMessage, createAccountInput } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { Field, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { client } from '@/lib/orpc'
import { chartCodesQuery, chartKey } from './chart-queries'
import { CHART_COPY, toastAdded } from './chart-words'
import { ClassTypeFields, type NewAccountValues } from './class-type-fields'
import { defaultsForCode, usedBy } from './code-defaults'
import { CodeHint } from './code-hint'
import { SheetActions } from './sheet-actions'

type Values = NewAccountValues

const FORM_ID = 'add-account'
const fid = (key: keyof Values) => `${FORM_ID}-${key}`
/** Most new accounts are running costs: 6xxx (the code changes it). */
const START: Values = { code: '', name: '', class: 'expense', subtype: 'operating_expense' }

/**
 * Add account: Code, Name, then Class and Type, pre-filled from the code's first digit and kept
 * editable. Enter submits; a taken or out-of-range code keeps focus on Code with the reason under it.
 */
export function AddAccountForm({ guard, onClose }: { guard: Guard; onClose: () => void }) {
  const queryClient = useQueryClient()
  const codes = useQuery(chartCodesQuery()).data
  const chart = codes ?? []
  const form = useForm<Values>({
    resolver: zodResolver(createAccountInput),
    defaultValues: START,
    // Checked on submit, then on blur: never mid-typing, so the hint under Code stays put.
    mode: 'onSubmit',
    reValidateMode: 'onBlur',
  })
  const { errors, isSubmitting, isDirty } = form.formState
  // Class and Type follow the code until someone picks them.
  const [picked, setPicked] = useState(false)
  const discard = useDiscard(isDirty, guard, onClose, 'sheet')
  const code = form.watch('code')

  const [serverError, setServerError] = useState<unknown>(null)
  const follow = (value: string) => {
    const next = picked ? null : defaultsForCode(value)
    if (!next) return
    form.setValue('class', next.class)
    form.setValue('subtype', next.subtype)
  }

  const submit = form.handleSubmit(async (values) => {
    setServerError(null)
    const taken = usedBy(values.code, chart)
    if (taken) {
      form.setError(
        'code',
        { message: codeTakenMessage(values.code, taken) },
        { shouldFocus: true },
      )
      return
    }
    if (!connection.isOnline()) return setServerError(new Error(OFFLINE_SAVE_ERROR))
    try {
      const saved = await client.accounting.chart.create(values)
      discard.saved()
      // Said and closed at once; the list catches up behind (a weak network never holds it).
      toast.success(toastAdded(saved))
      onClose()
      void queryClient.invalidateQueries({ queryKey: chartKey() })
    } catch (error) {
      const reason = errorReason(error)
      // The server's own words under Code, focus kept there; anything else above the button.
      if ((reason === 'code_taken' || reason === 'code_range') && error instanceof Error) {
        form.setError('code', { message: error.message }, { shouldFocus: true })
      } else setServerError(error)
    }
  })

  const codeField = form.register('code', {
    onChange: (e: { target: { value: string } }) => follow(e.target.value),
  })

  return (
    <form
      id={FORM_ID}
      noValidate
      onSubmit={(e) => void submit(e)}
      className="flex flex-1 flex-col gap-5"
    >
      <div className="flex flex-col gap-4">
        <Field data-invalid={errors.code ? true : undefined}>
          <FieldLabel htmlFor={fid('code')}>Code</FieldLabel>
          <Input
            id={fid('code')}
            {...codeField}
            inputMode="numeric"
            autoComplete="off"
            maxLength={4}
            enterKeyHint="next"
            placeholder="e.g. 6150"
            className="max-w-40 tabular-nums"
            aria-invalid={errors.code ? true : undefined}
            aria-describedby={
              errors.code ? `${fid('code')}-error ${fid('code')}-free` : `${fid('code')}-free`
            }
          />
          <CodeHint
            id={fid('code')}
            code={code}
            chart={codes}
            error={errors.code?.message}
            onUse={(free) => {
              // Clears a shown error; otherwise checked on submit like the rest.
              form.setValue('code', free, {
                shouldDirty: true,
                shouldValidate: Boolean(errors.code),
              })
              follow(free)
              form.setFocus('name')
            }}
          />
        </Field>
        <LabeledField id={fid('name')} label="Name" error={errors.name?.message}>
          <Input
            id={fid('name')}
            {...form.register('name')}
            autoComplete="off"
            autoCapitalize="sentences"
            enterKeyHint="done"
            placeholder="e.g. Site insurance"
            {...describedBy(fid('name'), errors.name?.message)}
          />
        </LabeledField>
        <ClassTypeFields form={form} fid={fid} onPicked={() => setPicked(true)} />
        <p className="text-muted-foreground text-xs">{CHART_COPY.addHint}</p>
      </div>
      <SheetActions
        pending={isSubmitting}
        error={serverError}
        label={CHART_COPY.add}
        onCancel={discard.cancel}
      />
      {discard.dialog}
    </form>
  )
}
