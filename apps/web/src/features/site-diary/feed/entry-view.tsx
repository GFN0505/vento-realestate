import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { DiaryDetail } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { ArchiveIcon, PencilIcon, RotateCcwIcon } from 'lucide-react'
import { useState } from 'react'
import { IssueCard } from '../issues/issue-card'
import { archiveEntry, openPhoto, restoreEntry, restorePhoto } from './entry-changes'
import { EntryFacts } from './entry-facts'
import { HidePhotoDialog } from './hide-photo-dialog'
import { PhotoGrid } from './photo-grid'

const OFFLINE_NOTE = "You're offline. Changes to an entry need a connection."

type ViewProps = {
  entry: DiaryDetail
  showProject: boolean
  canResolve: boolean
  onLinkExpired: () => void
}

/** Past its 24 hours (and not archived): corrected by a new entry, said under the heading. */
export const pastEditWindow = (entry: DiaryDetail, now = Date.now()) =>
  entry.archivedAt === null && !entry.can.edit && Date.parse(entry.editableUntil) < now

/** The entry read: text, facts, photos (hide and restore), and its issue. */
export function EntryView({ entry, showProject, canResolve, onLinkExpired }: ViewProps) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const [hiding, setHiding] = useState<string | null>(null)
  const [restoring, setRestoring] = useState(false)
  const archived = entry.archivedAt !== null
  const change = online && entry.can.hidePhotos
  const issuePhoto = entry.issue?.photoId
    ? entry.photos.find((p) => p.id === entry.issue?.photoId && !p.hidden && p.thumbUrl)
    : undefined

  return (
    <>
      {archived && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border bg-muted/50 px-4 py-3 text-[13px] text-muted-foreground"
        >
          This entry is archived. It's kept as a record and left out of the feed.
          {entry.can.restore && (
            <Button
              size="sm"
              variant="outline"
              disabled={!online || restoring}
              aria-busy={restoring || undefined}
              onClick={() => {
                setRestoring(true)
                void restoreEntry(queryClient, entry.id).finally(() => setRestoring(false))
              }}
              className="max-md:h-11"
            >
              <RotateCcwIcon aria-hidden />
              Restore entry
            </Button>
          )}
        </div>
      )}
      <p className="whitespace-pre-line text-[15px] leading-relaxed">{entry.workDone}</p>
      <EntryFacts
        entry={entry}
        project={
          showProject ? (
            <Link
              to="/projects/$projectId"
              params={{ projectId: entry.project.id }}
              search={(prev) => ({ entity: (prev as { entity?: string }).entity, tab: 'diary' })}
              preload="intent"
              className="font-medium text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
            >
              {entry.project.name}
            </Link>
          ) : null
        }
      />
      {entry.photos.length > 0 && (
        <PhotoGrid
          entry={entry}
          onOpen={(photoId) => void openPhoto(photoId)}
          onHide={change ? setHiding : null}
          onRestore={change ? (photoId) => void restorePhoto(queryClient, photoId) : null}
          onLinkExpired={onLinkExpired}
        />
      )}
      {entry.issue && (
        <IssueCard
          issue={entry.issue}
          canChange={canResolve && online && !archived}
          photo={
            issuePhoto?.thumbUrl ? (
              <img
                src={issuePhoto.thumbUrl}
                alt={`Issue: ${entry.issue.description}`}
                width={200}
                height={150}
                loading="lazy"
                decoding="async"
                onError={onLinkExpired}
                className="aspect-4/3 w-40 rounded-lg border object-cover"
              />
            ) : undefined
          }
        />
      )}
      {!online && (entry.can.edit || entry.can.archive || change) && (
        <p role="status" className="text-muted-foreground text-xs">
          {OFFLINE_NOTE}
        </p>
      )}
      <HidePhotoDialog photoId={hiding} onClose={() => setHiding(null)} />
    </>
  )
}

type ActionsProps = { entry: DiaryDetail; onEdit: () => void; onArchived: () => void }

/** The sheet's footer: **Edit** (the author within 24 hours) and **Archive** (with Undo). */
export function EntryActions({ entry, onEdit, onArchived }: ActionsProps) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const [archiving, setArchiving] = useState(false)
  if (!entry.can.edit && !entry.can.archive) return null
  return (
    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
      {entry.can.archive ? (
        <Button
          variant="ghost"
          disabled={!online || archiving}
          aria-busy={archiving || undefined}
          onClick={() => {
            setArchiving(true)
            void archiveEntry(queryClient, entry.id).then((done) => {
              setArchiving(false)
              if (done) onArchived()
            })
          }}
          className="text-destructive hover:text-destructive max-md:h-11"
        >
          <ArchiveIcon aria-hidden />
          Archive entry
        </Button>
      ) : (
        <span />
      )}
      {entry.can.edit && (
        <Button variant="outline" disabled={!online} onClick={onEdit} className="max-md:h-11">
          <PencilIcon aria-hidden />
          Edit entry
        </Button>
      )}
    </div>
  )
}
