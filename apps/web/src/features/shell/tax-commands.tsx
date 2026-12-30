import { useRouter } from '@tanstack/react-router'
import { CommandItem } from '@vento/ui/ui/command'
import { LandmarkIcon, PercentIcon } from 'lucide-react'

type Props = {
  close: () => void
  /** Finance create: Record WHT remittance. */
  canCreate: boolean
}

/**
 * Taxes in ⌘K (Finance slice 10 plan §7): **Go to Taxes** and, for Finance create, **Record WHT
 * remittance**, which opens Taxes on the earliest month with WHT left and the sheet on its first
 * tax office to remit (or says there's nothing). The caller shows it only with `finance.tax` and
 * company-wide access.
 */
export function TaxCommands({ close, canCreate }: Props) {
  const router = useRouter()
  const go = (sheet?: 'remit') => () => {
    close()
    void router.navigate({
      to: '/finance/taxes',
      search: (prev) => ({ entity: prev.entity, sheet }),
    })
  }
  return (
    <>
      {canCreate && (
        <CommandItem
          value="finance:record-wht-remittance"
          keywords={[
            'Record WHT remittance',
            'remit withholding tax NRS FIRS state IRS credit notes pay tax office',
          ]}
          onSelect={go('remit')}
        >
          <LandmarkIcon aria-hidden />
          Record WHT remittance
        </CommandItem>
      )}
      <CommandItem
        value="finance:taxes"
        keywords={['Go to Taxes', 'WHT withholding tax due remit credit notes schedule NRS IRS']}
        onSelect={go()}
      >
        <PercentIcon aria-hidden />
        Go to Taxes
      </CommandItem>
    </>
  )
}
