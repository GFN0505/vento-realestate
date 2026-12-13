import { useQuery } from '@tanstack/react-query'
import { TEMPLATE_NAME_MAX } from '@vento/shared'
import type { ComponentProps } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { projectOptionsQuery } from '@/features/projects/projects-queries'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { RadioChips } from '@/features/vendors/pick-chips'
import { cn } from '@/lib/utils'
import type { PlanValues } from './plan-values'
import { PLANS_COPY } from './plans-words'

export const PLAN_FORM_ID = 'plan'
const fid = (key: string) => `${PLAN_FORM_ID}-${key}`

type Props = {
  values: PlanValues
  problems: Record<string, string>
  onChange: (patch: Partial<PlanValues>) => void
  autoFocusName: boolean
}

/** The plan sheet's fields (board PlanTemplates' sheet; payments spec *UI copy*). */
export function PlanFields({ values, problems, onChange, autoFocusName }: Props) {
  return (
    <div className="flex flex-col gap-4">
      <Field
        id="name"
        label={PLANS_COPY.name}
        // The limit is visible as they type; a longer paste is kept and the error says so.
        hint={
          <span className="tabular-nums">{`${values.name.length} of ${TEMPLATE_NAME_MAX} characters`}</span>
        }
        error={problems.name}
      >
        <Input
          {...common('name', problems.name, true)}
          value={values.name}
          autoComplete="off"
          placeholder="24 months"
          autoFocus={autoFocusName}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </Field>
      <div className="grid grid-cols-2 items-start gap-4">
        <Field id="depositMinPercent" label={PLANS_COPY.deposit} error={problems.depositMinPercent}>
          <Suffix suffix="%">
            <Input
              {...common('depositMinPercent', problems.depositMinPercent)}
              inputMode="decimal"
              value={values.depositMinPercent}
              onChange={(e) => onChange({ depositMinPercent: e.target.value })}
            />
          </Suffix>
        </Field>
        <Field id="maxMonths" label={PLANS_COPY.months} error={problems.maxMonths}>
          <Input
            {...common('maxMonths', problems.maxMonths)}
            inputMode="numeric"
            value={values.maxMonths}
            onChange={(e) => onChange({ maxMonths: e.target.value })}
          />
        </Field>
      </div>
      <p className="-mt-2 text-muted-foreground text-xs">{PLANS_COPY.outrightHint}</p>
      <Field
        id="priceChangePercent"
        label={PLANS_COPY.priceChange}
        hint={PLANS_COPY.priceChangeHint}
        error={problems.priceChangePercent}
      >
        <Suffix suffix="%" className="max-w-40">
          <Input
            {...common('priceChangePercent', problems.priceChangePercent, true)}
            inputMode="text"
            value={values.priceChangePercent}
            onChange={(e) => onChange({ priceChangePercent: e.target.value })}
          />
        </Suffix>
      </Field>
      <Projects values={values} error={problems.projectIds} onChange={onChange} />
      <div className="flex items-start justify-between gap-4 rounded-lg border px-3.5 py-3">
        <div className="flex flex-col gap-0.5">
          <Label htmlFor={fid('isDefault')} className="font-semibold text-[13px]">
            {PLANS_COPY.isDefault}
          </Label>
          <p className="text-muted-foreground text-xs">{PLANS_COPY.isDefaultHint}</p>
        </div>
        <Switch
          id={fid('isDefault')}
          checked={values.isDefault}
          onCheckedChange={(isDefault) => onChange({ isDefault })}
        />
      </div>
    </div>
  )
}

function Projects({
  values,
  error,
  onChange,
}: Omit<Props, 'problems' | 'autoFocusName'> & { error?: string }) {
  const options = useQuery({
    ...projectOptionsQuery(undefined),
    enabled: values.projects !== 'all',
  })
  const chosen = values.projects === 'all' ? [] : values.projects
  return (
    <div id={fid('projectIds')} tabIndex={-1} className="flex flex-col gap-2 outline-hidden">
      <RadioChips
        id={fid('projects-mode')}
        legend={PLANS_COPY.projects}
        options={[
          { value: 'all', label: PLANS_COPY.allProjects },
          { value: 'chosen', label: PLANS_COPY.chosenProjects },
        ]}
        value={values.projects === 'all' ? 'all' : 'chosen'}
        onChange={(v) => onChange({ projects: v === 'all' ? 'all' : chosen })}
        error={error}
      />
      {values.projects !== 'all' &&
        (!options.data ? (
          <Skeleton aria-hidden className="h-28 w-full rounded-lg" />
        ) : options.data.items.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">{PLANS_COPY.noProjects}</p>
        ) : (
          <fieldset className="flex max-h-64 flex-col overflow-y-auto rounded-lg border">
            <legend className="sr-only">{PLANS_COPY.chosenProjects}</legend>
            {options.data.items.map((p) => (
              <label
                key={p.id}
                htmlFor={fid(`project-${p.id}`)}
                className="flex min-h-11 cursor-pointer items-center gap-3 border-b px-3.5 text-[13px] last:border-b-0 hover:bg-muted/50"
              >
                <Checkbox
                  id={fid(`project-${p.id}`)}
                  checked={chosen.includes(p.id)}
                  onCheckedChange={(on) =>
                    onChange({
                      projects: on ? [...chosen, p.id] : chosen.filter((id) => id !== p.id),
                    })
                  }
                />
                <span className="min-w-0 truncate">{p.name}</span>
              </label>
            ))}
          </fieldset>
        ))}
    </div>
  )
}

const common = (key: string, error?: string, hint = false) => ({
  id: fid(key),
  name: key,
  autoComplete: 'off',
  ...describedBy(fid(key), error, hint),
})

function Field({ id, ...rest }: Omit<ComponentProps<typeof LabeledField>, 'id'> & { id: string }) {
  return <LabeledField id={fid(id)} {...rest} />
}

function Suffix({
  suffix,
  children,
  className,
}: {
  suffix: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('relative', className)}>
      {children}
      <span
        aria-hidden
        className="-translate-y-1/2 pointer-events-none absolute top-1/2 right-3 text-muted-foreground text-sm"
      >
        {suffix}
      </span>
    </div>
  )
}
