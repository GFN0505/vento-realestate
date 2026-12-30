import {
  keyWorksMessage,
  PAYSTACK_OVER_LIMIT_MESSAGE,
  type PreparePaystackOutput,
  sameAccountWords,
} from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { CircleCheckIcon, TriangleAlertIcon } from 'lucide-react'
import { INTEGRATIONS_COPY, paystackSaid, testBuyersText } from './integrations-words'

type Props = {
  out: PreparePaystackOutput
  settlesTo: string
  /** Buyers' accounts the company has now: a different Paystack account replaces them. */
  buyersAffected: number
  /** Who approves: "Needs approval by Owner." (from the approval preview), once known. */
  chain: string | null
  onAgain: () => void
  disabled: boolean
}

/**
 * What the test found (plan §7), in place of the button row: the key works, where buyers' own
 * accounts will be and how many get one, Paystack's account limit, and on a key change whether
 * buyers keep their accounts. Announced as it appears.
 */
export function ConnectResult({ out, settlesTo, buyersAffected, chain, onAgain, disabled }: Props) {
  const different = out.sameAccount === false
  return (
    <div className="flex flex-col gap-3">
      <div
        role="status"
        className="flex flex-col gap-2 rounded-[10px] border px-3.5 py-3 text-[13px]"
      >
        <p className="flex items-center gap-2 font-semibold">
          <CircleCheckIcon aria-hidden className="size-4 shrink-0 text-status-emerald-fg" />
          {keyWorksMessage(out.mode, out.keyLast4)}
        </p>
        <p className="text-muted-foreground">{testBuyersText(out)}</p>
        {paystackSaid(out.dva) && (
          <p className="text-muted-foreground text-xs">{paystackSaid(out.dva)}</p>
        )}
        {out.overLimit && (
          <p className="flex items-start gap-2 text-status-amber-fg">
            <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {PAYSTACK_OVER_LIMIT_MESSAGE}
          </p>
        )}
        {out.sameAccount !== null && (
          <p
            className={cn(
              'flex items-start gap-2',
              different ? 'text-status-amber-fg' : 'text-muted-foreground',
            )}
          >
            {different && <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />}
            {sameAccountWords(out.sameAccount, buyersAffected)}
          </p>
        )}
        <p className="text-muted-foreground">Settles to {settlesTo}</p>
      </div>
      {chain && <p className="font-medium text-[13px]">{chain}</p>}
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={onAgain}
        disabled={disabled}
        className="self-start max-md:h-11"
      >
        {INTEGRATIONS_COPY.useAnotherKey}
      </Button>
    </div>
  )
}
