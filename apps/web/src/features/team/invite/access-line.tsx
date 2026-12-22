import type { Entity } from '@vento/shared'
import { useState } from 'react'
import type { AccessValue } from '../access-choice'
import { EntityAccessField } from '../entity-access-field'
import type { ProjectChoice } from '../project-access-field'

type Props = {
  value: AccessValue
  onChange: (value: AccessValue) => void
  entities: readonly Pick<Entity, 'id' | 'name'>[] | undefined
  limits: readonly string[] | null
  /** "Some projects", when Projects is available to the granter (decision 0030). */
  projects: ProjectChoice | null
  /** Project names, for the closed line ("Victoria Gardens Phase 2"). */
  projectNames: ReadonlyMap<string, string>
  error: string | null
}

const HINT = 'Invite people who need different access in separate batches.'

function labelOf(
  value: AccessValue,
  chosen: readonly Pick<Entity, 'name'>[],
  projectNames: ReadonlyMap<string, string>,
): string {
  if (value.mode === 'projects') {
    const [only] = value.projectIds
    return value.projectIds.length === 1 && only
      ? (projectNames.get(only) ?? '1 project')
      : `${value.projectIds.length} projects`
  }
  if (value.mode === 'all') return 'All companies'
  return chosen.length === 1 ? (chosen[0]?.name ?? '') : `${chosen.length} companies`
}

/**
 * Access, quiet by default: nothing with a single company and no projects to choose, else one
 * line "Access: All companies · Change" that opens the choice. It opens by itself when there's a
 * problem.
 */
export function AccessLine({
  value,
  onChange,
  entities,
  limits,
  projects,
  projectNames,
  error,
}: Props) {
  const [open, setOpen] = useState(false)
  if (!entities) return null
  const choices = limits ? entities.filter((e) => limits.includes(e.id)) : entities
  // A granter limited to one project has nothing to choose: the line names it.
  const changeable = choices.length > 1 || (projects?.canPick && projects.limits?.length !== 1)
  if (!changeable && !limits && !projects?.limits) return null

  if (open || error) {
    return (
      <EntityAccessField
        name="invite-entities"
        value={value}
        onChange={onChange}
        entities={entities}
        limits={limits}
        projects={projects}
        error={error}
        hint={value.mode === 'some' ? HINT : undefined}
      />
    )
  }
  const label = labelOf(
    value,
    choices.filter((e) => value.ids.includes(e.id)),
    projectNames,
  )
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-[13px]">
      <span className="text-muted-foreground">Access:</span>
      <span className="truncate font-medium" title={label}>
        {label}
      </span>
      {changeable && (
        <>
          <span aria-hidden className="text-muted-foreground">
            ·
          </span>
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label={`Change access, now ${label}`}
            className="rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
          >
            Change
          </button>
        </>
      )}
    </p>
  )
}
