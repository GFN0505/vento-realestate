import { Link } from '@tanstack/react-router'
import { PlusIcon } from 'lucide-react'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** **Add diary entry**: the quick-entry page, on this project when there is one. */
export function AddEntryLink({
  projectId,
  className,
  variant = 'default',
}: {
  projectId?: string
  className?: string
  variant?: 'default' | 'outline'
}) {
  return (
    <Link
      to="/diary/new"
      search={(prev) => ({ ...prev, project: projectId ?? prev.project })}
      className={cn(buttonVariants({ variant }), 'max-md:h-11', className)}
    >
      <PlusIcon aria-hidden />
      Add diary entry
    </Link>
  )
}
