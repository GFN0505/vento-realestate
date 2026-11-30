import type { Entity } from '@vento/shared'
import type { ReactNode } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { FieldDescription, FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Skeleton } from '@/components/ui/skeleton'
import type { AccessMode } from './access-choice'
import { ProjectAccessField, type ProjectChoice } from './project-access-field'

/** Company access alone (approval rules). Team's value also carries projects (`AccessValue`). */
export type EntityAccessValue = { mode: 'all' | 'some'; ids: readonly string[] }

type Value = { mode: AccessMode; ids: readonly string[]; projectIds?: readonly string[] }

type Props<V extends Value> = {
  /** Stable prefix for ids (one field per sheet). */
  name: string
  value: V
  onChange: (value: V) => void
  /** Active entities the viewer can see (already limited by the server). */
  entities: readonly Pick<Entity, 'id' | 'name'>[] | undefined
  /** The granter's own limit; null = all entities. */
  limits: readonly string[] | null
  error?: string | null
  hint?: string
  /** The legend: "Access" on Team; "Companies" on an approval rule. */
  legend?: string
  /** Team only: offers "Some projects" (decision 0030). */
  projects?: ProjectChoice | null
}

const PROJECTS_NOTE =
  "In Projects they'll see only these. Elsewhere they'll see these projects' companies."

const rowClass =
  'flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 text-sm hover:bg-muted max-md:min-h-11'

/**
 * Access for an invitation or a member, one kind at a time (spec "Entity access", decision 0030):
 * All companies, Some companies or Some projects. A granter limited to some companies never sees
 * "All companies"; one limited to one company sees it as fixed text; one limited to projects
 * only gives projects.
 */
export function EntityAccessField<V extends Value>({
  name,
  value,
  onChange,
  entities,
  limits,
  error,
  hint,
  legend,
  projects,
}: Props<V>) {
  // One word for both kinds, whether or not Projects is available (design CHANGES 2026-11-30).
  const title = legend ?? 'Access'
  const set = (patch: Partial<Value>) => onChange({ ...value, ...patch } as V)
  if (!entities) {
    return (
      <FieldSet>
        <FieldLegend className="text-foreground text-sm">{title}</FieldLegend>
        <Skeleton className="h-16 w-full" />
      </FieldSet>
    )
  }
  const errorId = `${name}-error`
  const projectList = projects && (
    <ProjectAccessField
      name={`${name}-projects`}
      value={value.projectIds ?? []}
      onChange={(projectIds) => set({ mode: 'projects', projectIds })}
      choice={projects}
      error={value.mode === 'projects' ? error : null}
    />
  )
  const footer = (
    <>
      <FieldError id={errorId}>{error}</FieldError>
      {value.mode === 'projects' ? (
        <FieldDescription>{PROJECTS_NOTE}</FieldDescription>
      ) : (
        hint && <FieldDescription>{hint}</FieldDescription>
      )}
    </>
  )

  // Limited to projects: only projects can be given.
  if (projects?.limits) {
    return (
      <FieldSet data-access-field aria-describedby={error ? errorId : undefined}>
        <FieldLegend className="mb-0 text-foreground text-sm">Project access</FieldLegend>
        {projectList}
        {footer}
      </FieldSet>
    )
  }

  const only = limits?.length === 1 ? entities.find((e) => e.id === limits[0]) : undefined
  if (only && !projects) {
    return (
      <div className="flex flex-col gap-1">
        <span className="font-semibold text-sm">{title}</span>
        <span className="text-sm">{only.name}</span>
      </div>
    )
  }

  const toggle = (id: string, on: boolean) =>
    set({ mode: 'some', ids: on ? [...value.ids, id] : value.ids.filter((x) => x !== id) })
  const list = (
    <ul aria-label="Companies" className="flex flex-col gap-0.5">
      {entities.map((entity) => (
        <li key={entity.id}>
          <label htmlFor={`${name}-${entity.id}`} className={rowClass}>
            <Checkbox
              id={`${name}-${entity.id}`}
              checked={value.ids.includes(entity.id)}
              onCheckedChange={(on) => toggle(entity.id, on === true)}
              aria-invalid={error && value.mode === 'some' ? true : undefined}
            />
            {entity.name}
          </label>
        </li>
      ))}
    </ul>
  )
  if (limits && !projects) {
    return (
      <FieldSet data-access-field aria-describedby={error ? errorId : undefined}>
        <FieldLegend className="mb-0 text-foreground text-sm">{title}</FieldLegend>
        {list}
        {footer}
      </FieldSet>
    )
  }

  // A granter limited to one company gives it whole, by name; else the companies to tick.
  const modes: { mode: AccessMode; label: string; panel?: ReactNode }[] = [
    ...(limits ? [] : [{ mode: 'all' as const, label: 'All companies' }]),
    only
      ? { mode: 'some', label: only.name }
      : { mode: 'some', label: 'Some companies', panel: list },
    ...(projects
      ? [{ mode: 'projects' as const, label: 'Some projects', panel: projectList }]
      : []),
  ]
  const pick = (mode: AccessMode) =>
    set(only && mode === 'some' ? { mode, ids: [only.id] } : { mode })
  return (
    <FieldSet data-access-field aria-describedby={error ? errorId : undefined}>
      <FieldLegend className="mb-0 text-foreground text-sm">{title}</FieldLegend>
      <RadioGroup
        value={value.mode}
        onValueChange={(mode) => pick(mode as AccessMode)}
        className="gap-1"
      >
        {modes.map(({ mode, label, panel }) => (
          <div key={mode} className="flex flex-col gap-1">
            <label htmlFor={`${name}-${mode}`} className={rowClass}>
              <RadioGroupItem
                id={`${name}-${mode}`}
                value={mode}
                aria-invalid={error && value.mode === mode && !panel ? true : undefined}
              />
              {label}
            </label>
            {value.mode === mode && panel && <div className="ml-7 border-l pl-2">{panel}</div>}
          </div>
        ))}
      </RadioGroup>
      {footer}
    </FieldSet>
  )
}
