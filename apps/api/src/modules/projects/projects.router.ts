import { requirePermission } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { assertLinkAllowed } from '@/modules/land/document-link.service'
import { member } from '@/orpc'
import { diaryPhotoLink, diarySetup, getDiaryEntry, listDiary } from './diary.service'
import {
  archiveDiaryEntry,
  hideDiaryPhoto,
  restoreDiaryEntry,
  restoreDiaryPhoto,
  updateDiaryEntry,
} from './diary-changes.service'
import { createDiaryEntry } from './diary-create.service'
import { evidenceLink } from './evidence.service'
import { getIssue, listIssues, reopenIssue, resolveIssue } from './issues.service'
import {
  createMilestone,
  markMilestoneDone,
  removeMilestone,
  reopenMilestone,
  updateMilestone,
} from './milestones.service'
import { setPhases } from './phases.service'
import { undoProgress, updateProgress } from './progress.service'
import { projectActivity } from './project-activity.service'
import {
  archiveProject,
  restoreProject,
  setProjectStatus,
  updateProject,
} from './project-changes.service'
import { createProject } from './project-create.service'
import { managerOptions } from './project-manager'
import { linkParcel, parcelCandidates, unlinkParcel } from './project-parcels.service'
import { getProject, listProjects, projectNameTaken, projectOptions } from './projects.service'
import { projectsHome } from './projects-home.service'

// Projects & site (plan §5). `member.projects.*` carries the `projects` feature gate (NOT_FOUND
// when it isn't available), then each procedure checks its permission. Company scope (and, from
// slice 2, project limits) is the services', through projectScope.
const view = requirePermission('projects', 'view', 'see projects')
const edit = requirePermission('projects', 'edit', 'edit projects')
const progress = requirePermission('projects', 'edit', 'update progress')
// Site diary (slice 2). Archive and hiding photos need create here; the service then asks for
// the author within 24 hours, or Projects delete (plan §6).
const seeDiary = requirePermission('projects', 'view', 'see the site diary')
const addDiary = requirePermission('projects', 'create', 'add diary entries')
const resolveIssues = requirePermission('projects', 'edit', 'resolve issues')

export const projectsRouter = {
  list: member.projects.list
    .use(view)
    .handler(({ context, input }) => listProjects(serviceContext(context), input)),
  options: member.projects.options
    .use(view)
    .handler(({ context, input }) => projectOptions(serviceContext(context), input)),
  get: member.projects.get
    .use(view)
    .handler(({ context, input }) => getProject(serviceContext(context), input.id)),
  nameTaken: member.projects.nameTaken
    .use(view)
    .handler(({ context, input }) => projectNameTaken(serviceContext(context), input)),
  managerOptions: member.projects.managerOptions
    .use(edit)
    .handler(({ context, input }) => managerOptions(serviceContext(context), input)),
  create: member.projects.create
    .use(requirePermission('projects', 'create', 'add projects'))
    .handler(({ context, input }) => createProject(serviceContext(context), input)),
  update: member.projects.update
    .use(edit)
    .handler(({ context, input }) => updateProject(serviceContext(context), input)),
  setStatus: member.projects.setStatus
    .use(edit)
    .handler(({ context, input }) => setProjectStatus(serviceContext(context), input)),
  archive: member.projects.archive
    .use(requirePermission('projects', 'delete', 'archive projects'))
    .handler(({ context, input }) => archiveProject(serviceContext(context), input.id)),
  restore: member.projects.restore
    .use(requirePermission('projects', 'delete', 'restore projects'))
    .handler(({ context, input }) => restoreProject(serviceContext(context), input.id)),
  activity: member.projects.activity
    .use(view)
    .handler(({ context, input }) => projectActivity(serviceContext(context), input)),
  home: member.projects.home
    .use(view)
    .handler(({ context, input }) => projectsHome(serviceContext(context), input)),
  parcels: {
    // Land & title view is checked in the service, so the refusal can say who to ask.
    candidates: member.projects.parcels.candidates
      .use(edit)
      .handler(({ context, input }) => parcelCandidates(serviceContext(context), input)),
    link: member.projects.parcels.link
      .use(edit)
      .handler(({ context, input }) => linkParcel(serviceContext(context), input)),
    unlink: member.projects.parcels.unlink
      .use(edit)
      .handler(({ context, input }) => unlinkParcel(serviceContext(context), input)),
  },
  phases: {
    set: member.projects.phases.set
      .use(edit)
      .handler(({ context, input }) => setPhases(serviceContext(context), input)),
  },
  milestones: {
    create: member.projects.milestones.create
      .use(edit)
      .handler(({ context, input }) => createMilestone(serviceContext(context), input)),
    update: member.projects.milestones.update
      .use(edit)
      .handler(({ context, input }) => updateMilestone(serviceContext(context), input)),
    remove: member.projects.milestones.remove
      .use(edit)
      .handler(({ context, input }) => removeMilestone(serviceContext(context), input)),
    markDone: member.projects.milestones.markDone
      .use(progress)
      .handler(({ context, input }) => markMilestoneDone(serviceContext(context), input)),
    reopen: member.projects.milestones.reopen
      .use(progress)
      .handler(({ context, input }) => reopenMilestone(serviceContext(context), input)),
  },
  progress: {
    update: member.projects.progress.update
      .use(progress)
      .handler(({ context, input }) => updateProgress(serviceContext(context), input)),
    undo: member.projects.progress.undo
      .use(progress)
      .handler(({ context, input }) => undoProgress(serviceContext(context), input)),
  },
  evidence: {
    link: member.projects.evidence.link.use(view).handler(({ context, input }) => {
      const ctx = serviceContext(context)
      // Land's limiter: one budget of signed links per person, whatever the module.
      assertLinkAllowed(context.rateLimiter, ctx)
      return evidenceLink(ctx, input)
    }),
  },
  diary: {
    setup: member.projects.diary.setup
      .use(addDiary)
      .handler(({ context }) => diarySetup(serviceContext(context))),
    create: member.projects.diary.create
      .use(addDiary)
      .handler(({ context, input }) => createDiaryEntry(serviceContext(context), input)),
    list: member.projects.diary.list
      .use(seeDiary)
      .handler(({ context, input }) => listDiary(serviceContext(context), input)),
    get: member.projects.diary.get
      .use(seeDiary)
      .handler(({ context, input }) => getDiaryEntry(serviceContext(context), input.id)),
    update: member.projects.diary.update
      .use(addDiary)
      .handler(({ context, input }) => updateDiaryEntry(serviceContext(context), input)),
    archive: member.projects.diary.archive
      .use(addDiary)
      .handler(({ context, input }) => archiveDiaryEntry(serviceContext(context), input.id)),
    restore: member.projects.diary.restore
      .use(addDiary)
      .handler(({ context, input }) => restoreDiaryEntry(serviceContext(context), input.id)),
    photoLink: member.projects.diary.photoLink.use(seeDiary).handler(({ context, input }) => {
      const ctx = serviceContext(context)
      // Land's limiter: one budget of signed links per person, whatever the module.
      assertLinkAllowed(context.rateLimiter, ctx)
      return diaryPhotoLink(ctx, input)
    }),
    hidePhoto: member.projects.diary.hidePhoto
      .use(addDiary)
      .handler(({ context, input }) => hideDiaryPhoto(serviceContext(context), input)),
    restorePhoto: member.projects.diary.restorePhoto
      .use(addDiary)
      .handler(({ context, input }) => restoreDiaryPhoto(serviceContext(context), input.photoId)),
  },
  issues: {
    list: member.projects.issues.list
      .use(seeDiary)
      .handler(({ context, input }) => listIssues(serviceContext(context), input)),
    get: member.projects.issues.get
      .use(seeDiary)
      .handler(({ context, input }) => getIssue(serviceContext(context), input.id)),
    resolve: member.projects.issues.resolve
      .use(resolveIssues)
      .handler(({ context, input }) => resolveIssue(serviceContext(context), input.id)),
    reopen: member.projects.issues.reopen
      .use(resolveIssues)
      .handler(({ context, input }) => reopenIssue(serviceContext(context), input.id)),
  },
}
