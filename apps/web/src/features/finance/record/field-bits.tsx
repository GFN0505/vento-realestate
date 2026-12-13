import type { ComponentProps } from 'react'
import { describedBy, LabeledField } from '@/features/sales/form-parts'

/* Record receipt's field ids and labelled wrapper, shared by the fields and the FX block. */

export const RECORD_FORM_ID = 'record'
export const fid = (key: string) => `${RECORD_FORM_ID}-${key}`

export const common = (key: string, error?: string, hint = false) => ({
  id: fid(key),
  name: key,
  autoComplete: 'off',
  ...describedBy(fid(key), error, hint),
})

export function Field({
  id,
  ...rest
}: Omit<ComponentProps<typeof LabeledField>, 'id'> & { id: string }) {
  return <LabeledField id={fid(id)} {...rest} />
}
