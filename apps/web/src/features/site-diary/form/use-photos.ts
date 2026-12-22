import { MAX_DIARY_PHOTOS, TOO_MANY_PHOTOS_MESSAGE } from '@vento/shared'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  type Fix,
  PHOTO_UNREADABLE,
  PhotoPrepareFailed,
  type PreparedPhoto,
  preparePhoto,
} from '../photos/prepare'

// The entry's photos while the form is open: each one is prepared (compressed, metadata gone)
// as soon as it's added, off the main thread and one at a time, so Save never waits long. If
// preparing stops (the worker crashed), the photo stays with Try again.

export type PickedPhoto = {
  key: string
  status: 'preparing' | 'ready' | 'failed'
  prepared?: PreparedPhoto
  /** An object URL of the thumbnail, once ready. */
  url?: string
  /** The picked file, kept until it's prepared (Try again). */
  file?: File
  /** Why preparing failed: the phone couldn't read it, or preparing stopped (worker crash). */
  failure?: 'unreadable' | 'stopped'
}

let nextKey = 0

type Options = {
  /** How many, and the words past it: the diary's 10 site photos by default. */
  max?: number
  tooMany?: string
  /** Photos already prepared (Edit and send again): shown at once. */
  initial?: readonly PreparedPhoto[]
}

/** Prepared photos as tiles, each with an object URL of its thumbnail. */
function readyTiles(prepared: readonly PreparedPhoto[], urls: Set<string>): PickedPhoto[] {
  return prepared.map((p) => {
    const url = URL.createObjectURL(p.thumb)
    urls.add(url)
    return { key: `p${nextKey++}`, status: 'ready', prepared: p, url }
  })
}

export function usePhotos(fixNow: () => Fix | null, options: Options = {}) {
  const max = options.max ?? MAX_DIARY_PHOTOS
  const tooMany = options.tooMany ?? TOO_MANY_PHOTOS_MESSAGE
  const urls = useRef(new Set<string>())
  const [photos, setPhotos] = useState<PickedPhoto[]>(() =>
    readyTiles(options.initial ?? [], urls.current),
  )
  /** Only "Add up to 10 photos": a photo's own failure shows on its tile. */
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    const held = urls.current
    return () => {
      for (const url of held) URL.revokeObjectURL(url)
    }
  }, [])

  const prepare = useCallback(
    (key: string, file: File) => {
      preparePhoto(file, { fix: fixNow(), now: new Date() })
        .then((prepared) => {
          const url = URL.createObjectURL(prepared.thumb)
          urls.current.add(url)
          setPhotos((list) =>
            list.map((p) => (p.key === key ? { key, status: 'ready', prepared, url } : p)),
          )
        })
        .catch((error: unknown) => {
          // The photo stays in the grid as a failed tile with Try again; nothing else is said.
          const failure = error instanceof PhotoPrepareFailed ? 'stopped' : 'unreadable'
          setPhotos((list) =>
            list.map((p) => (p.key === key ? { key, status: 'failed', file, failure } : p)),
          )
        })
    },
    [fixNow],
  )

  const add = useCallback(
    (files: readonly File[]) => {
      setProblem(null)
      const room = max - photos.length
      if (files.length > room) setProblem(tooMany)
      const taken = files.slice(0, Math.max(0, room))
      const added = taken.map((file) => ({ key: `p${nextKey++}`, file }))
      setPhotos((list) => [
        ...list,
        ...added.map(({ key, file }) => ({ key, status: 'preparing' as const, file })),
      ])
      for (const { key, file } of added) prepare(key, file)
    },
    [photos.length, prepare, max, tooMany],
  )

  /** Try again on a photo whose preparing stopped. */
  const retry = useCallback(
    (key: string) => {
      const photo = photos.find((p) => p.key === key)
      if (photo?.status !== 'failed' || !photo.file) return
      const { file } = photo
      setProblem(null)
      setPhotos((list) => list.map((p) => (p.key === key ? { key, status: 'preparing', file } : p)))
      prepare(key, file)
    },
    [photos, prepare],
  )

  const remove = useCallback((key: string) => {
    setProblem(null)
    setPhotos((list) => {
      const gone = list.find((p) => p.key === key)
      if (gone?.url) {
        URL.revokeObjectURL(gone.url)
        urls.current.delete(gone.url)
      }
      return list.filter((p) => p.key !== key)
    })
  }, [])

  /** After a save the photos belong to the outbox; Undo puts them back. */
  const replace = useCallback((next: PickedPhoto[]) => {
    setProblem(null)
    setPhotos(next)
  }, [])

  return {
    max,
    photos,
    // A photo the phone couldn't read says how to get one it can, while its tile is there.
    problem: problem ?? (photos.some((p) => p.failure === 'unreadable') ? PHOTO_UNREADABLE : null),
    preparing: photos.some((p) => p.status === 'preparing'),
    failed: photos.some((p) => p.status === 'failed'),
    add,
    retry,
    remove,
    replace,
  }
}

export type Photos = ReturnType<typeof usePhotos>
