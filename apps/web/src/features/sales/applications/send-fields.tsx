import type { OfferedPlanTemplate } from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Button } from '@vento/ui/ui/button'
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

const firstOption = (loaded: boolean, failed: boolean) =>
  failed ? "Couldn't load" : loaded ? 'Not sure yet' : 'Loading…'

/** The choices failed: say which, with Try again for that one. */
function Failed({ id, what, onRetry }: { id: string; what: string; onRetry: () => void }) {
  return (
    <div className="flex items-center gap-2 text-muted-foreground text-xs">
      <span id={`${id}-failed`} role="alert">
        {what} couldn't load.
      </span>
      <Button type="button" variant="link" size="sm" onClick={onRetry} className="h-auto p-0">
        Try again
      </Button>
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
  dropped,
  error,
  onRetry,
  onChange,
}: {
  id: string
  value: string
  options: { types: InterestOption[]; units: InterestOption[] } | null
  failed: boolean
  /** The unit the page named, left out because it can't be offered now. */
  dropped: string | null
  error?: string
  onRetry: () => void
  onChange: (value: string) => void
}) {
  const none = options && options.types.length === 0
  const hint = none
    ? 'Nothing is for sale on this project now.'
    : dropped !== null
      ? `${dropped || 'That unit'} can't be offered now, so it's left out.`
      : undefined
  return (
    <LabeledField id={id} label="Interested in (optional)" error={error} hint={hint}>
      <NativeSelect
        id={id}
        name="interest"
        value={value}
        disabled={!options || none === true}
        onChange={(e) => onChange(e.target.value)}
        {...describedBy(id, error, Boolean(hint))}
      >
        <option value="">{firstOption(Boolean(options), failed)}</option>
        {/* What the page named, until the choices arrive. */}
        {value !== '' && !options && !failed && <option value={value}>Loading…</option>}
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
      {failed && <Failed id={id} what="Units" onRetry={onRetry} />}
    </LabeledField>
  )
}

/** A payment plan the project offers. */
export function PlanField({
  id,
  value,
  plans,
  failed,
  error,
  onRetry,
  onChange,
}: {
  id: string
  value: string
  plans: readonly OfferedPlanTemplate[] | null
  failed: boolean
  error?: string
  onRetry: () => void
  onChange: (planId: string) => void
}) {
  const none = plans?.length === 0
  return (
    <LabeledField
      id={id}
      label="Plan (optional)"
      error={error}
      hint={none ? 'This project offers no payment plans yet.' : undefined}
    >
      <NativeSelect
        id={id}
        name="plan"
        value={value}
        disabled={!plans || none === true}
        onChange={(e) => onChange(e.target.value)}
        {...describedBy(id, error, Boolean(none))}
      >
        <option value="">{firstOption(Boolean(plans), failed)}</option>
        {value !== '' && !plans && !failed && <option value={value}>Loading…</option>}
        {plans?.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
      {failed && <Failed id={id} what="Plans" onRetry={onRetry} />}
    </LabeledField>
  )
}
