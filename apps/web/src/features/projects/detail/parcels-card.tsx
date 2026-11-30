import { Link } from '@tanstack/react-router'
import { PARCEL_STATUS_LABELS, type ProjectDetail } from '@vento/shared'
import { EllipsisIcon, MapPinIcon, PlusIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

type Props = {
  project: ProjectDetail
  canViewLand: boolean
  onLink: (() => void) | null
  onUnlink: ((parcelId: string) => void) | null
  onIntent: () => void
}

/**
 * The land the project is built on (spec "Parcels card"): "Built on Plot 22, Folu Ayo · P-0012 ·
 * Titled", with notes; parcels the viewer can't see are counted, never named. Hidden when the
 * organization has no Land & title.
 */
export function ParcelsCard({ project, canViewLand, onLink, onUnlink, onIntent }: Props) {
  const parcels = project.parcels
  if (!parcels) return null
  const { items, hiddenCount } = parcels
  return (
    <section
      aria-labelledby="parcels-title"
      className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:px-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id="parcels-title" className="font-heading font-semibold text-[15px]">
          Parcels
        </h2>
        {onLink && (
          <Button
            variant="outline"
            size="sm"
            onClick={onLink}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className="max-md:h-11"
          >
            <PlusIcon aria-hidden />
            Link parcel
          </Button>
        )}
      </div>
      {items.length === 0 && hiddenCount === 0 && (
        <p className="text-[13px] text-muted-foreground">
          No parcel linked. Link the land this project sits on.
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {items.map((p) => (
          <li key={p.parcelId} className="flex items-start gap-2.5">
            <MapPinIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="flex min-w-0 flex-1 flex-col text-[13px]">
              <span>
                Built on{' '}
                {canViewLand ? (
                  <Link
                    to="/land/$parcelId"
                    params={{ parcelId: p.parcelId }}
                    preload="intent"
                    // Phones: a 44 px tall target without moving the line around it.
                    className="font-semibold text-link underline-offset-4 hover:underline max-md:-my-3 max-md:inline-block max-md:py-3"
                  >
                    {p.name}
                  </Link>
                ) : (
                  <span className="font-semibold">{p.name}</span>
                )}{' '}
                · <span className="whitespace-nowrap tabular-nums">{p.reference}</span> ·{' '}
                {p.archived ? 'Archived' : PARCEL_STATUS_LABELS[p.status]}
              </span>
              {p.otherCompany && (
                <span className="text-muted-foreground text-xs">
                  Held by {p.entityName}, not {project.entity.name}.
                </span>
              )}
              {p.notAcquired && (
                <span className="text-status-amber-fg text-xs">{p.name} isn't acquired yet.</span>
              )}
            </span>
            {onUnlink && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label={`Actions for ${p.name}`}
                  className="flex size-8 items-center justify-center rounded-md text-muted-foreground outline-hidden hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:size-11"
                >
                  <EllipsisIcon aria-hidden className="size-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    onSelect={() => onUnlink(p.parcelId)}
                    className="max-md:min-h-11"
                  >
                    Unlink parcel
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </li>
        ))}
      </ul>
      {hiddenCount > 0 && (
        <p className="text-muted-foreground text-xs">
          {hiddenCount === 1
            ? "1 parcel in a company you can't see"
            : `${hiddenCount} parcels in companies you can't see`}
        </p>
      )}
    </section>
  )
}
