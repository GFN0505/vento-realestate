import type { SubscriptionDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { FileClockIcon, KeyRoundIcon } from 'lucide-react'
import { canShareFiles } from '@/lib/pdf-share'
import { preloadAllocate } from './allocate-dialog-lazy'
import { heldLine, importedLine } from './allocation-words'
import { LetterVersions } from './letter-versions'
import type { useLetterActions } from './use-letter-actions'

type Props = {
  s: SubscriptionDetail
  actions: ReturnType<typeof useLetterActions>
  onReissue: () => void
  /** Issue allocation letter (Sales edit, ready): the header's confirm; null without Sales edit. */
  onAllocate: (() => void) | null
  /** Set letter terms, for the placeholder reason; null without Documents edit. */
  onSetTerms: (() => void) | null
}

function Line({ title, badge, children }: { title: string; badge: RowBadge; children?: string }) {
  return (
    <div className="flex flex-col gap-1 py-2.5 text-[13px]">
      <div className="flex items-start justify-between gap-2">
        <span className="font-semibold">{title}</span>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
      </div>
      {children && <p className="text-muted-foreground text-xs">{children}</p>}
    </div>
  )
}

type RowBadge = { tone: 'blue' | 'slate'; label: string }

/**
 * The allocation letter on the Documents card (board SubscriptionDetailMobile, plan §6): its
 * versions with **Download PDF**, **Share**, **Email again** and **Reissue letter**; "Ready to
 * issue"; why not yet; or an allocation recorded from the sales register, which has no letter.
 * Nothing while the sale can't be allocated at all (an offer, an ended sale).
 */
export function AllocationRow({ s, actions, onReissue, onAllocate, onSetTerms }: Props) {
  const a = s.allocation
  if (a.state === 'not_applicable') return null
  if (a.state === 'ready') {
    return (
      <div className="flex flex-col gap-2 pb-2.5">
        <Line title="Allocation letter" badge={READY} />
        {onAllocate && s.can.allocate && (
          <Button
            size="sm"
            variant="outline"
            onClick={onAllocate}
            onPointerEnter={preloadAllocate}
            onFocus={preloadAllocate}
            className="-mt-1 self-start max-md:h-11"
          >
            <KeyRoundIcon aria-hidden />
            Issue allocation letter
          </Button>
        )}
      </div>
    )
  }
  if (a.state === 'not_ready') {
    // Held AML cash isn't counted: said beside any reason, so a low % explains itself.
    const held = a.reason === 'held_cash' ? null : heldLine(s.money)
    return (
      <div className="flex flex-col gap-2">
        <Line title="Allocation letter" badge={NOT_YET}>
          {a.reasonText ?? undefined}
        </Line>
        {held && <p className="-mt-2 pb-2.5 text-muted-foreground text-xs">{held}</p>}
        {a.reason === 'terms_placeholder' && onSetTerms && (
          <Button
            size="sm"
            variant="outline"
            onClick={onSetTerms}
            className="self-start max-md:h-11"
          >
            Set letter terms
          </Button>
        )}
      </div>
    )
  }
  if (a.source === 'import' || s.allocationLetters.length === 0) {
    return (
      <Line title="Allocation" badge={ALLOCATED}>
        {importedLine(a)}
      </Line>
    )
  }
  // Why Reissue isn't offered (the 20-version cap, KYC, terms…), in the server's words, for
  // the people who could otherwise reissue.
  const refusal = onAllocate ? a.reissueReasonText : null
  return (
    <div className="flex flex-col">
      <LetterVersions
        label="Allocation letter"
        letters={s.allocationLetters}
        actions={actions}
        share={s.can.shareAllocationLetter && canShareFiles()}
        email={s.can.emailAllocationLetter}
        buyerName={s.buyer.name}
        more={s.can.reissueAllocation && <ReissueButton onReissue={onReissue} />}
      />
      {!s.can.reissueAllocation && refusal && (
        <p className="pb-2 text-muted-foreground text-xs">{refusal}</p>
      )}
    </div>
  )
}

const READY: RowBadge = { tone: 'blue', label: 'Ready to issue' }
const NOT_YET: RowBadge = { tone: 'slate', label: 'Not yet' }
const ALLOCATED: RowBadge = { tone: 'blue', label: 'Allocated' }

/** One action, so a visible button rather than a ⋯ menu (UI review). */
function ReissueButton({ onReissue }: { onReissue: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onReissue} className="max-md:-ml-2 max-md:h-11">
      <FileClockIcon aria-hidden />
      Reissue letter
    </Button>
  )
}
