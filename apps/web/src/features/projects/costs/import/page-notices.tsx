import { Link } from '@tanstack/react-router'
import { ArrowLeftIcon } from 'lucide-react'
import { IMPORT_COPY } from './import-words'

const box = 'rounded-lg border bg-muted/40 px-4 py-3 text-sm'

/** Why this person can't import here: a read-only project, or no permission to add items. */
export function CantImport({ readOnly }: { readOnly: boolean }) {
  return (
    <p role="status" className={box}>
      {readOnly
        ? 'This project is read-only, so a BoQ can’t be imported into it.'
        : IMPORT_COPY.notAllowed}
    </p>
  )
}

/** "← Lekki Pearl": back to the project's BoQ (asks first mid-import). */
export function BackToProject({ projectId, name }: { projectId: string; name: string }) {
  return (
    <Link
      to="/projects/$projectId"
      params={{ projectId }}
      search={{ tab: 'boq' }}
      className="inline-flex w-fit items-center gap-1 rounded-sm font-semibold text-muted-foreground text-sm outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-11"
    >
      <ArrowLeftIcon aria-hidden className="size-4" />
      {name}
    </Link>
  )
}
