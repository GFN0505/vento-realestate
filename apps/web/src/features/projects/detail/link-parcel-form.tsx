import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ProjectDetail } from '@vento/shared'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { cn } from '@vento/ui/lib/utils'
import { Input } from '@vento/ui/ui/input'
import { MapPinIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { useDebouncedValue } from '@/lib/use-debounced-value'
import { candidateNotes } from '../parcel-notes'
import { parcelCandidatesQuery, refreshProject } from '../projects-queries'

/**
 * Link parcel (pattern): search the parcels the viewer can see; each shows what to know
 * (another company, not acquired, a court order, already on a project). Parcels with nothing to
 * know come first, then those with notes (they still link, spec question 6); one already on
 * this project is muted at the end with the reason. One tap links it, with Undo.
 */
export function LinkParcelForm({
  project,
  onClose,
}: {
  project: ProjectDetail
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [q, setQ] = useState('')
  const settled = useDebouncedValue(q.trim(), 250)
  const [busy, setBusy] = useState<string | null>(null)
  const results = useQuery(parcelCandidatesQuery(project.id, settled))
  const linked = new Set(project.parcels?.items.map((p) => p.parcelId))
  const found = results.data?.items ?? []
  const notesOf = (c: (typeof found)[number]) => candidateNotes(c, project.entity.name)
  const rows = [
    ...found.filter((c) => !linked.has(c.parcelId) && notesOf(c).length === 0),
    ...found.filter((c) => !linked.has(c.parcelId) && notesOf(c).length > 0),
    ...found.filter((c) => linked.has(c.parcelId)),
  ]

  async function link(parcelId: string, name: string) {
    setBusy(parcelId)
    try {
      refreshProject(
        queryClient,
        await client.projects.parcels.link({ projectId: project.id, parcelId }),
      )
      toast.success(`${name} linked`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void client.projects.parcels
              .unlink({ projectId: project.id, parcelId })
              .then((p) => refreshProject(queryClient, p), toastApiError),
        },
      })
      onClose()
    } catch (error) {
      toastApiError(error)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Input
        type="search"
        aria-label="Search parcels"
        placeholder="Search parcels by name or reference"
        autoFocus={hasFinePointer()}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <ul
        aria-busy={results.isFetching || undefined}
        className="flex flex-col divide-y rounded-lg border"
      >
        {results.isError && (
          <li className="px-3 py-3 text-[13px] text-muted-foreground" role="alert">
            Parcels couldn't load. Check your connection and try again.
          </li>
        )}
        {!results.isError && rows.length === 0 && (
          <li className="px-3 py-3 text-[13px] text-muted-foreground">
            {results.isPending ? 'Searching parcels…' : 'No parcels match.'}
          </li>
        )}
        {rows.map((c) => {
          const here = linked.has(c.parcelId)
          return (
            <li key={c.parcelId}>
              <button
                type="button"
                disabled={busy !== null}
                aria-disabled={here || undefined}
                onClick={() => (here ? undefined : void link(c.parcelId, c.name))}
                className={cn(
                  'flex min-h-14 w-full items-start gap-2.5 px-3 py-2.5 text-left outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-60',
                  here ? 'cursor-default text-muted-foreground' : 'hover:bg-muted/50',
                )}
              >
                <MapPinIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-col">
                  <span className="font-medium text-[13px]">
                    {c.name} · <span className="whitespace-nowrap tabular-nums">{c.reference}</span>
                  </span>
                  <span className="text-muted-foreground text-xs">{c.entityName}</span>
                  {here && (
                    <span className="text-muted-foreground text-xs">
                      Already linked to this project
                    </span>
                  )}
                  {!here &&
                    notesOf(c).map((n) => (
                      <span
                        key={n}
                        className={
                          c.blocked && n.includes('blocks')
                            ? 'text-status-rose-fg text-xs'
                            : 'text-status-amber-fg text-xs'
                        }
                      >
                        {n}
                      </span>
                    ))}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
