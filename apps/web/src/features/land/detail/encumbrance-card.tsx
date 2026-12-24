import type { Encumbrance, EncumbranceFile } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { FileTextIcon, PencilIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { WaitingForApproval } from '@/features/approvals/send/waiting-for-approval'
import {
  blocksSalesText,
  clearedLine,
  clearingWaitDetail,
  daysAwayText,
  ENCUMBRANCE_COPY,
  encumbranceLabel,
  encumbranceTone,
  nextDateLabel,
} from '../encumbrance-words'
import { DocumentActions, type VaultHandlers } from './document-actions'

export type CardActions = {
  edit: ((enc: Encumbrance) => void) | null
  clear: ((enc: Encumbrance) => void) | null
  /** **See the request** on a waiting clearing: the maker, or someone who can approve. */
  canApprove: boolean
  onIntent: () => void
}

type Props = { enc: Encumbrance; handlers: VaultHandlers; actions: CardActions }

/**
 * One encumbrance (board ParcelDetail, encumbrances tab): type badge and reference, what it does
 * to sales, then its facts and evidence. Active ones offer **Edit** and **Clear**; a waiting
 * clearing shows the shared approval card; cleared ones say when and who approved. People who
 * can't see the details (spec question 13) get the type, reference, dates and status only.
 */
export function EncumbranceCard({ enc, handlers, actions }: Props) {
  const active = enc.status === 'active'
  const waiting = enc.pendingClear
  const tone = active ? encumbranceTone(enc.blocksSales) : 'slate'
  const facts: { label: string; value: ReactNode }[] = [
    { label: 'Date served or lodged', value: formatDate(enc.servedOn) },
    ...(enc.nextOn
      ? [
          {
            label: nextDateLabel(enc.type),
            value: active ? (
              <>
                {formatDate(enc.nextOn)}
                <span className="text-muted-foreground"> · {daysAwayText(enc.nextOn)}</span>
              </>
            ) : (
              formatDate(enc.nextOn)
            ),
          },
        ]
      : []),
    ...(enc.claimant ? [{ label: 'Claimant or holder', value: enc.claimant }] : []),
    ...(enc.lawyer ? [{ label: 'Lawyer', value: enc.lawyer }] : []),
  ]

  return (
    <li
      className={cn(
        '@container flex flex-col gap-3 rounded-[10px] border px-4 py-3.5',
        active ? 'bg-card' : 'bg-muted/30',
      )}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={tone}>{encumbranceLabel(enc.type)}</StatusBadge>
            {enc.reference && (
              <span className="font-semibold text-[13px] tabular-nums [overflow-wrap:anywhere]">
                {enc.reference}
              </span>
            )}
          </div>
          <p className="text-muted-foreground text-xs">
            {active
              ? blocksSalesText(enc.blocksSales)
              : enc.clearance
                ? clearedLine(enc.clearance.clearedOn, enc.clearance.approvedBy)
                : ENCUMBRANCE_COPY.cleared}
          </p>
        </div>
        {active && !waiting && (actions.edit || actions.clear) && (
          <div className="flex shrink-0 items-center gap-1.5">
            {actions.edit && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => actions.edit?.(enc)}
                onPointerEnter={actions.onIntent}
                onFocus={actions.onIntent}
                aria-label={`Edit ${encumbranceLabel(enc.type)}`}
                className="max-md:size-11"
              >
                <PencilIcon aria-hidden />
                <span className="max-md:sr-only">Edit</span>
              </Button>
            )}
            {actions.clear && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => actions.clear?.(enc)}
                onPointerEnter={actions.onIntent}
                onFocus={actions.onIntent}
                className="max-md:h-11"
              >
                {ENCUMBRANCE_COPY.clear}
              </Button>
            )}
          </div>
        )}
      </div>
      <dl className="grid grid-cols-1 gap-x-6 gap-y-2.5 text-[13px] @md:grid-cols-2">
        {facts.map((fact) => (
          <div key={fact.label} className="flex min-w-0 flex-col gap-0.5">
            <dt className="text-muted-foreground text-xs">{fact.label}</dt>
            <dd className="tabular-nums [overflow-wrap:anywhere]">{fact.value}</dd>
          </div>
        ))}
      </dl>
      {enc.notes && <p className="text-pretty text-[13px] text-muted-foreground">{enc.notes}</p>}
      {enc.evidence && <FileLine label="Evidence" file={enc.evidence} handlers={handlers} />}
      {enc.clearance?.file && (
        <FileLine label="Clearance" file={enc.clearance.file} handlers={handlers} />
      )}
      {enc.clearance?.note && (
        <p className="text-pretty text-[13px] text-muted-foreground">{enc.clearance.note}</p>
      )}
      {enc.detailsHidden && (
        <p className="text-muted-foreground text-xs">{ENCUMBRANCE_COPY.detailsHidden}</p>
      )}
      {waiting && (
        <WaitingForApproval
          pending={waiting}
          what="Clearing"
          detail={clearingWaitDetail(enc.blocksSales)}
          canOpen={waiting.isOwn || actions.canApprove}
          landmark={false}
        />
      )}
    </li>
  )
}

/** "Evidence · Court order · FHC/L/CS/1182/2026 (v1)" with Preview and Download. */
function FileLine({
  label,
  file,
  handlers,
}: {
  label: string
  file: EncumbranceFile
  handlers: VaultHandlers
}) {
  const name = `${file.name} v${file.version.versionNo}`
  return (
    <div className="flex items-center gap-2.5 rounded-md border bg-background/60 py-1 pr-1 pl-3">
      <FileTextIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-col text-[13px]">
        <span className="text-muted-foreground text-xs">{label}</span>
        <span className="truncate font-medium" title={name}>
          {name}
        </span>
      </span>
      <DocumentActions version={file.version} label={name} handlers={handlers} />
    </div>
  )
}
