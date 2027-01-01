import { useQueryClient } from '@tanstack/react-query'
import {
  BANK_ITEM_DIRECTIONS,
  BANK_ITEM_KINDS,
  BANK_ITEM_LABELS,
  type BankItemKind,
  bankItemRecordedNotice,
  type ReceiptFx,
  STATEMENT_MESSAGES,
  type StatementLineRow,
} from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Label } from '@vento/ui/ui/label'
import { RadioGroup, RadioGroupItem } from '@vento/ui/ui/radio-group'
import { LoaderCircleIcon, NotebookPenIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { client } from '@/lib/orpc'
import { preloadClearingJournal } from './clearing-journal'
import { LineRate } from './line-rate'
import { refreshStatements } from './statement-queries'
import {
  bankItemButton,
  bankItemWords,
  clearingText,
  likelyItem,
  STATEMENT_COPY,
} from './statement-words'

export const NOT_BUYER_COPY = {
  title: 'Not buyer money',
  itemTitle: 'Record bank item',
  templates: 'Record bank item',
  templatesHint: 'Posts at once: the statement is the evidence.',
  journal: 'Clear with a journal',
  journalWhat:
    "For anything else, such as a vendor's refund, a loan or a transfer between companies: a journal with the money's line fixed, sent for approval.",
  paystackWhat:
    "A vendor's refund, a staff payment or a mistake: clear it with a journal. The suspense line is fixed; you add where the money belongs, and it's sent for approval.",
} as const

/** The templates a line can take: interest on money in; charges and WHT on money out. */
export const templatesFor = (direction: StatementLineRow['direction']) =>
  BANK_ITEM_KINDS.filter((k) => BANK_ITEM_DIRECTIONS[k] === direction)

type Props = {
  /** A statement line; absent for a Paystack row (a journal only). */
  line?: StatementLineRow
  account: string
  /** Accounting create with the ledger. */
  canItem: boolean
  onJournal: () => void
  onDone: () => void
}

/**
 * Not buyer money (plan §7, decision 0095; `pattern`): on a statement line, **Record bank item**
 * with the templates for its direction, each with its posting in words, posting at once; for
 * anything else, and for Paystack rows, **Clear with a journal**. Without Accounting it says who
 * can.
 */
export function NotBuyerMoney({ line, account, canItem, onJournal, onDone }: Props) {
  if (!canItem) {
    return <p className="text-[13px] text-muted-foreground">{STATEMENT_COPY.askAccounting}</p>
  }
  // In the opening balances, or a journal already on its way: nothing more to record here.
  if (line && (line.proposal === 'before_start' || line.clearing || line.match)) {
    return (
      <p className="text-[13px] text-muted-foreground">
        {line.clearing
          ? `${clearingText(line.clearing)}.`
          : line.match
            ? (line.matchWords ?? '')
            : STATEMENT_MESSAGES.line_before_start_item}
      </p>
    )
  }
  return (
    <div className="flex flex-col gap-6">
      {line && <BankItem line={line} account={account} onDone={onDone} />}
      <section aria-labelledby="clear-journal" className="flex flex-col gap-2">
        <h3 id="clear-journal" className="font-heading font-semibold text-sm">
          {NOT_BUYER_COPY.journal}
        </h3>
        <p className="text-[13px] text-muted-foreground">
          {line ? NOT_BUYER_COPY.journalWhat : NOT_BUYER_COPY.paystackWhat}
        </p>
        <Button
          type="button"
          variant={line ? 'outline' : 'default'}
          onClick={onJournal}
          onPointerEnter={preloadClearingJournal}
          onFocus={preloadClearingJournal}
          className="w-fit max-md:h-11 max-md:w-full"
        >
          <NotebookPenIcon aria-hidden />
          {NOT_BUYER_COPY.journal}
        </Button>
      </section>
    </div>
  )
}

function BankItem({
  line,
  account,
  onDone,
}: {
  line: StatementLineRow
  account: string
  onDone: () => void
}) {
  const id = useId()
  const queryClient = useQueryClient()
  const kinds = templatesFor(line.direction)
  const [kind, setKind] = useState<BankItemKind>(() => {
    const likely = likelyItem(line)
    return kinds.includes(likely) ? likely : (kinds[0] ?? 'bank_charges')
  })
  // A foreign account's item posts in naira at the rate the person gives (IAS 21, the day).
  const foreign = line.currency !== 'NGN'
  const [fx, setFx] = useState<ReceiptFx | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const running = useRef(false)

  async function record() {
    if (running.current) return
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    running.current = true
    setPending(true)
    setError(null)
    try {
      const out = await client.statements.bankItem({ lineId: line.id, kind, ...(fx && { fx }) })
      await refreshStatements(queryClient)
      toast.success(bankItemRecordedNotice(kind, out.entry.number))
      onDone()
    } catch (caught) {
      setError(caught)
    } finally {
      running.current = false
      setPending(false)
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-col gap-0.5">
        <h3 id={`${id}-title`} className="font-heading font-semibold text-sm">
          {NOT_BUYER_COPY.templates}
        </h3>
        <p className="text-[13px] text-muted-foreground">{NOT_BUYER_COPY.templatesHint}</p>
      </div>
      <RadioGroup
        value={kind}
        onValueChange={(v) => setKind(v as BankItemKind)}
        aria-labelledby={`${id}-title`}
        className="gap-2"
      >
        {kinds.map((k) => (
          <Label
            key={k}
            htmlFor={`${id}-${k}`}
            className="group flex min-h-11 cursor-pointer items-start gap-3 rounded-[10px] border px-3.5 py-3 font-normal text-foreground has-[[data-state=checked]]:border-brand has-[[data-state=checked]]:bg-selected has-[[data-state=checked]]:text-selected-foreground"
          >
            <RadioGroupItem id={`${id}-${k}`} value={k} className="mt-0.5" />
            <span className="flex flex-col gap-0.5">
              <span className="font-semibold text-sm">{BANK_ITEM_LABELS[k]}</span>
              <span className="text-[13px] text-muted-foreground leading-snug tabular-nums group-has-[[data-state=checked]]:text-selected-foreground">
                {bankItemWords(k, line, account)}
              </span>
            </span>
          </Label>
        ))}
      </RadioGroup>
      {foreign && <LineRate line={line} onRate={setFx} />}
      <SaveErrorAlert error={error} />
      <Button
        type="button"
        onClick={() => void record()}
        disabled={pending || (foreign && !fx)}
        aria-busy={pending || undefined}
        className="tabular-nums max-md:h-12"
      >
        {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
        {bankItemButton(kind, line)}
      </Button>
    </section>
  )
}
