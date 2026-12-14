import type { OfferedPlanTemplate } from '@vento/shared'
import { NativeSelect } from '@/components/native-select'
import { Button } from '@/components/ui/button'
import { describedBy, LabeledField } from '../form-parts'
import type { InterestOption } from './use-send-options'

type Project = { id: string; name: string }

/** The project sets the company, its branding and its form. */
export function ProjectField({
  id,
  projects,
  value,
  error,
  onChange,
}: {
  id: string
  projects: readonly Project[]
  value: string
  error?: string
  onChange: (projectId: string) => void
}) {
  return (
    <LabeledField id={id} label="Project" error={error}>
      <NativeSelect
        id={id}
        name="project"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...describedBy(id, error)}
      >
        {value === '' && <option value="">Choose a project</option>}
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
    </LabeledField>
  )
}

const firstOption = (loaded: boolean, noProject: boolean) =>
  noProject ? 'Choose a project first' : loaded ? 'Not sure yet' : 'Loading…'

/** The choices haven't come: say so in the select, with Try again when they failed. */
function Waiting({ failed, onRetry }: { failed: boolean; onRetry?: () => void }) {
  if (!failed) return null
  return (
    <div className="flex items-center gap-2 text-muted-foreground text-xs">
      <span role="alert">These couldn't load.</span>
      {onRetry && (
        <Button type="button" variant="link" size="sm" onClick={onRetry} className="h-auto p-0">
          Try again
        </Button>
      )}
    </div>
  )
}

/**
 * A home type or a unit they're considering, from what's for sale on the project now (the price
 * sheet's rule). A type is the safer pick when they haven't chosen a unit.
 */
export function InterestField({
  id,
  value,
  options,
  failed,
  noProject,
  error,
  onRetry,
  onChange,
}: {
  id: string
  value: string
  options: { types: InterestOption[]; units: InterestOption[] } | null
  failed: boolean
  noProject: boolean
  error?: string
  onRetry: () => void
  onChange: (value: string) => void
}) {
  const none = options && options.types.length === 0
  return (
    <LabeledField
      id={id}
      label="Interested in (optional)"
      error={error}
      hint={none ? 'Nothing is for sale on this project now.' : undefined}
    >
      <NativeSelect
        id={id}
        name="interest"
        value={value}
        disabled={!options || none === true}
        onChange={(e) => onChange(e.target.value)}
        {...describedBy(id, error, Boolean(none))}
      >
        <option value="">{firstOption(Boolean(options), noProject)}</option>
        {/* What the page named, until the choices arrive. */}
        {value !== '' && !options && <option value={value}>Loading…</option>}
        {options && options.types.length > 0 && (
          <optgroup label="Home types">
            {options.types.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </optgroup>
        )}
        {options && options.units.length > 0 && (
          <optgroup label="Units">
            {options.units.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </optgroup>
        )}
      </NativeSelect>
      <Waiting failed={failed} onRetry={onRetry} />
    </LabeledField>
  )
}

/** A payment plan the project offers. */
export function PlanField({
  id,
  value,
  plans,
  failed,
  noProject,
  onChange,
}: {
  id: string
  value: string
  plans: readonly OfferedPlanTemplate[] | null
  failed: boolean
  noProject: boolean
  onChange: (planId: string) => void
}) {
  const none = plans?.length === 0
  return (
    <LabeledField
      id={id}
      label="Plan (optional)"
      hint={none ? 'This project offers no payment plans yet.' : undefined}
    >
      <NativeSelect
        id={id}
        name="plan"
        value={value}
        disabled={!plans || none === true}
        onChange={(e) => onChange(e.target.value)}
        {...describedBy(id, null, Boolean(none))}
      >
        <option value="">{firstOption(Boolean(plans), noProject)}</option>
        {value !== '' && !plans && <option value={value}>Loading…</option>}
        {plans?.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
      <Waiting failed={failed} />
    </LabeledField>
  )
}
