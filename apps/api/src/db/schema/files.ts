import { FILE_PURPOSE_KEYS } from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  bigint,
  char,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { organizations } from './organization'

// Private file storage (decision 0025). One row per upload. The bytes arrive at
// `incoming/org/{organization_id}/{id}`; attaching copies them to `kept/org/{organization_id}/{id}`
// and `object_key` moves there (the one change it may make). A row doesn't know its record: the
// record points here (e.g. title_document_versions.file_id) and attaches in the same transaction.
// Held for review (decision 0047): `application_document` files come from a public form with no
// uploader (and, since 0139, `transfer_proof`: a buyer's bank receipt from the payment page), written straight to `review/org/{organization_id}/{id}` as attached, and may be
// released (`deleting`) and removed, unlike kept files. The purpose is compared as text: the
// enum value arrives in the same migration (0065) and can't be used as one there.

/** From the shared purposes registry, so the enum and FILE_PURPOSES can't drift. */
export const filePurpose = pgEnum('file_purpose', FILE_PURPOSE_KEYS)

/**
 * `uploading → ready` (checked) or `uploading → rejected`. Attached is `attached_at`. `deleting`
 * is the tombstone of an unattached upload on its way out (cancel, sweep): set before the bucket
 * delete, so nothing can attach it meanwhile, and retried by the sweep if the bucket fails.
 */
export const fileStatus = pgEnum('file_status', [
  'uploading',
  'ready',
  'rejected',
  'deleting',
  // Accept's kept copy of a file held for review, recorded with the decision and settled to
  // `ready` once the bucket copy is made (after commit, or by the files sweep): kept/ is only
  // ever written for an Accept that committed (decision 0047).
  'copying',
])

export const files = pgTable(
  'files',
  {
    id: id(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'restrict' }),
    purpose: filePurpose().notNull(),
    status: fileStatus().notNull().default('uploading'),
    objectKey: text().notNull(),
    /** The bucket's multipart upload; cleared once complete. */
    uploadId: text(),
    /** As the browser named it (cleaned): personal data, never logged or put in a key. */
    originalName: text().notNull(),
    /** What the browser claimed at start; the sniffed `content_type` is what's served. */
    declaredType: text().notNull(),
    contentType: text(),
    sizeBytes: bigint({ mode: 'number' }).notNull(),
    /** Hex SHA-256 of the stored bytes: integrity evidence for title documents. */
    sha256: char({ length: 64 }),
    /** Pixels, measured when an image purpose that needs them completes (brand logos). */
    imageWidth: integer(),
    imageHeight: integer(),
    /** Null only for files held for review (an applicant isn't a user). */
    uploadedByUserId: uuid().references(() => users.id, { onDelete: 'restrict' }),
    completedAt: timestamptz(),
    /** Set by the owning record in its own transaction; from then on the file is kept. */
    attachedAt: timestamptz(),
    /**
     * The file held for review this is Accept's kept copy of (decision 0047): marks a file a
     * stranger sent, so it is only ever downloaded, never shown inline. No foreign key: the
     * review row is deleted by the files sweep once the copy is made.
     */
    copiedFromFileId: uuid(),
    /** When the sweep removed the `incoming/` copy of an attached file (its bytes are in `kept/`). */
    incomingDeletedAt: timestamptz(),
    ...timestamps,
  },
  (t) => [
    // Lets records point here with (organization_id, file_id).
    unique('files_org_id_unique').on(t.organizationId, t.id),
    unique('files_object_key_unique').on(t.objectKey),
    // The daily sweep pages by id across organizations over files no record took (a small set:
    // attached rows, which pile up for ever, aren't in it), then checks each one's age.
    index('files_unattached_idx').on(t.id).where(sql`${t.attachedAt} is null`),
    // The sweep's second pass: attached files whose `incoming/` copy is still in the bucket.
    index('files_incoming_left_idx')
      .on(t.id)
      .where(sql`${t.attachedAt} is not null and ${t.incomingDeletedAt} is null`),
    // The files sweep's released pass: held-for-review files on their way out (decision 0047).
    index('files_released_idx')
      .on(t.id)
      .where(sql`${t.status} = 'deleting' and ${t.attachedAt} is not null`),
    // The files sweep's copy pass: Accept's kept copies not yet in the bucket (decision 0047).
    // A copy only ever settles to ready, so "a copy not ready" is "copying"; said that way because
    // an index predicate must be immutable and the enum's ::text cast isn't.
    index('files_copying_idx')
      .on(t.id)
      .where(sql`${t.copiedFromFileId} is not null and ${t.status} <> 'ready'`),
    // The per-person cap on uploads not yet attached.
    index('files_uploader_unattached_idx')
      .on(t.uploadedByUserId, t.status)
      .where(sql`${t.attachedAt} is null`),
    check('files_size_positive', sql`${t.sizeBytes} > 0`),
    check('files_original_name_length', sql`char_length(${t.originalName}) between 1 and 200`),
    check(
      'files_ready_complete',
      sql`${t.status} <> 'ready' or (${t.contentType} is not null and ${t.sha256} is not null and ${t.completedAt} is not null and ${t.uploadId} is null)`,
    ),
    // Attached files stay ready, except a held-for-review file released for removal (0047).
    check(
      'files_attached_ready',
      sql`${t.attachedAt} is null or ${t.status} = 'ready' or (${t.status} = 'deleting' and ${t.purpose}::text in ('application_document', 'transfer_proof')) or ${t.status}::text = 'copying'`,
    ),
    // A copy of an applicant's file is a KYC document; one still copying is attached, checked
    // (type, hash and size come from the file it copies) and knows what it copies.
    check(
      'files_copied_from_review',
      sql`${t.copiedFromFileId} is null or ${t.purpose}::text = 'kyc_document'`,
    ),
    check(
      'files_copying',
      sql`${t.status}::text <> 'copying' or (${t.copiedFromFileId} is not null and ${t.attachedAt} is not null and ${t.contentType} is not null and ${t.sha256} is not null and ${t.completedAt} is not null and ${t.uploadId} is null)`,
    ),
    check(
      'files_image_size',
      sql`(${t.imageWidth} is null) = (${t.imageHeight} is null) and coalesce(${t.imageWidth}, 1) > 0 and coalesce(${t.imageHeight}, 1) > 0`,
    ),
    check('files_sha256_hex', sql`${t.sha256} is null or ${t.sha256} ~ '^[0-9a-f]{64}$'`),
    // The key is fixed by the row: incoming until attached, kept after (review for files held
    // for review). Nothing else.
    check(
      'files_object_key_layout',
      sql`${t.objectKey} = case when ${t.attachedAt} is null then 'incoming/' when ${t.purpose}::text in ('application_document', 'transfer_proof') then 'review/' else 'kept/' end || 'org/' || ${t.organizationId} || '/' || ${t.id}`,
    ),
    // An application's documents and a buyer's bank receipt come from public pages; a Paystack
    // receipt's PDF is drawn for no person (decision 0089). Everything else names who made it.
    check(
      'files_uploader_or_application',
      sql`${t.uploadedByUserId} is not null or ${t.purpose}::text in ('application_document', 'receipt_pdf', 'transfer_proof')`,
    ),
    check(
      'files_incoming_deleted_attached',
      sql`${t.incomingDeletedAt} is null or ${t.attachedAt} is not null`,
    ),
  ],
)
