import { useQuery } from '@tanstack/react-query'
import type { ContractVersion, SubscriptionDetail } from '@vento/shared'
import { FileUpIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { DownloadButton } from './contract-download-button'
import { ContractVersions } from './contract-versions'
import { contractLine, NO_CONTRACT, onFileLine } from './contract-words'
import { RemoveContractDialog, type RemoveTarget } from './remove-contract-dialog'
import { preloadUploadContract } from './upload-contract-lazy'
import { contractVersionsQuery, useContractDownload } from './use-contract-actions'

type Props = {
  s: SubscriptionDetail
  /** Upload signed contract / Upload new version (`?sheet=upload-contract`); null hides them. */
  onUpload: (() => void) | null
}

const BUTTON = 'max-md:h-11'

/**
 * The signed contract of sale on the Documents card (plan §6, question 8): the current version
 * with **Download**, **Upload new version** and, for owners and admins, **Remove this version**;
 * the earlier versions behind a disclosure (removed ones only for those who can remove). Without
 * Compliance view (Facility) it only says a signed contract is on file.
 */
export function ContractRow({ s, onUpload }: Props) {
  const c = s.can.seeContract ? s.contract : null
  const [open, setOpen] = useState(false)
  const [removing, setRemoving] = useState<RemoveTarget | null>(null)
  const downloads = useContractDownload()
  // Removers need the list to know about removed versions; others only once they ask.
  const listed = c !== null && (s.can.removeContract || (open && c.versions > 1))
  const versions = useQuery({ ...contractVersionsQuery(s.id), enabled: listed })
  const upload = onUpload && s.can.uploadContract ? onUpload : null

  if (!c) return <OnFile s={s} onUpload={upload} />
  const current = c.current
  const all = versions.data ?? []
  const askRemove = (v: Pick<ContractVersion, 'id' | 'versionNo'>) =>
    setRemoving(removeTarget(v, current?.id ?? null, all))

  return (
    <div className="flex flex-col gap-2 py-2.5 text-[13px]">
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold tabular-nums">
            Contract of sale{current ? ` v${current.versionNo}` : ''}
          </span>
          <span className="text-muted-foreground text-xs">
            {current ? contractLine(current) : NO_CONTRACT}
          </span>
        </span>
        {current && <StatusBadge tone="emerald">Signed</StatusBadge>}
      </div>
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {current && (
          <DownloadButton
            downloads={downloads}
            id={current.id}
            label={`Download, contract v${current.versionNo}`}
          />
        )}
        {upload && (
          <Button
            variant="outline"
            size="sm"
            onClick={upload}
            onPointerEnter={preloadUploadContract}
            onFocus={preloadUploadContract}
            className={BUTTON}
          >
            <FileUpIcon aria-hidden />
            {current ? 'Upload new version' : 'Upload signed contract'}
          </Button>
        )}
        {current && s.can.removeContract && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => askRemove(current)}
            aria-label={`Remove this version, contract v${current.versionNo}`}
            className={`${BUTTON} text-destructive hover:text-destructive`}
          >
            <Trash2Icon aria-hidden />
            Remove this version
          </Button>
        )}
      </div>
      <ContractVersions
        known={c.versions - (current ? 1 : 0)}
        query={versions}
        currentId={current?.id ?? null}
        open={open}
        onToggle={() => setOpen(!open)}
        canRemove={s.can.removeContract}
        downloads={downloads}
        onRemove={askRemove}
      />
      {removing && <RemoveContractDialog target={removing} onClose={() => setRemoving(null)} />}
    </div>
  )
}

/** What takes the removed version's place, when it's the current one. */
function removeTarget(
  v: Pick<ContractVersion, 'id' | 'versionNo'>,
  currentId: string | null,
  all: readonly ContractVersion[],
): RemoveTarget {
  const isCurrent = v.id === currentId
  const next = all
    .filter((o) => o.id !== v.id && !o.removed)
    .reduce<number | null>((top, o) => Math.max(top ?? 0, o.versionNo), null)
  return { id: v.id, versionNo: v.versionNo, current: isCurrent, next: isCurrent ? next : null }
}

/** Without Compliance view: only that a signed contract is on file, and never a link to it. */
function OnFile({ s, onUpload }: { s: SubscriptionDetail; onUpload: (() => void) | null }) {
  const n = s.contractOnFile
  return (
    <div className="flex flex-col gap-2 py-2.5 text-[13px]">
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">Contract of sale</span>
          <span className="text-muted-foreground text-xs">{n ? onFileLine(n) : NO_CONTRACT}</span>
        </span>
        {n && <StatusBadge tone="emerald">Signed</StatusBadge>}
      </div>
      {onUpload && (
        <Button variant="outline" size="sm" onClick={onUpload} className={`${BUTTON} self-start`}>
          <FileUpIcon aria-hidden />
          {n ? 'Upload new version' : 'Upload signed contract'}
        </Button>
      )}
    </div>
  )
}
