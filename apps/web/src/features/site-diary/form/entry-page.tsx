import { Link } from '@tanstack/react-router'
import type { DiarySetup } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { useOnline } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { Building2Icon } from 'lucide-react'
import { useState } from 'react'
import type { EntrySetup } from '../setup/load-setup'
import { EntryForm } from './entry-form'
import { type EntryFormValues, newEntryValues } from './entry-values'
import { lastArea, lastProject } from './remember'

type Search = { project?: string; area?: string }

/** The project and area to start from: the link's, else the last used on this phone. */
export function startingValues(
  setup: DiarySetup,
  userId: string,
  search: Search,
  today: string,
): EntryFormValues {
  const byId = (id: string | null | undefined) => setup.projects.find((p) => p.id === id)
  const project = byId(search.project) ?? byId(lastProject(userId)) ?? setup.projects[0]
  const has = (id: string | null | undefined) =>
    id === '' || (id != null && project?.areas.some((a) => a.id === id))
  const remembered = project ? lastArea(userId, project.id) : null
  const areaId = has(search.area) ? (search.area ?? '') : has(remembered) ? (remembered ?? '') : ''
  return newEntryValues({ project, areaId, today })
}

/** /diary/new on every screen (plan question 4): one 640 px column on desktop. */
export function EntryPage({ data, search }: { data: EntrySetup; search: Search }) {
  const online = useOnline()
  const { setup, owner } = data
  const [initial] = useState(() => startingValues(setup, owner.userId, search, todayInLagos()))
  const start = setup.projects.find((p) => p.id === initial.projectId)
  const [where, setWhere] = useState({
    project: start?.name ?? '',
    area: start?.areas.find((a) => a.id === initial.areaId)?.name ?? null,
  })

  return (
    <div className="mx-auto flex w-full max-w-[640px] flex-col gap-5">
      <header className="flex flex-col gap-0.5">
        <h1 className="font-heading font-semibold text-2xl tracking-[-0.02em]">New diary entry</h1>
        {start && (
          <p className="truncate text-muted-foreground text-sm">
            {where.project} · {where.area ?? 'Site-wide'}
          </p>
        )}
      </header>
      {setup.projects.length === 0 ? (
        <EmptyState
          icon={Building2Icon}
          action={
            online && (
              <Button asChild variant="outline">
                <Link to="/projects">Go to Projects</Link>
              </Button>
            )
          }
        >
          No open projects to write a diary for. A project shows here once it's in your access and
          not archived.
        </EmptyState>
      ) : (
        <EntryForm
          setup={setup}
          owner={owner}
          initial={initial}
          onWhereChange={(project, area) => setWhere({ project, area })}
        />
      )}
    </div>
  )
}
