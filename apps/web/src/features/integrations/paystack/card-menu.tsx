import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon, KeyRoundIcon, LandmarkIcon, UnplugIcon } from 'lucide-react'
import { useRef } from 'react'
import { rememberOpener } from '@/lib/use-return-focus'
import { INTEGRATIONS_COPY } from './integrations-words'
import type { CardHandlers } from './paystack-card'

const trigger =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted data-[state=open]:text-foreground md:size-8'

type Props = { company: string; entityId: string; on: CardHandlers }

/** ⋯ on a connected card (Finance edit): Change keys, Change settlement account, Disconnect. */
export function CardMenu({ company, entityId, on }: Props) {
  // The item leaves with the menu: focus comes back to ⋯ when the sheet closes.
  const ref = useRef<HTMLButtonElement>(null)
  const pick = (open: (id: string) => void) => () => {
    rememberOpener(ref.current)
    open(entityId)
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        ref={ref}
        aria-label={`Paystack actions for ${company}`}
        className={trigger}
        onPointerEnter={on.preloadConnect}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        <DropdownMenuItem onSelect={pick(on.connect)}>
          <KeyRoundIcon aria-hidden />
          {INTEGRATIONS_COPY.changeKeys}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={pick(on.settlement)}>
          <LandmarkIcon aria-hidden />
          {INTEGRATIONS_COPY.changeSettlement}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={pick(on.disconnect)}>
          <UnplugIcon aria-hidden />
          {INTEGRATIONS_COPY.disconnect}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
