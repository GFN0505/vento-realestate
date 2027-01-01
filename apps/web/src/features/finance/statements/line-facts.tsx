import { Link } from '@tanstack/react-router'
import {
  BANK_LINE_MATCH_LABELS,
  BANK_LINE_PROPOSAL_LABELS,
  dueDateText,
  moneyText,
  type StatementLineRow,
} from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import type { ReactNode } from 'react'
import { lineTone, matchToText } from './statement-words'

const LINK =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-0'

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 text-[13px]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  )
}

/**
 * What the bank said (never edited), then what the rules found or what became of it: the chip,
 * its words, a date moved past a locked month, and who left it for later.
 */
export function LineFacts({ line, account }: { line: StatementLineRow; account: string }) {
  const m = line.matched
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <span className="self-start">
          <StatusBadge tone={lineTone(line)}>
            {line.match
              ? BANK_LINE_MATCH_LABELS[line.match]
              : BANK_LINE_PROPOSAL_LABELS[line.proposal]}
          </StatusBadge>
        </span>
        <p className="text-[13px] [overflow-wrap:anywhere]">{matchToText(line)}</p>
        {line.movedWords && <p className="text-[13px] text-muted-foreground">{line.movedWords}</p>}
        {m?.receipt && (
          <Link
            to="/finance/receipts/{-$receiptId}"
            params={{ receiptId: m.receipt.id }}
            preload="intent"
            className={LINK}
          >
            Open {m.receipt.number}
          </Link>
        )}
        {m?.entry && (
          <Link
            to="/finance/accounting/journals/{-$entryId}"
            params={{ entryId: m.entry.id }}
            preload="intent"
            className={LINK}
          >
            Open {m.entry.number}
          </Link>
        )}
      </div>
      <dl className="flex flex-col gap-2 rounded-[10px] border bg-muted/40 px-3.5 py-3">
        <Fact label="Account">{account}</Fact>
        <Fact label="Date">{dueDateText(line.lineOn)}</Fact>
        <Fact label={line.direction === 'credit' ? 'Money in' : 'Money out'}>
          <span className="font-semibold tabular-nums">
            {moneyText(line.amount, line.currency)}
          </span>
        </Fact>
        <Fact label="Narration">{line.narration}</Fact>
        {line.reference && <Fact label="Reference">{line.reference}</Fact>}
        {line.balance && (
          <Fact label="Balance">
            <span className="tabular-nums">{moneyText(line.balance, line.currency)}</span>
          </Fact>
        )}
      </dl>
      {line.left && !line.match && (
        <p className="text-[13px] text-muted-foreground">
          Left for later by {line.left.by}: “{line.left.note}”
        </p>
      )}
    </div>
  )
}
