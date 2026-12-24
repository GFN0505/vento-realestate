import {
  ACCOUNT_CLASS_LABELS,
  ACCOUNT_CLASSES,
  ACCOUNT_SUBTYPE_CLASS,
  type AccountClass,
  type AccountSubtype,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { type UseFormReturn, useWatch } from 'react-hook-form'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { SUBTYPE_LABELS } from './chart-words'
import { subtypesOf } from './code-defaults'

export type NewAccountValues = {
  code: string
  name: string
  class: AccountClass
  subtype: AccountSubtype
}

type Props = {
  form: UseFormReturn<NewAccountValues>
  fid: (key: keyof NewAccountValues) => string
  /** Someone chose: the code stops changing them. */
  onPicked: () => void
}

/**
 * Class and Type, side by side from `sm`. Both controlled: Type's options change with the class,
 * and a select only shows a value its options already have.
 */
export function ClassTypeFields({ form, fid, onPicked }: Props) {
  const cls = useWatch({ control: form.control, name: 'class' })
  const subtype = useWatch({ control: form.control, name: 'subtype' })
  const { errors } = form.formState
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <LabeledField id={fid('class')} label="Class" error={errors.class?.message}>
        <NativeSelect
          id={fid('class')}
          name="class"
          value={cls}
          onChange={(e) => {
            onPicked()
            const next = ACCOUNT_CLASSES.find((c) => c === e.target.value) ?? cls
            form.setValue('class', next, { shouldDirty: true })
            // A type from another class goes; the class's first comes in.
            if (ACCOUNT_SUBTYPE_CLASS[subtype] !== next) {
              form.setValue('subtype', subtypesOf(next)[0] ?? subtype, { shouldDirty: true })
            }
          }}
          {...describedBy(fid('class'), errors.class?.message)}
        >
          {ACCOUNT_CLASSES.map((c) => (
            <option key={c} value={c}>
              {ACCOUNT_CLASS_LABELS[c]}
            </option>
          ))}
        </NativeSelect>
      </LabeledField>
      <LabeledField id={fid('subtype')} label="Type" error={errors.subtype?.message}>
        <NativeSelect
          id={fid('subtype')}
          name="subtype"
          value={subtype}
          onChange={(e) => {
            onPicked()
            const next = subtypesOf(cls).find((s) => s === e.target.value) ?? subtype
            form.setValue('subtype', next, { shouldDirty: true, shouldValidate: true })
          }}
          {...describedBy(fid('subtype'), errors.subtype?.message)}
        >
          {subtypesOf(cls).map((s) => (
            <option key={s} value={s}>
              {SUBTYPE_LABELS[s]}
            </option>
          ))}
        </NativeSelect>
      </LabeledField>
    </div>
  )
}
