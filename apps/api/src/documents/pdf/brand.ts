import type { FileKind } from '@vento/shared'
import { and, eq, isNotNull, or } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { files } from '@/db/schema'
import { logger } from '@/lib/logger'
import type { Storage } from '@/storage'
import { imageSize } from '@/storage/image-size'
import { sniffKind } from '@/storage/sniff'

// A brand logo's bytes for a renderer (the PDF, the public page's logo route, a data URI in the
// staff preview). Only a kept `brand_logo` file of this organization is ever read, and its kind is
// sniffed again, so nothing else in the bucket can be served as a logo. A logo that no longer
// reads is dropped (the wordmark shows), never a broken image or a failed render.

export type LogoImage = {
  bytes: Buffer
  kind: Extract<FileKind, 'png' | 'jpeg'>
  contentType: 'image/png' | 'image/jpeg'
  width: number
  height: number
}

/** Logos are 2 MB at most (FILE_PURPOSES.brand_logo); anything bigger isn't one. */
const MAX_LOGO_BYTES = 2 * 1024 * 1024

/**
 * A kept logo's measured size, without reading the file: the public page draws `<img>` with it and
 * the browser fetches the bytes from the logo route. Null when there's no usable logo.
 */
export async function logoSize(
  db: DbOrTx,
  organizationId: string,
  fileId: string | null,
): Promise<{ width: number; height: number } | null> {
  if (!fileId) return null
  const [file] = await db
    .select({ width: files.imageWidth, height: files.imageHeight })
    .from(files)
    .where(
      and(
        eq(files.organizationId, organizationId),
        eq(files.id, fileId),
        eq(files.purpose, 'brand_logo'),
        eq(files.status, 'ready'),
        isNotNull(files.attachedAt),
      ),
    )
  return file?.width && file.height ? { width: file.width, height: file.height } : null
}

export async function loadLogo(
  db: DbOrTx,
  storage: Storage,
  organizationId: string,
  fileId: string | null,
  /** The Settings preview also shows this person's own upload before it's saved. */
  options: { ownUploadBy?: string } = {},
): Promise<LogoImage | null> {
  if (!fileId) return null
  const held = options.ownUploadBy
    ? or(isNotNull(files.attachedAt), eq(files.uploadedByUserId, options.ownUploadBy))
    : isNotNull(files.attachedAt)
  const [file] = await db
    .select({ objectKey: files.objectKey, sizeBytes: files.sizeBytes })
    .from(files)
    .where(
      and(
        eq(files.organizationId, organizationId),
        eq(files.id, fileId),
        eq(files.purpose, 'brand_logo'),
        eq(files.status, 'ready'),
        held,
      ),
    )
  if (!file || file.sizeBytes > MAX_LOGO_BYTES) return null
  try {
    const chunks: Uint8Array[] = []
    for await (const chunk of await storage.readStream(file.objectKey)) chunks.push(chunk)
    const bytes = Buffer.concat(chunks)
    const kind = sniffKind(bytes)
    if (kind !== 'png' && kind !== 'jpeg') return null
    const size = imageSize(kind, bytes)
    if (!size) return null
    return {
      bytes,
      kind,
      contentType: kind === 'png' ? 'image/png' : 'image/jpeg',
      ...size,
    }
  } catch (error) {
    logger.warn('brand_logo_unreadable', {
      organizationId,
      fileId,
      error: error instanceof Error ? error.name : 'unknown',
    })
    return null
  }
}
