import { z } from 'zod'
import { forFeature } from '../common/errors'
import { id, paginated } from '../common/schemas'
import {
  projectBoqContract,
  projectBudgetContract,
  projectMaterialsContract,
  projectRatesContract,
} from './costs-contract'
import { projectDiaryContract, projectIssuesContract } from './diary-contract'
import { projectGoodsContract } from './goods-contract'
import { projectBoqImportContract } from './import-contract'
import { projectPoContract, projectRequestsContract } from './procurement-contract'
import {
  createMilestoneInput,
  createProjectInput,
  evidenceLinkInput,
  evidenceLinkOutput,
  listProjectsInput,
  listProjectsOutput,
  managerOption,
  managerOptionsInput,
  markMilestoneDoneInput,
  parcelCandidate,
  parcelCandidatesInput,
  parcelLinkInput,
  progressSave,
  projectActivityInput,
  projectDetail,
  projectNameTakenInput,
  projectOption,
  projectOptionsInput,
  projectRow,
  projectsHome,
  projectsHomeInput,
  projectTimelineEvent,
  removeMilestoneInput,
  reopenMilestoneInput,
  setPhasesInput,
  setProjectStatusInput,
  undoProgressInput,
  updateMilestoneInput,
  updateProgressInput,
  updateProjectInput,
} from './schema'
import { projectVendorsContract } from './vendors-contract'

// Projects & site, slice 1 (plan §4). Every procedure is gated on `projects` (unavailable →
// NOT_FOUND), then checks its permission. Every read and write goes through projectScope: a
// project outside the viewer's companies is NOT_FOUND, and so are its phases, milestones, links
// and evidence.
const projects = forFeature('projects')
const byId = z.strictObject({ id })

export const projectParcelsContract = {
  /**
   * projects.edit, then land.view (FORBIDDEN: "Only … can link parcels."). Non-archived parcels
   * in the viewer's companies, with the notes the sheet shows; at most 20 a page.
   */
  candidates: projects.input(parcelCandidatesInput).output(paginated(parcelCandidate)),
  /**
   * projects.edit and land.view. Idempotent. NOT_FOUND for a parcel outside access or archived
   * (one answer); CONFLICT `project_archived`, `entity_archived`; BAD_REQUEST `too_many_parcels`.
   */
  link: projects.input(parcelLinkInput).output(projectDetail),
  /** projects.edit and land.view. Undo links it again. NOT_FOUND when not linked or not visible. */
  unlink: projects.input(parcelLinkInput).output(projectDetail),
}

export const projectPhasesContract = {
  /**
   * projects.edit. The full list wanted. CONFLICT `stale`, `phase_in_use`, `baseline_locked`;
   * BAD_REQUEST `date_outside_project`.
   */
  set: projects.input(setPhasesInput).output(projectDetail),
}

export const projectMilestonesContract = {
  /** projects.edit. CONFLICT `stale`; BAD_REQUEST `date_outside_project`, `too_many_milestones`. */
  create: projects.input(createMilestoneInput).output(projectDetail),
  /** projects.edit. CONFLICT `stale`, `baseline_locked` ("Move the forecast date instead."). */
  update: projects.input(updateMilestoneInput).output(projectDetail),
  /** projects.edit. Planning only, not done. CONFLICT `baseline_locked`, `milestone_done`, `stale`. */
  remove: projects.input(removeMilestoneInput).output(projectDetail),
  /** projects.edit. BAD_REQUEST `future_date`, `file_unavailable`; CONFLICT `stale`, `milestone_done`. */
  markDone: projects.input(markMilestoneDoneInput).output(progressSave),
  /** projects.edit. Needs *What happened*. CONFLICT `stale`, `not_done`. */
  reopen: projects.input(reopenMilestoneInput).output(projectDetail),
}

export const projectProgressContract = {
  /**
   * projects.edit. Phase % and milestones done, in one transaction, one audit event per change
   * under one `saveId`. CONFLICT `stale` (changedByName); BAD_REQUEST `percent_step`,
   * `future_date`, `actual_dates`, `file_unavailable`.
   */
  update: projects.input(updateProgressInput).output(progressSave),
  /** projects.edit. The author, within 2 minutes, before any other plan change; else `undo_expired`. */
  undo: projects.input(undoProgressInput).output(projectDetail),
}

export const projectEvidenceContract = {
  /** projects.view. A 5-minute link (decision 0025), audited; rate-limited like Land's. */
  link: projects.input(evidenceLinkInput).output(evidenceLinkOutput),
}

export const projectsContract = {
  /** projects.view. Within the viewer's companies ∩ `entityId`; `counts` for the subtitle. */
  list: projects.input(listProjectsInput).output(listProjectsOutput),
  /** projects.view. Non-archived projects in scope, for the project filter and ⌘K. */
  options: projects.input(projectOptionsInput).output(paginated(projectOption)),
  /** projects.view. NOT_FOUND outside the viewer's companies. */
  get: projects.input(byId).output(projectDetail),
  /** projects.view. A non-archived project with this name (any case) in scope, for the hint. */
  nameTaken: projects
    .input(projectNameTakenInput)
    .output(z.object({ id, name: z.string() }).nullable()),
  /** projects.edit. Active members with Projects edit whose companies include `entityId`. */
  managerOptions: projects.input(managerOptionsInput).output(paginated(managerOption)),
  /**
   * projects.create. FORBIDDEN `plan_limit`, `project_limit_create` (the member is limited to
   * chosen projects, decision 0030); CONFLICT `name_taken`, `entity_archived`;
   * BAD_REQUEST `date_outside_project`, `lga_not_in_state`, `dates_incomplete`,
   * `manager_unavailable`; NOT_FOUND for a company, parcel or manager outside access.
   */
  create: projects.input(createProjectInput).output(projectDetail),
  /**
   * projects.edit. CONFLICT `stale` (changedByName), `project_archived`, `entity_archived`,
   * `name_taken`, `phases_outside_dates`; BAD_REQUEST `dates_incomplete`, `manager_unavailable`.
   */
  update: projects.input(updateProjectInput).output(projectDetail),
  /**
   * projects.edit. CONFLICT `stale`, `status_not_next`, `status_needs_dates`, `project_archived`;
   * FORBIDDEN `plan_limit` (handed over → completed).
   */
  setStatus: projects.input(setProjectStatusInput).output(projectDetail),
  /** projects.delete. Idempotent (Undo). */
  archive: projects.input(byId).output(projectRow),
  /** projects.delete. FORBIDDEN `plan_limit` (unless handed over); CONFLICT `name_taken`, `entity_archived`. */
  restore: projects.input(byId).output(projectRow),
  /** projects.view. The project's audit trail, newest first, in plain words. */
  activity: projects.input(projectActivityInput).output(paginated(projectTimelineEvent)),
  /**
   * projects.view. The PM or executive home's parts; an id outside scope gives empty parts. The
   * PM's site diary parts are null when `projects.site_diary` isn't available; the executive's
   * budget part when `projects.costs` isn't.
   */
  home: projects.input(projectsHomeInput).output(projectsHome),
  parcels: projectParcelsContract,
  phases: projectPhasesContract,
  milestones: projectMilestonesContract,
  progress: projectProgressContract,
  evidence: projectEvidenceContract,
  diary: projectDiaryContract,
  issues: projectIssuesContract,
  materials: projectMaterialsContract,
  rates: projectRatesContract,
  boq: projectBoqContract,
  budget: projectBudgetContract,
  boqImport: projectBoqImportContract,
  vendors: projectVendorsContract,
  requests: projectRequestsContract,
  po: projectPoContract,
  goods: projectGoodsContract,
}
