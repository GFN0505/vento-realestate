import { useQueryClient } from '@tanstack/react-query'
import { clearsLabel, type StatementLineRow } from '@vento/shared'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { useRef } from 'react'
import type { ClearsTarget } from '@/features/finance/accounting/journals/manual/journal-values'
import { ClearingJournal } from './clearing-journal'
import { LineSheet } from './line-sheet'
import { NOT_BUYER_COPY, NotBuyerMoney } from './not-buyer-money'
import { refreshStatements } from './statement-queries'
import { lineAmountText } from './statement-words'

/** A statement line's clearing journal: Dr the bank for money in, Cr it for money out. */
export function lineClears(line: StatementLineRow, account: string): ClearsTarget {
  return {
    input: { kind: 'statement_line', id: line.id },
    label: clearsLabel('statement_line', {
      amount: line.amount,
      currency: line.currency,
      on: line.lineOn,
      account,
    }),
    side: line.direction === 'credit' ? 'debit' : 'credit',
    amount: line.amount,
    currency: line.currency,
    account,
    ngn: line.currency === 'NGN' ? line.amount : null,
  }
}

type Shown = { line: StatementLineRow; account: string; companyId: string }

/** Money out is a bank item; money in that isn't a buyer's is Not buyer money. */
export const notBuyerTitle = (line: StatementLineRow | undefined) =>
  line?.direction === 'debit' ? NOT_BUYER_COPY.itemTitle : NOT_BUYER_COPY.title

/** Where a line's sheets are in the address. */
export type LineSheetsSearch = {
  line?: string
  sale?: string
  sheet?: 'not-buyer-money'
  journal?: string
}

/** The address's moves for them (the matching page's, or Unmatched money in's). */
export type LineSheetsAddress = {
  sale: (sale: string | undefined) => void
  notBuyer: (line: string) => void
  journal: (journal: string) => void
  close: () => void
}

type Props = {
  /** The open line as read (undefined while its page loads, or once it's gone). */
  line: StatementLineRow | undefined
  /** The line's page has been read: a line still missing then is gone. */
  ready: boolean
  account: string
  companyId: string
  canMatch: boolean
  canItem: boolean
  search: LineSheetsSearch
  address: LineSheetsAddress
}

/**
 * The sheets over a statement line, from the address: the line's sheet, Not buyer money in its
 * place, and the clearing journal in that one's (plan §7).
 */
export function LineSheets({
  line,
  ready,
  account,
  companyId,
  canMatch,
  canItem,
  search,
  address,
}: Props) {
  const queryClient = useQueryClient()
  // The last line read stays on screen while its sheet slides out, with its own account and
  // company. It stands in for the address's line only when it is that line: a line the page
  // hasn't read (Back, a link, ⌘K) is never acted on as another.
  const shown = useRef<Shown | undefined>(undefined)
  if (line) shown.current = { line, account, companyId }
  const last = shown.current
  const same = last && last.line.id === search.line ? last : undefined
  const current = line ? { line, account, companyId } : same
  const lineOpen = Boolean(search.line) && !search.sheet && !search.journal
  const nbmOpen = Boolean(search.line) && search.sheet === 'not-buyer-money' && ready
  return (
    <>
      <LineSheet
        line={lineOpen ? current?.line : last?.line}
        open={lineOpen && ready}
        account={(current ?? last)?.account ?? account}
        companyId={(current ?? last)?.companyId ?? companyId}
        canMatch={canMatch}
        canItem={canItem}
        sale={search.sale}
        onSale={address.sale}
        onNotBuyer={() => search.line && address.notBuyer(search.line)}
        onClearing={address.journal}
        onClose={address.close}
      />
      <Sheet open={nbmOpen && current !== undefined} onOpenChange={(o) => !o && address.close()}>
        <SheetFrame
          title={notBuyerTitle(current?.line)}
          onCloseAutoFocus={(event) => {
            const row = document.querySelector<HTMLElement>(`[data-line-id="${last?.line.id}"]`)
            if (!row) return
            event.preventDefault()
            row.focus()
          }}
          description={
            current ? `${lineAmountText(current.line)} · ${current.line.narration}` : undefined
          }
        >
          {current && (
            <NotBuyerMoney
              line={current.line}
              account={current.account}
              canItem={canItem}
              onJournal={() => address.journal('new')}
              onDone={address.close}
            />
          )}
        </SheetFrame>
      </Sheet>
      <ClearingJournal
        journal={search.line ? search.journal : undefined}
        entityId={(current ?? last)?.companyId ?? companyId}
        clears={current ? lineClears(current.line, current.account) : undefined}
        onCreated={(d) => address.journal(d.id)}
        onClose={() => {
          address.close()
          void refreshStatements(queryClient)
        }}
      />
    </>
  )
}
