import { useNavigate } from '@tanstack/react-router'
import type { StatementLineRow } from '@vento/shared'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { issuedText, MATCH_COPY } from '@/features/finance/unmatched/match-words'
import { useOpener } from '@/features/finance/unmatched/note-form'
import { LeaveLine } from './leave-line'
import { LineFacts } from './line-facts'
import { LineLinks, linkCandidates } from './line-links'
import { LazyLineMatch } from './line-match-lazy'
import { lineAmountText, STATEMENT_COPY } from './statement-words'

type Props = {
  /** The open line, or undefined (closed); `missing` when the address names one not on the tab. */
  line: StatementLineRow | undefined
  open: boolean
  account: string
  companyId: string
  /** Finance create. */
  canMatch: boolean
  /** Accounting create with the ledger. */
  canItem: boolean
  sale: string | undefined
  onSale: (sale: string | undefined) => void
  onNotBuyer: () => void
  onClearing: (draftId: string) => void
  onClose: () => void
}

const title = (l: StatementLineRow | undefined) =>
  l ? `${lineAmountText(l)} · ${l.narration}` : 'Statement line'

/**
 * A statement line (plan §7 line sheet; full screen on phones, the action at the bottom): what
 * the bank said, the candidates to **Link**, otherwise **Find buyer** pre-filled with the
 * proposed sale or the narration's name, **Leave for later**, and **Not buyer money**.
 */
export function LineSheet(p: Props) {
  const height = useVisualViewportHeight(p.open)
  const last = useRef(p.line?.id)
  if (p.line) last.current = p.line.id
  return (
    <Sheet open={p.open} onOpenChange={(o) => !o && p.onClose()}>
      <SheetFrame
        height={height}
        title={<span className="tabular-nums [overflow-wrap:anywhere]">{title(p.line)}</span>}
        onCloseAutoFocus={(event) => {
          const row = document.querySelector<HTMLElement>(`[data-line-id="${last.current}"]`)
          if (!row) return
          event.preventDefault()
          row.focus()
        }}
        footer={
          <Button variant="outline" onClick={p.onClose} className="h-11 md:h-9">
            Close
          </Button>
        }
      >
        {p.line ? (
          <Body {...p} line={p.line} />
        ) : (
          <p className="text-[13px] text-muted-foreground">{STATEMENT_COPY.lineGone}</p>
        )}
      </SheetFrame>
    </Sheet>
  )
}

function Body(p: Props & { line: StatementLineRow }) {
  const { line } = p
  const navigate = useNavigate()
  const [leaving, setLeaving] = useState(false)
  const leave = useOpener()
  const open = line.match === null
  const credit = line.direction === 'credit'
  const matchable = open && credit && p.canMatch && line.proposal !== 'before_start'
  const proposedSale = line.candidates.find((c) => c.kind === 'sale')?.id
  const sale = p.sale ?? proposedSale
  const links = linkCandidates(line)
  return (
    <div className="flex flex-1 flex-col gap-5">
      <LineFacts line={line} account={p.account} />
      {line.clearing && (
        <div className="flex flex-col items-start gap-2 rounded-[10px] border bg-muted/40 px-3.5 py-3 text-[13px]">
          <span>
            {line.clearing.waiting
              ? `A journal to clear this is waiting for approval: drafted by ${line.clearing.by}.`
              : `A journal to clear this is drafted by ${line.clearing.by}.`}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => p.onClearing(line.clearing?.draftId ?? '')}
            className="max-md:h-11"
          >
            Open the journal
          </Button>
        </div>
      )}
      {matchable && <LineLinks line={line} onDone={p.onClose} />}
      {matchable && (links.length === 0 || line.proposal === 'check') && (
        <LazyLineMatch
          line={line}
          companyId={p.companyId}
          sale={sale}
          onSale={p.onSale}
          onLinked={p.onClose}
          onIssued={(out, buyer) => {
            const words = out.held
              ? `${out.receipt.number} issued and held for AML review`
              : issuedText(out.receipt.number, buyer, out.emailTo)
            toast.success(words, {
              action: {
                label: MATCH_COPY.openReceipt,
                onClick: () =>
                  void navigate({
                    to: '/finance/receipts/{-$receiptId}',
                    params: { receiptId: out.receipt.id },
                  }),
              },
            })
            p.onClose()
          }}
        />
      )}
      {open && (matchable || (!credit && p.canItem)) && !line.clearing && (
        <div className="mt-auto flex flex-col gap-2 border-t pt-4">
          {leaving ? (
            <LeaveLine
              line={line}
              onDone={() => setLeaving(false)}
              onCancel={() => {
                setLeaving(false)
                leave.back()
              }}
            />
          ) : (
            <div className="flex flex-col gap-2 md:flex-row md:justify-end">
              <Button variant="outline" onClick={p.onNotBuyer} className="max-md:h-11">
                {credit ? STATEMENT_COPY.notBuyer : STATEMENT_COPY.recordItem}
              </Button>
              {matchable && (
                <Button
                  ref={leave.ref}
                  variant="ghost"
                  onClick={() => setLeaving(true)}
                  className="max-md:h-11"
                >
                  {STATEMENT_COPY.leave}
                </Button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
