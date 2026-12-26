import { useRouter } from '@tanstack/react-router'
import { CommandItem } from '@vento/ui/ui/command'
import { ListTreeIcon, ScaleIcon } from 'lucide-react'

/**
 * **Go to Trial balance** and **Go to Account ledger** (Finance slice 4 plan §7), inside
 * Finance's group, for whoever opens Accounting. Each keeps the company picked.
 */
export function AccountingReportCommands({ close }: { close: () => void }) {
  const router = useRouter()
  const go = (to: '/finance/accounting/trial-balance' | '/finance/accounting/ledger') => () => {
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
