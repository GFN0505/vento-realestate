import { ORPCError } from '@orpc/client'
import { useQuery } from '@tanstack/react-query'
import { formatDate } from '@vento/ui/lib/format'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { diaryEntryQuery } from './diary-queries'
import { EditEntryForm } from './edit-entry-form'
import type { EntrySheetProps } from './entry-sheet-lazy'
import { EntryActions, EntryView, pastEditWindow } from './entry-view'
import { areaName, DIARY_COPY } from './feed-words'
import { useRelink } from './use-relink'

/**
 * A diary entry over the feed (`?entry=`; detail archetype in a side sheet): the full text, its
 * facts, photos and issue; **Edit** for the author within 24 hours, **Archive** with Undo, and
 * hiding a photo with a reason. Back closes it.
 */
export function EntrySheet({ entryId, onClose, showProject, canResolve }: EntrySheetProps) {
  const open = entryId !== undefined
  // Keep showing the last entry while the sheet slides away.
  const last = useRef(entryId)
  if (entryId) last.current = entryId
  const id = entryId ?? last.current ?? ''
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  const [editing, setEditing] = useState<string | null>(null)
  const query = useQuery({ ...diaryEntryQuery(id), enabled: id !== '' })
  const entry = query.data
  // Edit was offered when pressed (can.edit then); if the 24 hours end mid-edit the form stays,
  // with what was typed, and Save shows the server's refusal.
  const isEditing = editing === id && entry !== undefined
  const relink = useRelink(entry?.linksExpireAt ?? null, () => void query.refetch())
  const gone = query.error instanceof ORPCError && query.error.code === 'NOT_FOUND'

  const close = () => {
    setEditing(null)
    onClose()
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        close()
      }}
    >
      <SheetFrame
        height={height}
        title={
          isEditing
            ? 'Edit entry'
            : entry
              ? `${areaName(entry.area)} · ${formatDate(entry.entryOn)}`
              : 'Diary entry'
        }
        description={
          entry ? (
            <>
              {entry.project.name} · {entry.author.name}
              {!isEditing && pastEditWindow(entry) && (
                <span className="mt-0.5 block text-xs">{DIARY_COPY.editWindow}</span>
              )}
            </>
          ) : undefined
        }
        footer={
          entry && !isEditing ? (
            <EntryActions entry={entry} onEdit={() => setEditing(id)} onArchived={close} />
          ) : undefined
        }
      >
        {gone ? (
          <p role="alert" className="text-[13px] text-muted-foreground">
            {DIARY_COPY.entryGone}
          </p>
        ) : query.isError && !entry ? (
          <div
            role="alert"
            className="flex flex-col items-start gap-3 text-[13px] text-muted-foreground"
          >
            {DIARY_COPY.entryLoadError}
            <button
              type="button"
              onClick={() => void query.refetch()}
              disabled={query.isFetching}
              className="font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
            >
              Try again
            </button>
          </div>
        ) : !entry ? (
          <EntrySkeleton />
        ) : isEditing ? (
          <EditEntryForm
            key={entry.id}
            entry={entry}
            guard={guard}
            onDone={() => setEditing(null)}
          />
        ) : (
          <EntryView
            entry={entry}
            showProject={showProject}
            canResolve={canResolve}
            onLinkExpired={relink}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

function EntrySkeleton() {
  return (
    <div aria-hidden className="flex flex-col gap-4">
      <Skeleton className="h-3.5 w-full" />
      <Skeleton className="h-3.5 w-4/5" />
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex gap-3">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-3 w-40" />
        </div>
      ))}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Skeleton className="aspect-4/3 rounded-lg" />
        <Skeleton className="aspect-4/3 rounded-lg" />
      </div>
    </div>
  )
}
