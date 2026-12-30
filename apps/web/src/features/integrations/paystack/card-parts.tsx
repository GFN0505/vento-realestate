import type { PaystackMode } from '@vento/shared'
import { PAYSTACK_LOCAL_WEBHOOK_MESSAGE } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import type { ReactNode } from 'react'
import { CopyButton } from './copy-button'
import { INTEGRATIONS_COPY, webhookHelp } from './integrations-words'

/** One of the card's facts (board SetIntegrations): the label left, the value right. */
export function Fact({
  label,
  children,
  className,
}: {
  label: string
  children: ReactNode
  className?: string
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t py-2 text-[13px] first:border-t-0">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={cn('min-w-0 text-right font-semibold', className)}>{children}</dd>
    </div>
  )
}

/**
 * *Webhook address*: the whole address (it wraps on phones), **Copy**, and where it goes in
 * Paystack, or why Paystack can't reach it from a local copy.
 */
export function WebhookAddress({
  url,
  mode,
  reachable,
}: {
  url: string
  mode: PaystackMode
  reachable: boolean
}) {
  return (
    <div className="flex flex-col gap-1.5 border-t py-2 text-[13px]">
      <dt className="text-muted-foreground">Webhook address</dt>
      <dd className="flex flex-col gap-1.5">
        <span className="flex flex-wrap items-center gap-2">
          <code className="min-w-0 flex-1 break-all font-mono text-xs">{url}</code>
          <CopyButton
            text={url}
            done={INTEGRATIONS_COPY.webhookCopied}
            label="Copy webhook address"
            className="max-md:h-11"
          />
        </span>
        <span className="text-muted-foreground text-xs">
          {reachable ? webhookHelp(mode) : PAYSTACK_LOCAL_WEBHOOK_MESSAGE}
        </span>
      </dd>
    </div>
  )
}
