import {
  IMPORT_KINDS,
  IMPORT_ROW_KINDS,
  IMPORT_ROW_STATUSES,
  IMPORT_STATUSES,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core'
import { id, timestamps, timestamptz } from '../columns'
import { approvalRequests } from './approvals'
import { users } from './auth'
import { materials } from './costs'
import { entities, organizations } from './organization'
import { projectAreas, projectPhase, projects } from './projects'
import { collectionAccounts } from './receipts'

// Spreadsheet import staging (decision 0033, plan §4 PR 2). The file never reaches the server:
// a job holds its name, size, fingerprint and mapping; its rows hold the mapped cells as text and
// what the server worked out from them. Nothing reaches a target table until Import.

export const importKind = pgEnum('import_kind', IMPORT_KINDS)
export const importStatus = pgEnum('import_status', IMPORT_STATUSES)
export const importRowKind = pgEnum('import_row_kind', IMPORT_ROW_KINDS)
export const importRowStatus = pgEnum('import_row_status', IMPORT_ROW_STATUSES)

const org = () =>
  uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'restrict' })

export const importJobs = pgTable(
  'import_jobs',
  {
    id: id(),
    organizationId: org(),
    kind: importKind().notNull(),
    /** A BoQ or sales register import's project. */
    projectId: uuid(),
    /** Finance slice 14: a bank statement's company and bank account; fixed after insert (0133). */
    entityId: uuid(),
    collectionAccountId: uuid(),
    status: importStatus().notNull().default('staged'),
    fileName: text().notNull(),
    fileBytes: integer().notNull(),
    fileSha256: char({ length: 64 }).notNull(),
    sheetName: text(),
    headerRow: integer().notNull(),
    /** Column letter → field, checked by zod. */
    mapping: jsonb().notNull(),
    /** Rows declared at start. */
    rowCount: integer().notNull(),
    /** Set on import: items, materials created, per-phase totals, file total, Vento's total. */
    summary: jsonb(),
    createdByUserId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    importedAt: timestamptz(),
    importedByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    /** imported_at + 7 days, written with it (a generated column can't add an interval to a timestamptz: not immutable). */
    undoUntil: timestamptz(),
    undoneAt: timestamptz(),
    undoneByUserId: uuid().references((): AnyPgColumn => users.id, { onDelete: 'restrict' }),
    discardedAt: timestamptz(),
    /**
     * The `projects.boq.change` request it waits for (`waiting`, decision 0038), kept once it
     * runs; cleared when the request ends without running and the job is staged again.
     */
    approvalRequestId: uuid(),
    /**
     * The request that last ended without running (rejected, expired or cancelled), set when the
     * job is staged again so its maker sees why; cleared when it's sent again.
     */
    lastApprovalRequestId: uuid(),
    ...timestamps,
  },
  (t) => [
    unique('import_jobs_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'import_jobs_approval_request_fk',
      columns: [t.organizationId, t.approvalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    foreignKey({
      name: 'import_jobs_last_approval_request_fk',
      columns: [t.organizationId, t.lastApprovalRequestId],
      foreignColumns: [approvalRequests.organizationId, approvalRequests.id],
    }),
    index('import_jobs_last_approval_request_idx')
      .on(t.organizationId, t.lastApprovalRequestId)
      .where(sql`${t.lastApprovalRequestId} is not null`),
    index('import_jobs_approval_request_idx')
      .on(t.organizationId, t.approvalRequestId)
      .where(sql`${t.approvalRequestId} is not null`),
    // BoQ items point here with (organization_id, project_id, import_job_id).
    unique('import_jobs_org_project_id_unique').on(t.organizationId, t.projectId, t.id),
    foreignKey({
      name: 'import_jobs_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }),
    // Finance slice 14: a bank statement's company and account (0133 keeps them fixed).
    foreignKey({
      name: 'import_jobs_entity_fk',
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.id],
    }),
    foreignKey({
      name: 'import_jobs_collection_account_fk',
      columns: [t.organizationId, t.collectionAccountId],
      foreignColumns: [collectionAccounts.organizationId, collectionAccounts.id],
    }),
    // A bank account's statement history (the Statements sheet).
    index('import_jobs_account_created_idx')
      .on(t.organizationId, t.collectionAccountId, t.createdAt.desc())
      .where(sql`${t.collectionAccountId} is not null`),
    index('import_jobs_entity_idx')
      .on(t.organizationId, t.entityId)
      .where(sql`${t.entityId} is not null`),
    // `::text`: 0132 adds 'bank_statement' to the enum in the same transaction.
    check(
      'import_jobs_account_needed',
      sql`(${t.kind}::text = 'bank_statement') = (${t.collectionAccountId} is not null)
        and (${t.collectionAccountId} is null) = (${t.entityId} is null)`,
    ),
    // A project's import history.
    index('import_jobs_org_project_created_idx').on(
      t.organizationId,
      t.projectId,
      t.createdAt.desc(),
    ),
    // The sweep and the lazy discard.
    index('import_jobs_staged_idx')
      .on(t.organizationId, t.status, t.updatedAt)
      .where(sql`${t.status} = 'staged'`),
    index('import_jobs_discarded_idx').on(t.discardedAt).where(sql`${t.status} = 'discarded'`),
    index('import_jobs_created_by_idx').on(t.createdByUserId),
    index('import_jobs_imported_by_idx').on(t.importedByUserId),
    index('import_jobs_undone_by_idx').on(t.undoneByUserId),
    // `::text`: 0071 adds 'sales_register' to the enum in the same transaction.
    check(
      'import_jobs_project_needed',
      sql`${t.kind}::text not in ('boq', 'sales_register') or ${t.projectId} is not null`,
    ),
    check('import_jobs_file_name_length', sql`char_length(${t.fileName}) between 1 and 200`),
    check(
      'import_jobs_file_bytes',
      sql`${t.fileBytes} between 1 and ${sql.raw(String(MAX_IMPORT_FILE_BYTES))}`,
    ),
    check('import_jobs_sha256', sql`${t.fileSha256} ~ '^[0-9a-f]{64}$'`),
    check(
      'import_jobs_sheet_name_length',
      sql`${t.sheetName} is null or char_length(${t.sheetName}) <= 100`,
    ),
    check('import_jobs_header_row', sql`${t.headerRow} >= 1`),
    check(
      'import_jobs_row_count',
      sql`${t.rowCount} between 1 and ${sql.raw(String(MAX_IMPORT_ROWS))}`,
    ),
    // Status and its timestamps agree.
    check(
      'import_jobs_status_fields',
      sql`(${t.status}::text in ('staged', 'waiting') and ${t.importedAt} is null and ${t.undoneAt} is null and ${t.discardedAt} is null)
        or (${t.status} = 'imported' and ${t.importedAt} is not null and ${t.undoneAt} is null and ${t.discardedAt} is null)
        or (${t.status} = 'undone' and ${t.importedAt} is not null and ${t.undoneAt} is not null and ${t.discardedAt} is null)
        or (${t.status} = 'discarded' and ${t.importedAt} is null and ${t.undoneAt} is null and ${t.discardedAt} is not null)`,
    ),
    check(
      'import_jobs_imported_pair',
      sql`(${t.importedAt} is null) = (${t.importedByUserId} is null)
        and (${t.importedAt} is null) = (${t.undoUntil} is null)
        and (${t.importedAt} is null) = (${t.summary} is null)`,
    ),
    check('import_jobs_undone_pair', sql`(${t.undoneAt} is null) = (${t.undoneByUserId} is null)`),
    // Waiting means a request; staged or discarded never has one. `::text`: 'waiting' is added to
    // the enum in the same migration.
    check(
      'import_jobs_waiting_request',
      sql`(${t.status}::text <> 'waiting' or ${t.approvalRequestId} is not null)
        and (${t.status}::text not in ('staged', 'discarded') or ${t.approvalRequestId} is null)`,
    ),
  ],
)

/** One per non-blank line after the heading row. Kept for imported jobs (history and summary). */
export const importJobRows = pgTable(
  'import_job_rows',
  {
    id: id(),
    organizationId: org(),
    jobId: uuid().notNull(),
    /** The file's row. */
    rowNumber: integer().notNull(),
    kind: importRowKind().notNull().default('item'),
    status: importRowStatus().notNull().default('needs_fix'),
    /** The text received, field → cell. */
    cells: jsonb().notNull(),
    /** What a person chose in the preview (phase, material, area, skip). */
    fixes: jsonb().notNull().default({}),
    /** What the server worked out (the shared row shape). */
    values: jsonb().notNull().default({}),
    phase: projectPhase(),
    materialId: uuid(),
    newMaterialName: text(),
    areaId: uuid(),
    problems: jsonb().notNull().default([]),
    version: integer().notNull().default(1),
    ...timestamps,
  },
  (t) => [
    unique('import_job_rows_org_id_unique').on(t.organizationId, t.id),
    unique('import_job_rows_job_row_unique').on(t.jobId, t.rowNumber),
    // Staging rows only: discarding a job (and the sweep) takes them with it.
    foreignKey({
      name: 'import_job_rows_job_fk',
      columns: [t.organizationId, t.jobId],
      foreignColumns: [importJobs.organizationId, importJobs.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'import_job_rows_material_fk',
      columns: [t.organizationId, t.materialId],
      foreignColumns: [materials.organizationId, materials.id],
    }),
    foreignKey({
      name: 'import_job_rows_area_fk',
      columns: [t.organizationId, t.areaId],
      foreignColumns: [projectAreas.organizationId, projectAreas.id],
    }),
    index('import_job_rows_org_job_status_idx').on(
      t.organizationId,
      t.jobId,
      t.status,
      t.rowNumber,
    ),
    index('import_job_rows_org_material_idx')
      .on(t.organizationId, t.materialId)
      .where(sql`${t.materialId} is not null`),
    index('import_job_rows_area_idx').on(t.areaId),
    check('import_job_rows_row_number', sql`${t.rowNumber} >= 1`),
    // Ten cells of up to 500 characters each (zod), with room for multi-byte text.
    check('import_job_rows_cells_size', sql`pg_column_size(${t.cells}) <= 32768`),
    check('import_job_rows_version_positive', sql`${t.version} >= 1`),
  ],
)
