import {
  DEVICE_CLOCK_SKEW_MINUTES,
  DIARY_DELAY_REASONS,
  DIARY_MAX_WAIT_DAYS,
  ISSUE_STATUSES,
  ISSUE_TYPES,
  PHOTO_LOCATION_SOURCES,
  PHOTO_TIME_SOURCES,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  smallint,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { users } from './auth'
import { files } from './files'
import { organizations } from './organization'
import { projectAreas, projects } from './projects'

// Projects & site, slice 2 (plan §4): the site diary, its photos and site issues. Like phases,
// they have no entity_id and reach scope through the project (projectScope). Nothing here is
// ever deleted (0033): entries are archived, photos hidden, issues resolved.

export const diaryDelayReason = pgEnum('diary_delay_reason', DIARY_DELAY_REASONS)
export const photoTimeSource = pgEnum('photo_time_source', PHOTO_TIME_SOURCES)
export const photoLocationSource = pgEnum('photo_location_source', PHOTO_LOCATION_SOURCES)
export const issueType = pgEnum('issue_type', ISSUE_TYPES)
export const issueStatus = pgEnum('issue_status', ISSUE_STATUSES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

export const diaryEntries = pgTable(
  'diary_entries',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    /** null: Site-wide. */
    areaId: uuid(),
    /** Made on the phone: a retried sync finds the stored entry (decision 0031). */
    clientId: uuid().notNull(),
    authorUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    entryOn: date({ mode: 'string' }).notNull(),
    workDone: text().notNull(),
    phraseKeys: text().array().notNull().default(sql`'{}'::text[]`),
    workers: integer().notNull(),
    delayReason: diaryDelayReason(),
    minutesLost: integer(),
    delayNote: text(),
    // 4 decimal places, about 11 m (decision 0032): the scale rounds anything finer.
    latitude: numeric({ precision: 6, scale: 4 }),
    longitude: numeric({ precision: 7, scale: 4 }),
    locationAccuracyM: integer(),
    locatedAt: timestamptz(),
    /** The phone's clock, clamped to receivedAt when it ran ahead. */
    savedOnDeviceAt: timestamptz().notNull(),
    receivedAt: timestamptz().notNull().defaultNow(),
    queued: boolean().notNull().default(false),
    deviceClockAdjusted: boolean().notNull().default(false),
    version: integer().notNull().default(1),
    archivedAt: timestamptz(),
    archivedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('diary_entries_org_id_unique').on(t.organizationId, t.id),
    // Photos and issues point here with (organization_id, project_id, entry_id).
    unique('diary_entries_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    // The idempotency key: one entry per phone-made id (decision 0031).
    unique('diary_entries_org_client_unique').on(t.organizationId, t.clientId),
    foreignKey({
      name: 'diary_entries_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    // The area belongs to the entry's project (archived areas included: an offline phone may hold one).
    foreignKey({
      name: 'diary_entries_area_fk',
      columns: [t.organizationId, t.projectId, t.areaId],
      foreignColumns: [projectAreas.organizationId, projectAreas.projectId, projectAreas.id],
    }),
    // The feed (newest day first) and each area's latest count.
    index('diary_entries_feed_idx')
      .on(t.organizationId, t.projectId, t.entryOn.desc(), t.receivedAt.desc())
      .where(sql`${t.archivedAt} is null`),
    // Home across projects (today, yesterday, this week).
    index('diary_entries_org_day_idx')
      .on(t.organizationId, t.entryOn)
      .where(sql`${t.archivedAt} is null`),
    index('diary_entries_author_idx').on(t.organizationId, t.authorUserId, t.receivedAt),
    index('diary_entries_area_idx').on(t.areaId),
    index('diary_entries_archived_by_idx').on(t.archivedByUserId),
    check('diary_entries_work_length', sql`char_length(${t.workDone}) between 2 and 2000`),
    check('diary_entries_phrases_count', sql`cardinality(${t.phraseKeys}) <= 12`),
    check('diary_entries_workers_range', sql`${t.workers} between 0 and 2000`),
    check(
      'diary_entries_delay_fields',
      sql`(${t.delayReason} is null and ${t.minutesLost} is null and ${t.delayNote} is null) or (${t.delayReason} is not null and ${t.minutesLost} is not null)`,
    ),
    check(
      'diary_entries_delay_minutes',
      sql`${t.minutesLost} is null or (${t.minutesLost} between 30 and 1440 and ${t.minutesLost} % 30 = 0)`,
    ),
    check(
      'diary_entries_delay_note',
      sql`(${t.delayReason} is distinct from 'other' or ${t.delayNote} is not null) and (${t.delayNote} is null or char_length(${t.delayNote}) between 3 and 300)`,
    ),
    check(
      'diary_entries_location_fields',
      sql`(${t.latitude} is null) = (${t.longitude} is null) and (${t.latitude} is null) = (${t.locationAccuracyM} is null) and (${t.latitude} is null) = (${t.locatedAt} is null)`,
    ),
    check(
      'diary_entries_location_range',
      sql`${t.latitude} is null or (${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180 and ${t.locationAccuracyM} between 0 and 100000)`,
    ),
    check('diary_entries_saved_before_received', sql`${t.savedOnDeviceAt} <= ${t.receivedAt}`),
    // Backdating is bounded (plan §2): at most 30 days on the phone, and only a queued entry
    // may be saved more than the clock skew before it arrived.
    check(
      'diary_entries_wait_limit',
      sql`${t.receivedAt} - ${t.savedOnDeviceAt} <= ${sql.raw(`interval '${DIARY_MAX_WAIT_DAYS} days'`)}`,
    ),
    check(
      'diary_entries_unqueued_saved_on_arrival',
      sql`${t.queued} or ${t.receivedAt} - ${t.savedOnDeviceAt} <= ${sql.raw(`interval '${DEVICE_CLOCK_SKEW_MINUTES} minutes'`)}`,
    ),
    // The 7 days before the Lagos day it was saved on the phone, up to that day (plan question 6).
    check(
      'diary_entries_entry_on_window',
      sql`${t.entryOn} between (${t.savedOnDeviceAt} at time zone 'Africa/Lagos')::date - 7 and (${t.savedOnDeviceAt} at time zone 'Africa/Lagos')::date`,
    ),
    check('diary_entries_version_positive', sql`${t.version} >= 1`),
    check(
      'diary_entries_archived_by_only_archived',
      sql`${t.archivedByUserId} is null or ${t.archivedAt} is not null`,
    ),
  ],
)

/** A photo and its phone-made thumbnail (decision 0032): hidden with a reason, never deleted. */
export const diaryPhotos = pgTable(
  'diary_photos',
  {
    id: id(),
    organizationId: org(),
    entryId: uuid().notNull(),
    position: smallint().notNull(),
    fileId: uuid().notNull(),
    thumbFileId: uuid().notNull(),
    takenAt: timestamptz(),
    timeSource: photoTimeSource(),
    // 4 decimal places, about 11 m (decision 0032): the scale rounds anything finer.
    latitude: numeric({ precision: 6, scale: 4 }),
    longitude: numeric({ precision: 7, scale: 4 }),
    accuracyM: integer(),
    locationSource: photoLocationSource().notNull(),
    hiddenAt: timestamptz(),
    hiddenByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    hiddenReason: text(),
    ...timestamps,
  },
  (t) => [
    unique('diary_photos_org_id_unique').on(t.organizationId, t.id),
    // An issue's photo is one of its entry's: (organization_id, entry_id, photo_id).
    unique('diary_photos_org_entry_id_unique').on(t.organizationId, t.entryId, t.id),
    unique('diary_photos_entry_position_unique').on(t.entryId, t.position),
    // A file belongs to one record.
    uniqueIndex('diary_photos_file_unique').on(t.fileId),
    uniqueIndex('diary_photos_thumb_file_unique').on(t.thumbFileId),
    foreignKey({
      name: 'diary_photos_entry_fk',
      columns: [t.organizationId, t.entryId],
      foreignColumns: [diaryEntries.organizationId, diaryEntries.id],
    }),
    foreignKey({
      name: 'diary_photos_file_fk',
      columns: [t.organizationId, t.fileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    foreignKey({
      name: 'diary_photos_thumb_file_fk',
      columns: [t.organizationId, t.thumbFileId],
      foreignColumns: [files.organizationId, files.id],
    }),
    index('diary_photos_org_entry_idx').on(t.organizationId, t.entryId),
    index('diary_photos_hidden_by_idx').on(t.hiddenByUserId),
    check('diary_photos_position_range', sql`${t.position} between 0 and 9`),
    check('diary_photos_time_fields', sql`(${t.takenAt} is null) = (${t.timeSource} is null)`),
    check(
      'diary_photos_location_fields',
      sql`(${t.locationSource} = 'none') = (${t.latitude} is null) and (${t.latitude} is null) = (${t.longitude} is null) and (${t.latitude} is null) = (${t.accuracyM} is null)`,
    ),
    check(
      'diary_photos_location_range',
      sql`${t.latitude} is null or (${t.latitude} between -90 and 90 and ${t.longitude} between -180 and 180 and ${t.accuracyM} between 0 and 100000)`,
    ),
    check(
      'diary_photos_hidden_fields',
      sql`(${t.hiddenAt} is null and ${t.hiddenByUserId} is null and ${t.hiddenReason} is null) or (${t.hiddenAt} is not null and ${t.hiddenByUserId} is not null and char_length(${t.hiddenReason}) between 3 and 300)`,
    ),
  ],
)

/** At most one per entry, raised inside it (plan question 13). */
export const projectIssues = pgTable(
  'project_issues',
  {
    id: id(),
    organizationId: org(),
    projectId: uuid().notNull(),
    entryId: uuid().notNull(),
    photoId: uuid(),
    type: issueType().notNull(),
    description: text().notNull(),
    status: issueStatus().notNull().default('open'),
    raisedByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    raisedAt: timestamptz().notNull().defaultNow(),
    resolvedAt: timestamptz(),
    resolvedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    ...timestamps,
  },
  (t) => [
    unique('project_issues_org_id_unique').on(t.organizationId, t.id),
    unique('project_issues_entry_unique').on(t.entryId),
    foreignKey({
      name: 'project_issues_entry_fk',
      columns: [t.organizationId, t.projectId, t.entryId],
      foreignColumns: [diaryEntries.organizationId, diaryEntries.projectId, diaryEntries.id],
    }),
    foreignKey({
      name: 'project_issues_photo_fk',
      columns: [t.organizationId, t.entryId, t.photoId],
      foreignColumns: [diaryPhotos.organizationId, diaryPhotos.entryId, diaryPhotos.id],
    }),
    index('project_issues_org_project_status_idx').on(t.organizationId, t.projectId, t.status),
    index('project_issues_org_open_idx')
      .on(t.organizationId, t.status, t.raisedAt)
      .where(sql`${t.status} = 'open'`),
    index('project_issues_photo_idx').on(t.photoId),
    index('project_issues_raised_by_idx').on(t.raisedByUserId),
    index('project_issues_resolved_by_idx').on(t.resolvedByUserId),
    check(
      'project_issues_description_length',
      sql`char_length(${t.description}) between 3 and 500`,
    ),
    check(
      'project_issues_resolved_fields',
      sql`(${t.status} = 'resolved') = (${t.resolvedAt} is not null and ${t.resolvedByUserId} is not null)`,
    ),
    check(
      'project_issues_unresolved_clear',
      sql`${t.status} = 'resolved' or (${t.resolvedAt} is null and ${t.resolvedByUserId} is null)`,
    ),
  ],
)
