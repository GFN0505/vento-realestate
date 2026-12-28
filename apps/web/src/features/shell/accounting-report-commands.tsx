import { useRouter } from '@tanstack/react-router'
import { CommandItem } from '@vento/ui/ui/command'
import {
  ArrowLeftRightIcon,
  CalendarCheckIcon,
  ListTreeIcon,
  LockIcon,
  ScaleIcon,
} from 'lucide-react'

/**
 * **Go to Trial balance** and **Go to Account ledger** (Finance slice 4 plan §7), inside
 * Finance's group, for whoever opens Accounting. Each keeps the company picked.
 */
export function AccountingReportCommands({
  close,
  between = false,
  monthLocking = 'none',
}: {
  close: () => void
  /** `finance.intercompany`: **Go to Between companies** (Finance slice 5). */
  between?: boolean
  /**
   * `finance.close` (Finance slice 6): **Go to Month locking**, and with Accounting edit **Lock a
   * month**, which opens the Lock sheet for the picked company (or Pick a company first).
   */
  monthLocking?: 'none' | 'view' | 'lock'
}) {
  const router = useRouter()
  const go =
    (
      to:
        | '/finance/accounting/trial-balance'
        | '/finance/accounting/ledger'
        | '/finance/accounting/between-companies'
        | '/finance/accounting/month-locking',
      sheet?: 'lock',
    ) =>
    () => {
      close()
      void router.navigate({
        to,
        search: (prev: { entity?: string }) => ({ entity: prev.entity, ...(sheet && { sheet }) }),
      })
    }
  return (
    <>
      <CommandItem
        value="finance:trial-balance"
        keywords={['Go to Trial balance', 'accounting tb debits credits balances as at books']}
        onSelect={go('/finance/accounting/trial-balance')}
      >
        <ScaleIcon aria-hidden />
        Go to Trial balance
      </CommandItem>
      {monthLocking !== 'none' && (
        <CommandItem
          value="finance:month-locking"
          keywords={['Go to Month locking', 'period close lock month end checklist reopen books']}
          onSelect={go('/finance/accounting/month-locking')}
        >
          <CalendarCheckIcon aria-hidden />
          Go to Month locking
        </CommandItem>
      )}
      {monthLocking === 'lock' && (
        <CommandItem
          value="finance:lock-month"
          keywords={['Lock a month', 'lock month end close period november december books']}
          onSelect={go('/finance/accounting/month-locking', 'lock')}
        >
          <LockIcon aria-hidden />
          Lock a month
        </CommandItem>
      )}
      {between && (
        <CommandItem
          value="finance:between-companies"
          keywords={[
            'Go to Between companies',
            'intercompany due from due to related companies group owed agrees differs',
          ]}
          onSelect={go('/finance/accounting/between-companies')}
        >
          <ArrowLeftRightIcon aria-hidden />
          Go to Between companies
        </CommandItem>
      )}
      <CommandItem
        value="finance:account-ledger"
        keywords={['Go to Account ledger', 'accounting gl lines running balance statement books']}
        onSelect={go('/finance/accounting/ledger')}
      >
        <ListTreeIcon aria-hidden />
        Go to Account ledger
      </CommandItem>
    </>
  )
}
