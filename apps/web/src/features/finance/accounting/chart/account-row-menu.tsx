import { Link } from '@tanstack/react-router'
import type { AccountRow } from '@vento/shared'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  LandmarkIcon,
  ListTreeIcon,
  PencilIcon,
  ToggleLeftIcon,
  ToggleRightIcon,
} from 'lucide-react'
import { useRef } from 'react'
import { accountName, CHART_COPY } from './chart-words'
import type { ChartActions } from './use-chart-actions'

const trigger =
  'inline-flex size-11 shrink-0 aria-disabled:cursor-wait items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted data-[state=open]:text-foreground md:size-8'

type Company = { id: string; name: string }

export type RowMenuProps = {
  account: AccountRow
  /**
   * The companies in scope: undefined while they load, null if they couldn't. `chosen` is the top
   * bar's, or the member's only company.
   */
  companies: readonly Company[] | null | undefined
  chosen: string | undefined
  /** Add, rename, archive and restore: Accounting edit with every company. */
  canChange: boolean
  /** Switch on or off: Accounting edit in that company. */
  canSwitch: boolean
  actions: ChartActions
  onRename: (a: AccountRow) => void
}

/**
 * What can be done to an account (plan §7). Anything the server would refuse is left out, never
 * shown disabled: accounts Vento Real Estate posts to stay on and in the chart, and a bank
 * account's own ledger account is managed from Bank accounts.
 */
export function rowMenuItems({ account: a, canChange, canSwitch, chosen }: RowMenuProps) {
  const fixed = a.roles.length > 0
  return {
    // Whoever sees the chart can open Accounting, so every account opens its ledger.
    ledger: true,
    bank: a.bankAccount !== null,
    rename: canChange && !a.archived && !a.bankAccount,
    // Off one company, or (all companies) a choice of them.
    switching: canSwitch && !a.archived && !a.bankAccount && !fixed,
    chosen,
    archive: canChange && !a.archived && !a.bankAccount && !fixed,
    restore: canChange && a.archived && !a.bankAccount,
  }
}

/** True when the ⋯ would have anything in it. */
export function hasRowMenu(props: RowMenuProps): boolean {
  const i = rowMenuItems(props)
  return i.ledger || i.bank || i.rename || i.switching || i.archive || i.restore
}

/** Every ⋯ on the page, in order: where focus goes when its row leaves. */
const MENU_ATTR = 'data-chart-menu'

/**
 * After archive or restore the row leaves this view, and its ⋯ with it: focus moves to the next
 * row's ⋯ (or the last one) instead of dropping to the page.
 */
async function keepFocus(trigger: HTMLElement | null, job: () => Promise<boolean>) {
  const all = () => [...document.querySelectorAll<HTMLElement>(`[${MENU_ATTR}]`)]
  const at = trigger ? all().indexOf(trigger) : -1
  await job()
  for (let frame = 0; frame < 30 && trigger?.isConnected; frame++) {
    await new Promise((r) => requestAnimationFrame(r))
  }
  if (!trigger || trigger.isConnected || at < 0) return
  const active = document.activeElement
  if (active && active !== document.body) return
  const left = all()
  left[Math.min(at, left.length - 1)]?.focus()
}

export function AccountRowMenu(props: RowMenuProps) {
  const { account: a, companies, chosen, actions, onRename } = props
  const triggerRef = useRef<HTMLButtonElement>(null)
  const items = rowMenuItems(props)
  // Holds the ⋯'s place, so codes and names line up down the table.
  if (!hasRowMenu(props)) return <span aria-hidden className="size-11 shrink-0 md:size-8" />
  const list = companies ?? []
  const one = chosen ? list.find((c) => c.id === chosen) : list[0]
  const single = chosen !== undefined || list.length === 1
  const busy = actions.busy.has(a.id)
  // With one company in view, say that these change the account everywhere.
  const everywhere = (label: string) => (chosen ? `${label} for all companies` : label)
  // aria-disabled, not disabled: a disabled button drops focus to the page.
  const stop = (e: { preventDefault: () => void }) => busy && e.preventDefault()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={triggerRef}
        {...{ [MENU_ATTR]: '' }}
        aria-label={`Actions for ${accountName(a)}`}
        aria-disabled={busy || undefined}
        onPointerDown={stop}
        onKeyDown={stop}
        className={trigger}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-52">
        <DropdownMenuItem asChild>
          <Link
            to="/finance/accounting/ledger"
            // A bank account's own is in its company's books; otherwise the company in view, or
            // Pick a company with the account kept.
            search={{ entity: a.bankAccount?.entityId ?? chosen, account: a.id }}
          >
            <ListTreeIcon aria-hidden />
            {CHART_COPY.viewLedger}
          </Link>
        </DropdownMenuItem>
        {items.bank && (
          <DropdownMenuItem asChild>
            <Link to="/finance/bank-accounts" search={(prev) => ({ entity: prev.entity })}>
              <LandmarkIcon aria-hidden />
              {CHART_COPY.bankManaged}
            </Link>
          </DropdownMenuItem>
        )}
        {items.rename && (
          <DropdownMenuItem onSelect={() => onRename(a)}>
            <PencilIcon aria-hidden />
            {everywhere(CHART_COPY.rename)}
          </DropdownMenuItem>
        )}
        {items.switching && single && one && <SwitchItem {...props} company={one} />}
        {items.switching && !single && list.length > 1 && (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ToggleRightIcon aria-hidden />
              Switch on or off
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="min-w-60">
              <DropdownMenuLabel className="text-muted-foreground text-xs">On in</DropdownMenuLabel>
              {list.map((c) => (
                <DropdownMenuCheckboxItem
                  key={c.id}
                  checked={!a.off.includes(c.id)}
                  onCheckedChange={(on) => void actions.switchFor(a, c, on)}
                >
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        )}
        {items.archive && (
          <DropdownMenuItem
            onSelect={() => void keepFocus(triggerRef.current, () => actions.archive(a))}
          >
            <ArchiveIcon aria-hidden />
            {everywhere(CHART_COPY.archive)}
          </DropdownMenuItem>
        )}
        {items.restore && (
          <DropdownMenuItem
            onSelect={() => void keepFocus(triggerRef.current, () => actions.restore(a))}
          >
            <ArchiveRestoreIcon aria-hidden />
            {everywhere(CHART_COPY.restore)}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** "Switch off for Parkview Residences SPV Ltd": one company in view. */
function SwitchItem({ account: a, actions, company }: RowMenuProps & { company: Company }) {
  const on = !a.off.includes(company.id)
  const Icon = on ? ToggleLeftIcon : ToggleRightIcon
  return (
    <DropdownMenuItem onSelect={() => void actions.switchFor(a, company, !on)}>
      <Icon aria-hidden />
      {`Switch ${on ? 'off' : 'on'} for ${company.name}`}
    </DropdownMenuItem>
  )
}
