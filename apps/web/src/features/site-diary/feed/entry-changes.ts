import type { QueryClient } from '@tanstack/react-query'
import type { DiaryDetail } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiErrorAt } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { DIARY_TOAST } from '../diary-toast'
import { invalidateSite, refreshEntry } from './diary-queries'
import { DIARY_COPY } from './feed-words'

/*
 * The entry sheet's writes. Reversible ones run at once with Undo (undo over confirm); each
 * answers with the entry, shown at once. Online only: these never queue (only new entries do).
 */

const UNDO_MS = 8000

function online(): boolean {
  if (connection.isOnline()) return true
  toast.error(OFFLINE_SAVE_ERROR, DIARY_TOAST)
  return false
}

async function run(
  queryClient: QueryClient,
  write: () => Promise<DiaryDetail>,
): Promise<DiaryDetail | null> {
  if (!online()) return null
  try {
    const entry = await write()
    refreshEntry(queryClient, entry)
    return entry
  } catch (error) {
    toastApiErrorAt(error, DIARY_TOAST)
    // What's shown may be out of date (archived or changed meanwhile).
    invalidateSite(queryClient)
    return null
  }
}

export async function restoreEntry(queryClient: QueryClient, id: string): Promise<boolean> {
  const entry = await run(queryClient, () => client.projects.diary.restore({ id }))
  if (entry) toast.success(DIARY_COPY.restored, DIARY_TOAST)
  return entry !== null
}

/** "Site diary entry archived · Undo". */
export async function archiveEntry(queryClient: QueryClient, id: string): Promise<boolean> {
  const entry = await run(queryClient, () => client.projects.diary.archive({ id }))
  if (entry) {
    toast.success(DIARY_COPY.archived, {
      ...DIARY_TOAST,
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void restoreEntry(queryClient, id) },
    })
  }
  return entry !== null
}

export async function restorePhoto(queryClient: QueryClient, photoId: string): Promise<boolean> {
  const entry = await run(queryClient, () => client.projects.diary.restorePhoto({ photoId }))
  if (entry) toast.success(DIARY_COPY.photoRestored, DIARY_TOAST)
  return entry !== null
}

/** "Photo hidden · Undo": nobody sees it until it's restored; the file is kept. */
export async function hidePhoto(
  queryClient: QueryClient,
  photoId: string,
  reason: string,
): Promise<boolean> {
  const entry = await run(queryClient, () =>
    client.projects.diary.hidePhoto({ photoId, reason: reason.trim() }),
  )
  if (entry) {
    toast.success(DIARY_COPY.photoHidden, {
      ...DIARY_TOAST,
      duration: UNDO_MS,
      action: { label: 'Undo', onClick: () => void restorePhoto(queryClient, photoId) },
    })
  }
  return entry !== null
}

/**
 * Opens a visible photo full size in a new tab through a fresh 5-minute link (decision 0025).
 * The tab opens before the request, because browsers block tabs opened after an await.
 */
export async function openPhoto(photoId: string): Promise<void> {
  if (!online()) return
  const tab = window.open('', '_blank')
  // The storage page must not reach back into this one.
  if (tab) tab.opener = null
  try {
    const { url } = await client.projects.diary.photoLink({ photoId, disposition: 'inline' })
    if (tab) tab.location.replace(url)
    else window.location.assign(url)
  } catch (error) {
    tab?.close()
    toastApiErrorAt(error, DIARY_TOAST)
  }
}
