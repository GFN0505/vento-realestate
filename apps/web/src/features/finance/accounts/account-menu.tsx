import type { CollectionAccountRow } from '@vento/shared'
import { ArchiveIcon, ArchiveRestoreIcon, EllipsisIcon, PencilIcon } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { type AccountActions, accountLabel } from './use-account-actions'

const trigger =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted data-[state=open]:text-foreground md:size-8'

type Props = { account: CollectionAccountRow; actions: AccountActions; onEdit: () => void }

/** ⋯ on an account: Edit and Archive, or Restore once archived. */
export function AccountMenu({ account, actions, onEdit }: Props) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`Actions for ${accountLabel(account)}`} className={trigger}>
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        {account.archived ? (
          <DropdownMenuItem onSelect={() => void actions.restore(account)}>
            <ArchiveRestoreIcon aria-hidden />
            Restore
          </DropdownMenuItem>
        ) : (
          <>
            <DropdownMenuItem onSelect={onEdit}>
              <PencilIcon aria-hidden />
              Edit
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void actions.archive(account)}>
              <ArchiveIcon aria-hidden />
              Archive
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
