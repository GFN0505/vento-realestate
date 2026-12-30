import { useRouter } from '@tanstack/react-router'
import { CommandItem } from '@vento/ui/ui/command'
import { PlugIcon } from 'lucide-react'

/**
 * Paystack in ⌘K (Finance slice 11 plan §7): **Connect Paystack** opens Settings → Integrations
 * with the connect sheet on the first company that can still connect (or says every company has
 * it). **Go to Integrations** is the settings section's own. The caller shows it only with
 * `finance.paystack`, Finance edit and company-level access.
 */
export function PaystackCommands({ close }: { close: () => void }) {
  const router = useRouter()
  return (
    <CommandItem
      value="finance:connect-paystack"
      keywords={[
        'Connect Paystack',
        'paystack secret key integration online payments virtual accounts transfers card',
      ]}
      onSelect={() => {
        close()
        void router.navigate({
          to: '/settings/integrations',
          search: (prev) => ({ entity: prev.entity, sheet: 'connect' }),
        })
      }}
    >
      <PlugIcon aria-hidden />
      Connect Paystack
    </CommandItem>
  )
}
