import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id } from '../common/schemas'
import {
  createDiaryEntryInput,
  createDiaryEntryOutput,
  diaryDetail,
  diaryPhotoLinkInput,
  diaryPhotoLinkOutput,
  diarySetup,
  hideDiaryPhotoInput,
  issueRow,
  listDiaryInput,
  listDiaryOutput,
  listIssuesInput,
  listIssuesOutput,
  restoreDiaryPhotoInput,
  updateDiaryEntryInput,
} from './diary-schema'

// Site diary and issues (plan §5, PR 2). Every procedure is gated on `projects.site_diary`
// (unavailable → NOT_FOUND) and goes through projectScope, which honours company and project
// limits: an entry, photo or issue of a project outside them is NOT_FOUND.
const diary = forFeature('projects.site_diary')
const byId = z.strictObject({ id })

export const projectDiaryContract = {
  /**
   * projects.create. What the quick-entry form needs, cached on the phone: open projects in
   * scope with their areas and last worker counts, the phrases in order of use, the limits.
   */
  setup: diary.input(z.strictObject({})).output(diarySetup),
  /**
   * projects.create. Idempotent on `clientId`: a retry by the same person returns the stored
   * entry with `replayed: true`. Photos are uploaded first (purpose `site_photo`, full and
   * thumbnail). NOT_FOUND (project or area outside scope); CONFLICT `project_archived`,
   * `entity_archived`, `client_id_taken`, `other_person`; BAD_REQUEST `entry_date`,
   * `delay_note`, `too_many_photos`, `photo_position`, `file_unavailable`.
   */
  create: diary.input(createDiaryEntryInput).output(createDiaryEntryOutput),
  /** projects.view. Newest day first; thumbnails as 5-minute links (one audited batch). */
  list: diary.input(listDiaryInput).output(listDiaryOutput),
  /** projects.view. Archived entries too (read by link). NOT_FOUND outside scope. */
  get: diary.input(byId).output(diaryDetail),
  /**
   * projects.create, the author within 24 hours of it reaching Vento. CONFLICT `stale`
   * (changedByName), `edit_window`, `entry_archived`, `project_archived`; FORBIDDEN
   * `not_author`; BAD_REQUEST as create.
   */
  update: diary.input(updateDiaryEntryInput).output(diaryDetail),
  /** projects.create; the author within 24 hours, or projects.delete. Idempotent (Undo). */
  archive: diary.input(byId).output(diaryDetail),
  /** As archive. Idempotent. */
  restore: diary.input(byId).output(diaryDetail),
  /** projects.view. A 5-minute link; NOT_FOUND for a hidden photo. Rate-limited like Land's. */
  photoLink: diary.input(diaryPhotoLinkInput).output(diaryPhotoLinkOutput),
  /** projects.create; the author within 24 hours, or projects.delete. Never deletes the file. */
  hidePhoto: diary.input(hideDiaryPhotoInput).output(diaryDetail),
  /** As hidePhoto. Idempotent (Undo). */
  restorePhoto: diary.input(restoreDiaryPhotoInput).output(diaryDetail),
}

export const projectIssuesContract = {
  /** projects.view. `counts` are the open issues in view, whatever the status filter. */
  list: diary.input(listIssuesInput).output(listIssuesOutput),
  /**
   * projects.view. One issue as a list row (with its thumbnail link unless the photo is hidden),
   * for a link to it. Scoped like diary.get: an issue on an archived entry still opens; NOT_FOUND
   * outside scope.
   */
  get: diary.input(byId).output(issueRow),
  /** projects.edit. Idempotent (Undo is reopen). CONFLICT `entry_archived`, `project_archived`. */
  resolve: diary.input(byId).output(issueRow),
  /** projects.edit. Idempotent. */
  reopen: diary.input(byId).output(issueRow),
}
