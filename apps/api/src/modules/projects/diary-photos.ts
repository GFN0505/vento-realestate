import { ORPCError } from '@orpc/server'
import { type DiaryPhotoInput, DOWNLOAD_URL_SECONDS, type FilePurpose } from '@vento/shared'
import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import { actorOf, type ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { files } from '@/db/schema'
import { badRequest } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import { attachKeptFiles, contentDisposition, keepUpload } from '@/modules/files/files.records'
import { inSeconds } from '@/modules/files/files.service'

// Site photos (decision 0032): each photo is two `site_photo` uploads by the author, a full
// file and a phone-made thumbnail. Kept before the entry's transaction (bucket copies hold no
// row lock), attached inside it. Links are 5 minutes, signed in one batch per read and audited
// once per batch; a hidden photo is never linked.

const FILE_UNAVAILABLE = 'Some photos are no longer available. Add them again.'

const fileIdsOf = (photos: readonly Pick<DiaryPhotoInput, 'fileId' | 'thumbFileId'>[]) =>
  photos.flatMap((p) => [p.fileId, p.thumbFileId])

export const isFileUnavailable = (e: unknown): boolean =>
  e instanceof ORPCError &&
  (e.data as { reason?: string } | undefined)?.reason === 'file_unavailable'

/**
 * Copies every file to `kept/` before the transaction. Any that isn't the caller's finished,
 * unattached upload for `purpose` (a site photo; a delivery note's for goods received) is
 * BAD_REQUEST `file_unavailable` with all such ids, so the outbox uploads just those again.
 */
export async function keepPhotos(
  ctx: ServiceContext,
  photos: readonly Pick<DiaryPhotoInput, 'fileId' | 'thumbFileId'>[],
  purpose: FilePurpose = 'site_photo',
): Promise<void> {
  const missing: string[] = []
  for (const fileId of fileIdsOf(photos)) {
    try {
      await keepUpload(ctx, fileId, purpose)
    } catch (e) {
      if (!isFileUnavailable(e)) throw e
      missing.push(fileId)
    }
  }
  if (missing.length) throw badRequest('file_unavailable', FILE_UNAVAILABLE, { fileIds: missing })
}

/**
 * Marks the kept files as held, inside the entry's transaction, in one statement; same refusal
 * as keepPhotos, naming every id that wasn't attached (the transaction then rolls back).
 */
export async function attachPhotos(
  tx: DbOrTx,
  ctx: ServiceContext,
  photos: readonly Pick<DiaryPhotoInput, 'fileId' | 'thumbFileId'>[],
  purpose: FilePurpose = 'site_photo',
): Promise<void> {
  const wanted = fileIdsOf(photos)
  const attached = await attachKeptFiles(tx, ctx, wanted, purpose)
  const missing = wanted.filter((id) => !attached.has(id))
  if (missing.length) throw badRequest('file_unavailable', FILE_UNAVAILABLE, { fileIds: missing })
}

export type SignedBatch = { urls: Map<string, string>; expiresAt: string | null }

/** The photo purposes this signer serves, and the name a browser gives the opened file. */
export type PhotoPurpose = Extract<FilePurpose, 'site_photo' | 'delivery_note'>
const PHOTO_FILENAME: Record<PhotoPurpose, string> = {
  site_photo: 'Site photo.jpg',
  delivery_note: 'Delivery note.jpg',
}

/**
 * Inline links to these attached files of `purpose`, in one query: thumbnails for a feed or a
 * detail, or a receipt's delivery-note photos. Files of another purpose or organization are left
 * out. Audited once when any link is signed; `count` is the number of links unless the caller
 * counts something else (a delivery-note photo is two files).
 */
export async function signPhotoFiles(
  db: DbOrTx,
  ctx: ServiceContext,
  fileIds: readonly string[],
  audit: {
    target: { type: string; id?: string | null; label?: string | null }
    meta: object
    count?: (urls: ReadonlyMap<string, string>) => number
  },
  purpose: PhotoPurpose = 'site_photo',
): Promise<SignedBatch> {
  if (fileIds.length === 0) return { urls: new Map(), expiresAt: null }
  const rows = await db
    .select({ id: files.id, objectKey: files.objectKey, contentType: files.contentType })
    .from(files)
    .where(
      and(
        eq(files.organizationId, ctx.organizationId),
        inArray(files.id, [...fileIds]),
        eq(files.purpose, purpose),
        eq(files.status, 'ready'),
        isNotNull(files.attachedAt),
      ),
    )
  if (rows.length === 0) return { urls: new Map(), expiresAt: null }
  const expiresAt = inSeconds(DOWNLOAD_URL_SECONDS)
  const urls = new Map<string, string>()
  for (const row of rows) {
    urls.set(
      row.id,
      await ctx.storage.signDownload(row.objectKey, {
        expiresInSeconds: DOWNLOAD_URL_SECONDS,
        contentType: row.contentType ?? 'image/jpeg',
        contentDisposition: contentDisposition('inline', PHOTO_FILENAME[purpose]),
      }),
    )
  }
  await recordAudit(db, {
    organizationId: ctx.organizationId,
    action: 'projects.file.link_issued',
    actor: actorOf(ctx),
    target: audit.target,
    metadata: {
      ...audit.meta,
      purpose,
      disposition: 'inline',
      count: audit.count ? audit.count(urls) : urls.size,
    },
  })
  return { urls, expiresAt }
}
