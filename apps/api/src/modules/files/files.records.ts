import { createHash } from 'node:crypto'
import {
  DOWNLOAD_URL_SECONDS,
  FILE_KINDS,
  FILE_PURPOSES,
  type FilePurpose,
  isHeldForReview,
  isUploadable,
} from '@vento/shared'
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/pg-core'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { files } from '@/db/schema'
import { badRequest, notFound } from '@/lib/errors'
import { logger } from '@/lib/logger'
import { keptKey, reviewKey, type Storage, StorageError } from '@/storage'
import { SNIFF_BYTES, sniffKind } from '@/storage/sniff'
import { inSeconds } from './files.service'
import { stripJpegMetadata } from './jpeg-clean'

// The API for modules that hold files (land documents first; receipts, photos, KYC later),
// decision 0025: attach a finished upload to a record, and sign a link to read it back.

const FILE_UNAVAILABLE = 'This file is no longer available. Upload it again.'

export type AttachedFile = {
  id: string
  originalName: string
  contentType: string
  sizeBytes: number
  sha256: string
}

/** The caller's finished, unattached upload for this purpose; anything else is missing. */
const attachable = (
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
  fileId: string,
  purpose: FilePurpose,
) =>
  and(
    eq(files.id, fileId),
    eq(files.organizationId, ctx.organizationId),
    eq(files.uploadedByUserId, ctx.user.id),
    eq(files.purpose, purpose),
    eq(files.status, 'ready'),
    isNull(files.attachedAt),
  )

/**
 * Copies the caller's finished upload from `incoming/` to `kept/` (checked by size), before the
 * record's transaction opens, so no row lock is held across a bucket round trip (review: the
 * parcel counter was). Idempotent: a copy already there is reused. Then `attachFile(…, { kept:
 * true })` inside the transaction only checks and updates. A file that isn't attachable is
 * BAD_REQUEST `file_unavailable` here already.
 */
export async function keepUpload(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'user'> & { storage: Storage },
  fileId: string,
  purpose: FilePurpose,
): Promise<void> {
  const [file] = await ctx.db
    .select({ objectKey: files.objectKey, sizeBytes: files.sizeBytes })
    .from(files)
    .where(attachable(ctx, fileId, purpose))
  if (!file) throw badRequest('file_unavailable', FILE_UNAVAILABLE)
  await keepCopy(ctx.storage, file.objectKey, keptKey(ctx.organizationId, fileId), file.sizeBytes)
}

/**
 * Marks the caller's finished upload as held by a record, inside the record's own transaction:
 * one conditional update that records the kept key. The file must be this organization's,
 * uploaded by this person, for this purpose, ready and not held by another record. Anything else
 * (another organization's included) is the same BAD_REQUEST `file_unavailable`, so it says
 * nothing about other rows. The sweep removes the `incoming/` copy later.
 *
 * Without `kept` (keepUpload already ran) it makes the bucket-side copy first, inside the
 * caller's transaction. The copy can't be part of the transaction. If the update loses a race,
 * or the caller's transaction rolls back, the `kept/` copy is an orphan nothing points at.
 * That's accepted for now (a few MB, never served: links read only keys recorded on attached
 * rows) and reconciled later against the bucket listing. A retry reuses it rather than
 * overwriting (bucket lock).
 */
export async function attachFile(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'> & { storage: Storage },
  fileId: string,
  purpose: FilePurpose,
  options: { kept?: boolean } = {},
): Promise<AttachedFile> {
  const kept = keptKey(ctx.organizationId, fileId)
  if (!options.kept) {
    const [file] = await tx
      .select({ objectKey: files.objectKey, sizeBytes: files.sizeBytes })
      .from(files)
      .where(attachable(ctx, fileId, purpose))
    if (!file) throw badRequest('file_unavailable', FILE_UNAVAILABLE)
    await keepCopy(ctx.storage, file.objectKey, kept, file.sizeBytes)
  }
  const [row] = await tx
    .update(files)
    .set({ attachedAt: new Date(), objectKey: kept })
    .where(attachable(ctx, fileId, purpose))
    .returning({
      id: files.id,
      originalName: files.originalName,
      contentType: files.contentType,
      sizeBytes: files.sizeBytes,
      sha256: files.sha256,
    })
  if (!row?.contentType || !row.sha256) throw badRequest('file_unavailable', FILE_UNAVAILABLE)
  return { ...row, contentType: row.contentType, sha256: row.sha256 }
}

/**
 * attachFile(…, { kept: true }) for many files in one statement: each file that is still the
 * caller's finished, unattached upload for this purpose (with its sniffed type and hash) is
 * marked held and pointed at its `kept/` key. Returns the ids it attached; the caller diffs them
 * against what it asked for. keepUpload must have run for every id first.
 */
export async function attachKeptFiles(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
  fileIds: readonly string[],
  purpose: FilePurpose,
): Promise<Set<string>> {
  if (fileIds.length === 0) return new Set()
  // keptKey stays the one place the key is made: one CASE arm per id.
  const keys = sql.join(
    fileIds.map((id) => sql`when ${id}::uuid then ${keptKey(ctx.organizationId, id)}`),
    sql` `,
  )
  const rows = await tx
    .update(files)
    .set({ attachedAt: new Date(), objectKey: sql`case ${files.id} ${keys} end` })
    .where(
      and(
        inArray(files.id, [...fileIds]),
        eq(files.organizationId, ctx.organizationId),
        eq(files.uploadedByUserId, ctx.user.id),
        eq(files.purpose, purpose),
        eq(files.status, 'ready'),
        isNull(files.attachedAt),
        isNotNull(files.contentType),
        isNotNull(files.sha256),
      ),
    )
    .returning({ id: files.id })
  return new Set(rows.map((r) => r.id))
}

/** Copies to `kept/` unless an earlier attempt already did, then checks the size arrived. */
async function keepCopy(storage: Storage, from: string, to: string, sizeBytes: number) {
  if ((await storage.head(to))?.sizeBytes === sizeBytes) return
  try {
    await storage.copyObject(from, to)
  } catch (error) {
    // The incoming bytes are gone (swept a moment ago): the person uploads again.
    if (error instanceof StorageError && error.kind === 'not_found') {
      throw badRequest('file_unavailable', FILE_UNAVAILABLE)
    }
    throw error
  }
  if ((await storage.head(to))?.sizeBytes !== sizeBytes) {
    throw new Error('The kept copy does not match the upload')
  }
}

/**
 * A file the server made itself (a document, decision 0037), stored once and held by the record
 * in the caller's transaction: written straight to `kept/` and recorded ready and attached, with
 * its hash. Only purposes marked `uploadable: false` take this path, so no upload can pose as a
 * generated document and no generated document skips the upload checks by another purpose. If the
 * transaction rolls back, the bytes are an orphan nothing points at (as attachFile's copy).
 */
export async function storeGenerated(
  tx: DbOrTx,
  // Only the uploader's id is kept: a background job passes the person it works for. Null only
  // for a Paystack receipt's PDF, which no person drew (files_uploader_or_application).
  ctx: Pick<ServiceContext, 'organizationId'> & { user: { id: string } | null; storage: Storage },
  file: { purpose: FilePurpose; bytes: Uint8Array; contentType: string; name: string },
): Promise<{ id: string }> {
  if (isUploadable(file.purpose) || isHeldForReview(file.purpose)) {
    throw new Error(`${file.purpose} files come from outside, not the server`)
  }
  const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`)
  const id = rows[0]?.id
  if (!id) throw new Error('uuidv7() returned nothing')
  const key = keptKey(ctx.organizationId, id)
  await ctx.storage.putObject(key, file.bytes, file.contentType)
  const now = new Date()
  await tx.insert(files).values({
    id,
    organizationId: ctx.organizationId,
    purpose: file.purpose,
    status: 'ready',
    objectKey: key,
    originalName: file.name,
    declaredType: file.contentType,
    contentType: file.contentType,
    sizeBytes: file.bytes.byteLength,
    sha256: createHash('sha256').update(file.bytes).digest('hex'),
    uploadedByUserId: ctx.user?.id ?? null,
    completedAt: now,
    attachedAt: now,
  })
  return { id }
}

export type DownloadLink = { url: string; expiresAt: string }

/** Purposes whose files came from outside the organization and aren't malware-scanned yet. */
const ATTACHMENT_ONLY: ReadonlySet<FilePurpose> = new Set([
  'application_document',
  'sales_contract',
  'kyc_document',
  // A vendor's invoice (Finance slice 8): their PDF or photo, so a download, never inline.
  'vendor_invoice',
  // A buyer's bank receipt from the payment page (B3b): a stranger's file, never opened in the app.
  'transfer_proof',
])

/**
 * A 5-minute link to a file a record of this organization holds, for the purpose the caller
 * holds it under, served with the sniffed type, a forced Content-Disposition and no caching.
 * Anything else (not attached, another purpose, another organization) is NOT_FOUND. The owning
 * module checks view permission and company access first, and audits the link it issues;
 * links are never cached or logged.
 */
export async function signDownload(
  ctx: Pick<ServiceContext, 'db' | 'organizationId'> & { storage: Storage },
  fileId: string,
  options: {
    purpose: FilePurpose
    disposition: 'inline' | 'attachment'
    filename: string
    /** Shorter than the default for a stranger's file (a buyer's bank receipt: 60 s). */
    seconds?: number
  },
): Promise<DownloadLink> {
  // A file from outside (an applicant's ID photo or CAC PDF; a buyer's KYC document or signed
  // contract staff scanned or received), not yet scanned for malware, is never opened in the browser: always a download
  // (security review, decisions 0025 and 0047).
  if (ATTACHMENT_ONLY.has(options.purpose) && options.disposition !== 'attachment') {
    throw new Error(`${options.purpose} files are downloaded as attachments only`)
  }
  const [file] = await ctx.db
    .select({
      objectKey: files.objectKey,
      contentType: files.contentType,
      purpose: files.purpose,
      copiedFromFileId: files.copiedFromFileId,
    })
    .from(files)
    .where(
      and(
        eq(files.id, fileId),
        eq(files.organizationId, ctx.organizationId),
        eq(files.status, 'ready'),
        isNotNull(files.attachedAt),
      ),
    )
  // Compared here rather than in SQL, so a purpose the enum doesn't know yet reads as missing.
  if (!file?.contentType || file.purpose !== options.purpose) throw notFound()
  const seconds = Math.min(options.seconds ?? DOWNLOAD_URL_SECONDS, DOWNLOAD_URL_SECONDS)
  const expiresAt = inSeconds(seconds)
  // Accept's kept copy of an applicant's file is still a file a stranger sent: downloaded only,
  // whatever the caller asked for (decision 0047).
  const disposition = file.copiedFromFileId ? 'attachment' : options.disposition
  const url = await ctx.storage.signDownload(file.objectKey, {
    expiresInSeconds: seconds,
    contentType: file.contentType,
    contentDisposition: contentDisposition(
      disposition,
      withExtension(options.filename, file.contentType),
    ),
  })
  return { url, expiresAt }
}

/** "C of O" + application/pdf → "C of O.pdf"; a name that already says the kind is kept. */
export function withExtension(filename: string, contentType: string): string {
  const kind = Object.values(FILE_KINDS).find((k) => k.contentType === contentType)
  if (!kind) return filename
  const ext = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase()
  const known = filename.includes('.') && (kind.extensions as readonly string[]).includes(ext)
  return known ? filename : `${filename}.${kind.extensions[0]}`
}

const NOT_HEADER_SAFE = /[^\x20-\x7e]|["\\]/g

/** RFC 6266: an ASCII fallback for old clients plus the UTF-8 name (e.g. "Ọ̀dúnayọ̀ receipt.pdf"). */
export function contentDisposition(kind: 'inline' | 'attachment', filename: string): string {
  const fallback = filename.replace(NOT_HEADER_SAFE, '_')
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

/** Purposes held for review (decision 0047): the public pages write them, the sweep removes them. */
export const HELD_PURPOSES = ['application_document', 'transfer_proof'] as const
export type HeldPurpose = (typeof HELD_PURPOSES)[number]

/** What a released file is called until the sweep removes it. */
export const RELEASED_NAME = 'released'

/**
 * Releases files held for review (decision 0047): `ready` → `deleting`, in the caller's
 * transaction, once the record no longer points at them (the caller clears or deletes that
 * first; the guard refuses otherwise). `pnpm files sweep` then deletes each `review/` object and its row. Files of any other
 * purpose are left alone (and the guard would refuse them anyway). Returns how many moved.
 */
export async function releaseReviewFiles(
  tx: DbOrTx,
  organizationId: string,
  fileIds: readonly string[],
): Promise<number> {
  if (fileIds.length === 0) return 0
  const moved = await tx
    .update(files)
    // The applicant's file name may name them ("adaeze-okonkwo-nin.jpg"): gone at once, not only
    // when the sweep removes the row (review M3).
    .set({ status: 'deleting', originalName: RELEASED_NAME, updatedAt: sql`now()` })
    .where(
      and(
        eq(files.organizationId, organizationId),
        inArray(files.id, [...fileIds]),
        inArray(files.purpose, [...HELD_PURPOSES]),
        eq(files.status, 'ready'),
        isNotNull(files.attachedAt),
      ),
    )
    .returning({ id: files.id })
  return moved.length
}

// Files from outside, held for review (decision 0047) --------------------------------------------
// The public application form's ID photo and CAC certificate arrive in its POST, with no signed-in
// uploader. They are checked by content here (never by name or the browser's type), JPEGs lose
// their metadata, and the bytes go straight to `review/` under a fresh id before the submit's
// transaction; that transaction records the rows. Nothing about the person is in a key or a name.

export type ReviewKind = 'jpeg' | 'pdf' | 'png'

export type ReviewUpload =
  | { ok: true; kind: ReviewKind; bytes: Uint8Array }
  /** `kind`: not one of the allowed kinds; `size`: over the purpose's limit; `unreadable`. */
  | { ok: false; problem: 'kind' | 'size' | 'unreadable'; sizeBytes: number }

/**
 * Checks one file for `application_document` by its bytes: the size limit, the sniffed kind
 * against `allowed`, and for a JPEG every metadata segment dropped (then walked clean again).
 */
export function prepareReviewUpload(
  bytes: Uint8Array,
  allowed: readonly ReviewKind[],
): ReviewUpload {
  if (bytes.byteLength > FILE_PURPOSES.application_document.maxBytes) {
    return { ok: false, problem: 'size', sizeBytes: bytes.byteLength }
  }
  const kind = sniffKind(bytes.subarray(0, SNIFF_BYTES))
  if (kind !== 'jpeg' && kind !== 'pdf') {
    return { ok: false, problem: 'kind', sizeBytes: bytes.byteLength }
  }
  // PNG is transfer_proof's (prepareProof); the application form takes JPEG and PDF only.
  if (!allowed.includes(kind)) return { ok: false, problem: 'kind', sizeBytes: bytes.byteLength }
  if (kind === 'pdf') return { ok: true, kind, bytes }
  const clean = stripJpegMetadata(bytes)
  return clean
    ? { ok: true, kind, bytes: clean }
    : { ok: false, problem: 'unreadable', sizeBytes: bytes.byteLength }
}

/** An object put under `review/`, not yet recorded. */
export type ReviewObject = {
  id: string
  key: string
  kind: ReviewKind
  sizeBytes: number
  sha256: string
  /** A fixed name by what it is ("ID photo.jpg"): never the applicant's own file name. */
  name: string
}

/**
 * Puts a prepared file under `review/org/{organizationId}/{id}` with a fresh id, before the
 * caller's transaction. If that transaction doesn't record it, the caller discards it.
 */
export async function putForReview(
  db: DbOrTx,
  storage: Storage,
  organizationId: string,
  file: { kind: ReviewKind; bytes: Uint8Array; name: string },
): Promise<ReviewObject> {
  const { rows } = await db.execute<{ id: string }>(sql`select uuidv7() as id`)
  const id = rows[0]?.id
  if (!id) throw new Error('uuidv7() returned nothing')
  const key = reviewKey(organizationId, id)
  const contentType = FILE_KINDS[file.kind].contentType
  await storage.putObject(key, file.bytes, contentType)
  return {
    id,
    key,
    kind: file.kind,
    sizeBytes: file.bytes.byteLength,
    sha256: createHash('sha256').update(file.bytes).digest('hex'),
    name: withExtension(file.name, contentType),
  }
}

/** Records objects putForReview made as ready, attached and with no uploader, in the caller's tx. */
export async function recordReviewFiles(
  tx: DbOrTx,
  organizationId: string,
  objects: readonly ReviewObject[],
  purpose: HeldPurpose = 'application_document',
): Promise<void> {
  if (objects.length === 0) return
  await tx.insert(files).values(
    objects.map((o) => {
      const contentType = FILE_KINDS[o.kind].contentType
      return {
        id: o.id,
        organizationId,
        purpose,
        status: 'ready' as const,
        objectKey: o.key,
        originalName: o.name,
        // The sniffed type: the browser's own claim is never stored.
        declaredType: contentType,
        contentType,
        sizeBytes: o.sizeBytes,
        sha256: o.sha256,
        uploadedByUserId: null,
        completedAt: sql`now()`,
        attachedAt: sql`now()`,
      }
    }),
  )
}

/** A file held for review, as Accept copies it. */
export type HeldFile = {
  id: string
  objectKey: string
  originalName: string
  contentType: string
  sizeBytes: number
  sha256: string
}

/** These files still held for review (ready, attached, `application_document`), this organization's. */
export async function heldReviewFiles(
  db: DbOrTx,
  organizationId: string,
  fileIds: readonly string[],
): Promise<HeldFile[]> {
  if (fileIds.length === 0) return []
  const rows = await db
    .select({
      id: files.id,
      objectKey: files.objectKey,
      originalName: files.originalName,
      contentType: files.contentType,
      sizeBytes: files.sizeBytes,
      sha256: files.sha256,
    })
    .from(files)
    .where(
      and(
        eq(files.organizationId, organizationId),
        inArray(files.id, [...fileIds]),
        eq(files.purpose, 'application_document'),
        eq(files.status, 'ready'),
        isNotNull(files.attachedAt),
      ),
    )
  return rows.flatMap((r) =>
    r.contentType && r.sha256 ? [{ ...r, contentType: r.contentType, sha256: r.sha256 }] : [],
  )
}

/** Accept's kept copy of a held file, recorded `copying` in its transaction. */
export type ReviewCopy = { keptId: string; fromId: string }

/**
 * Accept (decision 0047): records a kept copy of each held file as a file of `purpose` (a KYC
 * document), attached, uploaded by the accepter, `copying`, in the Accept's transaction. Nothing
 * touches the bucket here: settleReviewCopies makes the copies once the Accept commits (or the
 * files sweep does, if that was interrupted), so a refused or lost Accept leaves nothing under
 * kept/, where nothing can be deleted. The held files stay until their copy is made (a guard).
 */
export async function recordReviewCopies(
  tx: DbOrTx,
  ctx: Pick<ServiceContext, 'organizationId' | 'user'>,
  held: readonly HeldFile[],
  purpose: FilePurpose,
): Promise<ReviewCopy[]> {
  if (held.length === 0) return []
  if (!isUploadable(purpose)) throw new Error(`${purpose} files are not uploads`)
  const copies: ReviewCopy[] = []
  for (const file of held) {
    const { rows } = await tx.execute<{ id: string }>(sql`select uuidv7() as id`)
    const keptId = rows[0]?.id
    if (!keptId) throw new Error('uuidv7() returned nothing')
    await tx.insert(files).values({
      id: keptId,
      organizationId: ctx.organizationId,
      purpose,
      status: 'copying',
      objectKey: keptKey(ctx.organizationId, keptId),
      originalName: file.originalName,
      declaredType: file.contentType,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
      uploadedByUserId: ctx.user.id,
      copiedFromFileId: file.id,
      completedAt: sql`now()`,
      attachedAt: sql`now()`,
      // Never had an `incoming/` copy: nothing for the sweep's incoming pass to remove.
      incomingDeletedAt: sql`now()`,
    })
    copies.push({ keptId, fromId: file.id })
  }
  return copies
}

export type SettleResult = { settled: number; failed: number }

/**
 * Makes the bucket copies of kept copies still `copying` (all of them, or these ids): copy
 * `review/` → `kept/` (reused if an earlier attempt made it, checked by size), then settle the row
 * `ready` and release the file it copied, in one transaction. Run after an Accept commits and by
 * the files sweep. Each row on its own: a failure is logged by file id and left for the sweep.
 */
export async function settleReviewCopies(
  db: DbOrTx,
  storage: Storage,
  only?: { organizationId: string; ids: readonly string[] },
  limit = 200,
): Promise<SettleResult> {
  const result: SettleResult = { settled: 0, failed: 0 }
  if (only && only.ids.length === 0) return result
  const source = alias(files, 'source')
  const rows = await db
    .select({
      id: files.id,
      organizationId: files.organizationId,
      keptKey: files.objectKey,
      sizeBytes: files.sizeBytes,
      fromId: source.id,
      fromKey: source.objectKey,
    })
    .from(files)
    .innerJoin(
      source,
      and(eq(source.organizationId, files.organizationId), eq(source.id, files.copiedFromFileId)),
    )
    .where(
      and(
        sql`${files.status}::text = 'copying'`,
        only ? eq(files.organizationId, only.organizationId) : undefined,
        only ? inArray(files.id, [...only.ids]) : undefined,
      ),
    )
    .orderBy(files.id)
    .limit(limit)
  for (const row of rows) {
    try {
      if (!(await storage.head(row.fromKey))) {
        // A held file missing from the bucket is lost data: never settle a copy of nothing.
        throw new Error('A file held for review is missing from the bucket')
      }
      await keepCopy(storage, row.fromKey, row.keptKey, row.sizeBytes)
      await db.transaction(async (tx) => {
        const [done] = await tx
          .update(files)
          .set({ status: 'ready', updatedAt: sql`now()` })
          .where(
            and(
              eq(files.organizationId, row.organizationId),
              eq(files.id, row.id),
              sql`${files.status}::text = 'copying'`,
            ),
          )
          .returning({ id: files.id })
        // Another run settled it a moment ago: its release went with it.
        if (done) await releaseReviewFiles(tx, row.organizationId, [row.fromId])
      })
      result.settled += 1
    } catch (error) {
      result.failed += 1
      logger.warn('file_copy_settle_failed', {
        fileId: row.id,
        error: error instanceof Error ? error.name : 'unknown',
      })
    }
  }
  return result
}

/**
 * Deletes objects put for a submit that didn't commit (a lost race, a failure). `review/` keys
 * are deletable (the driver checks); a failure here leaves an orphan nothing
 * serves (no listing reconcile exists yet: RUNBOOK §14, plan §14 risk 6).
 */
export async function discardReviewObjects(
  storage: Storage,
  objects: readonly ReviewObject[],
): Promise<void> {
  await Promise.allSettled(objects.map((o) => storage.deleteObject(o.key)))
}
