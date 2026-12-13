import { Link } from '@tanstack/react-router'
import type { ReceiptDraft } from '@vento/shared'
import { CopyIcon, ShieldAlertIcon } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { Duplicate } from './use-record'

/** "RCT-0029 has the same reference and amount…" with **Record anyway** and **Open RCT-0029**. */
export function DuplicatePanel({
  duplicate,
  pending,
  onAnyway,
}: {
  duplicate: Duplicate
  pending: boolean
  onAnyway: () => void
}) {
  return (
    <Alert variant="warning" aria-live="polite">
      <CopyIcon aria-hidden />
      <AlertDescription className="gap-2.5">
        <p>{duplicate.message}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            onClick={onAnyway}
            disabled={pending}
            className="max-md:h-11"
          >
            Record anyway
          </Button>
          <Button asChild type="button" size="sm" variant="outline" className="max-md:h-11">
            <Link
              to="/finance/receipts/{-$receiptId}"
              params={{ receiptId: duplicate.id }}
              target="_blank"
              rel="noopener"
            >
              Open {duplicate.number}
            </Link>
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}

export function EmailLine({
  email,
  buyer,
  on,
  hold,
  onChange,
}: {
  email: string | null
  buyer: string
  on: boolean
  hold: boolean
  onChange: (on: boolean) => void
}) {
  const first = buyer.trim().split(/\s+/)[0] ?? buyer
  if (!email) {
    return (
      <p className="text-[13px] text-muted-foreground">
        {first} has no email, so the receipt isn't emailed. Share it once it's recorded.
      </p>
    )
  }
  return (
    // The whole row toggles: a 44 px target on phones, not just the switch.
    <Label
      htmlFor="record-email"
      className="flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-lg border px-3.5 py-3 font-normal"
    >
      <span className="flex flex-col gap-0.5">
        <span className="font-semibold text-[13px]">Email the receipt to {email}</span>
        {hold && (
          <span className="text-muted-foreground text-xs">It goes once the cash is cleared.</span>
        )}
      </span>
      <Switch id="record-email" checked={on} onCheckedChange={onChange} />
    </Label>
  )
}

/** No account in the plan's currency for this company: say so, and where to add one. */
export function NoAccount({ d }: { d: ReceiptDraft }) {
  return (
    <Alert variant="warning">
      <ShieldAlertIcon aria-hidden />
      <AlertDescription className="gap-2">
        <p>
          {d.subscription.entityName} has no {d.currency} bank account yet. Add the account the
          money came into, then record it.
        </p>
        <Link
          to="/finance/bank-accounts"
          search={{ account: 'new' }}
          className="w-fit rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
        >
          Add account
        </Link>
      </AlertDescription>
    </Alert>
  )
}
