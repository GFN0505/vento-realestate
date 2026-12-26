import { useRouter } from '@tanstack/react-router'
import { CommandItem } from '@vento/ui/ui/command'
import { ArrowLeftRightIcon, ListTreeIcon, ScaleIcon } from 'lucide-react'

/**
 * **Go to Trial balance** and **Go to Account ledger** (Finance slice 4 plan §7), inside
 * Finance's group, for whoever opens Accounting. Each keeps the company picked.
 */
export function AccountingReportCommands({
  close,
  between = false,
}: {
  close: () => void
  /** `finance.intercompany`: **Go to Between companies** (Finance slice 5). */
  between?: boolean
}) {
  const router = useRouter()
  const go =
    (
      to:
        | '/finance/accounting/trial-balance'
        | '/finance/accounting/ledger'
        | '/finance/accounting/between-companies',
    ) =>
    () => {
      close()
      void router.navigate({ to, search: (prev: { entity?: string }) => ({ entity: prev.entity }) })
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
