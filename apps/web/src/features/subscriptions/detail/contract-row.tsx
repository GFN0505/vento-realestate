import { useQuery } from '@tanstack/react-query'
import type { ContractVersion, SubscriptionDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { FileUpIcon, Trash2Icon } from 'lucide-react'
import { useRef, useState } from 'react'
import { DownloadButton, QUIET_REMOVE } from './contract-download-button'
import { ContractVersions } from './contract-versions'
import { contractLine, NO_CONTRACT, ON_FILE } from './contract-words'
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
  const titleRef = useRef<HTMLSpanElement>(null)
  // Owners and admins need the list to know about removed versions; others only once they ask.
  const seesRemoved = s.can.seeRemovedContracts
  const listed = c !== null && (seesRemoved || (open && c.versions > 1))
  const versions = useQuery({ ...contractVersionsQuery(s.id), enabled: listed })
  const upload = onUpload && s.can.uploadContract ? onUpload : null

  if (!c) return <OnFile s={s} onUpload={upload} />
  const current = c.current
  const all = versions.data
  const askRemove = (v: Pick<ContractVersion, 'id' | 'versionNo'>) =>
    setRemoving(removeTarget(v, current?.id ?? null, all))

  return (
    <div className="flex flex-col gap-2 py-2.5 text-[13px]">
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 flex-col">
          {/* Focus lands here after a removal, so keyboard users stay on the contract. */}
          <span ref={titleRef} tabIndex={-1} className="font-semibold tabular-nums outline-hidden">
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
            // What becomes current is said in the confirm, so it waits for the versions.
            disabled={!versions.data}
            onClick={() => askRemove(current)}
            aria-label={`Remove this version, contract v${current.versionNo}`}
            className={`${BUTTON} ${QUIET_REMOVE}`}
          >
            <Trash2Icon aria-hidden />
            Remove this version
          </Button>
        )}
      </div>
      <ContractVersions
        known={c.versions - (current ? 1 : 0)}
        label={current ? 'Earlier versions' : 'Removed versions'}
        query={versions}
        currentId={current?.id ?? null}
        open={open}
        onToggle={() => setOpen(!open)}
        canRemove={s.can.removeContract && seesRemoved}
        downloads={downloads}
        onRemove={askRemove}
      />
      {removing && (
        <RemoveContractDialog
          target={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => requestAnimationFrame(() => titleRef.current?.focus())}
        />
      )}
    </div>
  )
}

/** What takes the removed version's place, when it's the current one. */
function removeTarget(
  v: Pick<ContractVersion, 'id' | 'versionNo'>,
  currentId: string | null,
  all: readonly ContractVersion[] | undefined,
): RemoveTarget {
  const isCurrent = v.id === currentId
  if (!all) return { id: v.id, versionNo: v.versionNo, current: isCurrent, next: undefined }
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
          <span className="text-muted-foreground text-xs">{n ? ON_FILE : NO_CONTRACT}</span>
        </span>
      </div>
      {onUpload && (
        <Button
          variant="outline"
          size="sm"
          onClick={onUpload}
          onPointerEnter={preloadUploadContract}
          onFocus={preloadUploadContract}
          className={`${BUTTON} self-start`}
        >
          <FileUpIcon aria-hidden />
          {n ? 'Upload new version' : 'Upload signed contract'}
        </Button>
      )}
    </div>
  )
}
