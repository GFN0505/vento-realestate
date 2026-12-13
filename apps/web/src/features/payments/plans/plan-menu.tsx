import type { PlanTemplateRow } from '@vento/shared'
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  EllipsisIcon,
  PencilIcon,
  StarIcon,
  Trash2Icon,
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { PLANS_COPY } from './plans-words'
import type { PlanActions } from './use-plan-actions'

const trigger =
  'inline-flex size-11 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted data-[state=open]:text-foreground md:size-8'

type Props = { plan: PlanTemplateRow; actions: PlanActions; onEdit: () => void }

/** ⋯ on a plan: Edit · Make default · Retire or Restore · Delete (only while unused). */
export function PlanMenu({ plan, actions, onEdit }: Props) {
  const retired = plan.retiredAt !== null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`Actions for ${plan.name}`} className={trigger}>
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        {!retired && (
          <DropdownMenuItem onSelect={onEdit}>
            <PencilIcon aria-hidden />
            {PLANS_COPY.edit}
          </DropdownMenuItem>
        )}
        {!retired && !plan.isDefault && (
          <DropdownMenuItem onSelect={() => void actions.setDefault(plan)}>
            <StarIcon aria-hidden />
            {PLANS_COPY.makeDefault}
          </DropdownMenuItem>
        )}
        {!retired && <DropdownMenuSeparator />}
        {retired ? (
          <DropdownMenuItem onSelect={() => void actions.restore(plan)}>
            <ArchiveRestoreIcon aria-hidden />
            {PLANS_COPY.restore}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => void actions.retire(plan)}>
            <ArchiveIcon aria-hidden />
            {PLANS_COPY.retire}
          </DropdownMenuItem>
        )}
        {plan.inUse === 0 && (
          <DropdownMenuItem variant="destructive" onSelect={() => actions.askDelete(plan)}>
            <Trash2Icon aria-hidden />
            {PLANS_COPY.delete}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
