import { type AccountRow, joinNames } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { Tooltip, TooltipContent, TooltipTrigger } from '@vento/ui/ui/tooltip'
import type { ReactNode } from 'react'
import { companiesLine, offIn, rolesLine } from './chart-words'

const tag =
  'inline-flex items-center rounded-md border px-1.5 py-0.5 font-semibold text-[11px] text-muted-foreground leading-4'
const explainedTag = `${tag} cursor-help outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring`

type Company = { id: string; name: string }

/** A tag that explains itself on hover and on keyboard focus (the shared Tooltip). */
function Explained({ label, why }: { label: ReactNode; why: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {/* A button so it takes focus: keyboard users get the why too (Radix describes it). */}
        <button type="button" className={explainedTag}>
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent>{why}</TooltipContent>
    </Tooltip>
  )
}

/** Control, Revalues, Bank account and Archived; nothing for an ordinary account. */
export function AccountBadges({ account: a }: { account: AccountRow }) {
  const any = a.isControl || a.revalues || a.bankAccount || a.archived
  if (!any) return null
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {a.archived && <StatusBadge tone="slate">Archived</StatusBadge>}
      {a.isControl && (
        <Explained
          label="Control"
          why="Only Vento Real Estate's own postings reach this account."
        />
      )}
      {a.revalues && (
        <Explained
          label={`Revalues · ${a.currency ?? 'FX'}`}
          why={
            a.currency
              ? `Revalued at month-end at the closing ${a.currency} rate.`
              : 'Foreign-currency amounts here are revalued at month-end at the closing rate.'
          }
        />
      )}
      {a.bankAccount && <span className={tag}>Bank account</span>}
    </span>
  )
}

/** The name, then (on a computer) its badges and what Vento Real Estate posts here. */
export function AccountName({ account: a }: { account: AccountRow }) {
  const roles = rolesLine(a.roles, a.name)
  return (
    <span className="flex min-w-0 flex-col gap-1">
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 break-words font-semibold">{a.name}</span>
        <AccountBadges account={a} />
      </span>
      {roles && <span className="text-muted-foreground text-xs">{roles}</span>}
    </span>
  )
}

/**
 * On or Off for the chosen company; across all, "On in all 4" or "Off in Ikoyi Crest Ltd". Waits
 * for the companies (a skeleton), and says nothing if they couldn't load, never a wrong "Off".
 */
export function InCompany({
  account,
  companies,
  chosen,
}: {
  account: AccountRow
  companies: readonly Company[] | null | undefined
  chosen: string | undefined
}) {
  if (chosen) {
    const line = companiesLine(account, [], chosen)
    return <StatusBadge tone={line === 'On' ? 'emerald' : 'slate'}>{line}</StatusBadge>
  }
  if (companies === undefined) return <Skeleton aria-hidden className="h-4 w-20" />
  if (companies === null) return null
  const line = companiesLine(account, companies, chosen)
  const off = offIn(account, companies)
  const text = <span className="text-muted-foreground text-xs tabular-nums sm:text-sm">{line}</span>
  // "On in 3 of 6" doesn't say which: the tooltip does.
  if (!line.startsWith('On in') || off.length === 0 || account.bankAccount) return text
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="cursor-help rounded-sm underline decoration-dotted underline-offset-4 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
        >
          {text}
        </button>
      </TooltipTrigger>
      <TooltipContent>Off in {joinNames(off)}</TooltipContent>
    </Tooltip>
  )
}
