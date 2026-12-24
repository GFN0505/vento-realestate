import type { UseQueryResult } from '@tanstack/react-query'
import type { ContractVersion } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { ChevronDownIcon, Trash2Icon } from 'lucide-react'
import { useId } from 'react'
import { DownloadButton, QUIET_REMOVE } from './contract-download-button'
import { contractLine, removedLine } from './contract-words'
import type { ContractDownload } from './use-contract-actions'

type Props = {
  /** Earlier versions not removed, from the detail (before the list has loaded). */
  known: number
  /** "Earlier versions", or "Removed versions" when there's no current one. */
  label: string
  query: Pick<UseQueryResult<ContractVersion[]>, 'data' | 'isError' | 'isFetching' | 'refetch'>
  currentId: string | null
  open: boolean
  onToggle: () => void
  /** Owners and admins: Remove on each version, and removed ones shown struck through. */
  canRemove: boolean
  downloads: ContractDownload
  onRemove: (v: ContractVersion) => void
}

/**
 * **Earlier versions** of the signed contract, behind a disclosure: each with its signed date,
 * who uploaded it, its note and **Download**. A removed version shows only to those who can
 * remove, struck through with who removed it and why.
 */
export function ContractVersions(props: Props) {
  const { known, label, query, currentId, open, onToggle, canRemove } = props
  const id = useId()
  const earlier = query.data?.filter((v) => v.id !== currentId)
  const count = earlier?.length ?? known
  if (count === 0) return null
  return (
    <div className="flex flex-col">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={onToggle}
        className="-mx-1 inline-flex min-h-8 w-fit items-center gap-1 rounded-sm px-1 font-semibold text-muted-foreground text-xs outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
      >
        {label} · {count}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            'size-3.5 transition-transform motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      <div id={id} hidden={!open}>
        {open && <Body {...props} earlier={earlier} canRemove={canRemove} />}
      </div>
    </div>
  )
}

function Body({
  query,
  earlier,
  known,
  label,
  canRemove,
  downloads,
  onRemove,
}: Props & { earlier: ContractVersion[] | undefined }) {
  if (!earlier && query.isError) {
    return (
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-muted-foreground text-xs">
        {label} didn't load.
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </p>
    )
  }
  if (!earlier) {
    return (
      <ul aria-busy className="flex flex-col gap-2 py-2">
        {Array.from({ length: Math.max(known, 1) }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders with nothing else to key on.
          <li key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-3 w-52" />
          </li>
        ))}
      </ul>
    )
  }
  return (
    <ul aria-label={label} className="flex flex-col divide-y">
      {earlier.map((v) => (
        <li key={v.id} className="flex flex-col gap-1.5 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <span className="flex min-w-0 flex-col">
              <span className={cn('font-semibold tabular-nums', v.removed && 'line-through')}>
                Contract v{v.versionNo}
              </span>
              <span className="text-muted-foreground text-xs">
                {v.removed ? removedLine(v.removed) : contractLine(v)}
              </span>
              {v.note && !v.removed && (
                <span className="break-words text-muted-foreground text-xs">{v.note}</span>
              )}
            </span>
            <StatusBadge tone="slate">{v.removed ? 'Removed' : 'Earlier'}</StatusBadge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <DownloadButton
              downloads={downloads}
              id={v.id}
              label={`Download, contract v${v.versionNo}`}
            />
            {canRemove && !v.removed && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onRemove(v)}
                aria-label={`Remove this version, contract v${v.versionNo}`}
                className={`${QUIET_REMOVE} max-md:h-11`}
              >
                <Trash2Icon aria-hidden />
                Remove this version
              </Button>
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}
