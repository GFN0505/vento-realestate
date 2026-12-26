import { useQuery } from '@tanstack/react-query'
import { NativeSelect } from '@vento/ui/components/native-select'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { LabeledField } from '@/features/sales/form-parts'
import { orpc } from '@/lib/orpc'
import { lineFieldId, lineFieldProps } from './line-fields'
import type { LineValues } from './line-values'

/* The line's project and other company: the company's own projects, the group's other companies. */

type FieldProps = {
  entityId: string
  values: LineValues
  set: (patch: Partial<LineValues>) => void
  problems: Record<string, string>
  /** Keeps each journal line's ids apart; opening balances' one line by default. */
  formId?: string
}

export function ProjectField({
  entityId,
  required,
  values,
  set,
  problems,
  formId,
}: FieldProps & { required: boolean }) {
  const projects = useQuery(
    orpc.projects.options.queryOptions({
      input: { entityId, pageSize: 100 },
      staleTime: 60_000,
      retry: 1,
    }),
  )
  return (
    <LabeledField
      id={lineFieldId('projectId', formId)}
      label={required ? 'Project' : 'Project (optional)'}
      error={problems.projectId ?? (projects.isError ? "Projects couldn't load." : undefined)}
    >
      <NativeSelect
        {...lineFieldProps('projectId', problems.projectId, false, formId)}
        value={values.projectId}
        onChange={(e) => set({ projectId: e.target.value })}
        className="h-11"
      >
        <option value="">{required ? 'Pick the project' : 'No project'}</option>
        {projects.data?.items.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
    </LabeledField>
  )
}

export function OtherCompanyField({
  entityId,
  values,
  set,
  problems,
  formId,
  label = 'Other company',
}: FieldProps & { label?: string }) {
  const companies = useQuery(entitiesQuery()).data?.items.filter((c) => c.id !== entityId)
  return (
    <LabeledField
      id={lineFieldId('counterpartyEntityId', formId)}
      label={label}
      error={problems.counterpartyEntityId}
    >
      <NativeSelect
        {...lineFieldProps('counterpartyEntityId', problems.counterpartyEntityId, false, formId)}
        value={values.counterpartyEntityId}
        onChange={(e) => set({ counterpartyEntityId: e.target.value })}
        className="h-11"
      >
        <option value="">Pick the company</option>
        {companies?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </NativeSelect>
    </LabeledField>
  )
}
