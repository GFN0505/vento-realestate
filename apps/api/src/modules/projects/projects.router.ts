import {
  requireAllEntities,
  requireOwner,
  requirePermission,
  userRateLimit,
} from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { type EmailMessage, type Mailer, sendAll } from '@/email/mailer'
import { assertLinkAllowed } from '@/modules/land/document-link.service'
import { member } from '@/orpc'
import { addBoqItem, getBoqItem, listBoq, removeBoqItem, updateBoqItem } from './boq.service'
import {
  addBoqImportRows,
  boqImportRows,
  checkBoqImport,
  commitBoqImport,
  discardBoqImport,
  fixBoqImportRow,
  fixBoqImportSection,
  listBoqImports,
  listWaitingBoqImports,
  startBoqImport,
  undoBoqImport,
} from './boq-import.service'
import { getBudget, keepOriginalBudget, supersedeOriginalBudget } from './budget.service'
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
import { receiveGoods, reverseGoods } from './goods.service'
import { goodsPhotoLinks } from './goods-photos'
import { getGoods, goodsSetup, listGoods } from './goods-read'
import { getIssue, listIssues, reopenIssue, resolveIssue } from './issues.service'
import {
  archiveMaterial,
  createMaterial,
  getMaterial,
  listMaterials,
  materialOptions,
  restoreMaterial,
  updateMaterial,
} from './materials.service'
import {
  createMilestone,
  markMilestoneDone,
  removeMilestone,
  reopenMilestone,
  updateMilestone,
} from './milestones.service'
import { setPhases } from './phases.service'
import { cancelPo, closePo, createPo, sendPo, suggestPo, updatePo } from './po.service'
import { poPdfLink } from './po-pdf.service'
import { getPo, listPos } from './po-read'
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
import { addRate, listRates, restoreRate, withdrawRate } from './rates.service'
import { cancelMaterialRequest, createRequest, getRequest, listRequests } from './requests.service'
import {
  addRegistration,
  archiveVendor,
  certificateLink,
  createVendor,
  removeRegistration,
  restoreVendor,
  updateVendor,
} from './vendors.service'
import { getVendor, listVendors, vendorOptions } from './vendors-read'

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
// BoQ, material rates and budget (slice 3, plan §6).
const seeCosts = requirePermission('projects', 'view', 'see budgets and rates')
const addCosts = requirePermission('projects', 'create', 'add BoQ items and rates')
const editCosts = requirePermission('projects', 'edit', 'edit the BoQ')
const archiveMaterials = requirePermission('projects', 'delete', 'archive materials')
// Owner decision A (decision 0035): keeping the original budget is an Owner or Admin act. Among
// the default roles only they hold Settings edit (a project manager has Projects full, Approve
// included), so it is the module × action that draws that line, custom roles included.
const keepOriginal = requirePermission('settings', 'edit', 'keep the original budget')
// Owner decision B: the library is shared by every company and project, so changing or
// withdrawing what's in it needs access to all of them; anyone may still add to it.
// Decision 0038: superseding the original budget is the owners' alone, with a reason.
const supersedeOriginal = requireOwner('Only owners can supersede the original budget.')
// Every BoQ change may email approvers (decision 0038), so they share one limit per person a
// minute (security M2): plenty for typing in a BoQ, too few to flood an inbox.
const boqChanges = userRateLimit('boq.change', 30)

/**
 * A BoQ change sent for approval tells its approvers by email once the transaction committed, so
 * a mail failure never undoes it (decision 0024).
 */
async function mailAfter<T extends { emails: EmailMessage[] }>(
  context: { mailer: Mailer },
  run: Promise<T>,
): Promise<Omit<T, 'emails'>> {
  const { emails, ...result } = await run
  await sendAll(context.mailer, emails)
  return result
}

const wholeLibrary = requireAllEntities(
  (owner) =>
    `Only people with access to every company and project can change shared materials and rates. ${
      owner ? `Ask ${owner} (owner).` : 'Ask an owner.'
    }`,
)

// Vendors and contractors (slice 4 PR 2, plan §6). Organization-wide like the library: anyone
// who can create may add one; changing one needs every company and project (question 6).
const seeVendors = requirePermission('projects', 'view', 'see vendors')
const addVendors = requirePermission('projects', 'create', 'add vendors')
const editVendors = requirePermission('projects', 'edit', 'change vendors')
const archiveVendors = requirePermission('projects', 'delete', 'archive vendors')
const wholeVendors = requireAllEntities(
  (owner) =>
    `Only people with access to every company and project can change vendors. ${
      owner ? `Ask ${owner} (owner).` : 'Ask an owner.'
    }`,
)

// Requests and purchase orders (slice 4 PR 4, plan §6). Cancelling a request is the requester's
// with create, anyone else's with edit (the service checks the second).
const seePurchases = requirePermission('projects', 'view', 'see purchases')
const requestMaterials = requirePermission('projects', 'create', 'request materials')
const draftPos = requirePermission('projects', 'create', 'draft purchase orders')
const sendPos = requirePermission('projects', 'edit', 'send and close purchase orders')
const receiveGoodsPermission = requirePermission('projects', 'create', 'receive goods')
const reverseGoodsPermission = requirePermission('projects', 'delete', 'reverse goods received')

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
  materials: {
    list: member.projects.materials.list
      .use(seeCosts)
      .handler(({ context, input }) => listMaterials(serviceContext(context), input)),
    get: member.projects.materials.get
      .use(seeCosts)
      .handler(({ context, input }) => getMaterial(serviceContext(context), input.id)),
    options: member.projects.materials.options
      .use(seeCosts)
      .handler(({ context, input }) => materialOptions(serviceContext(context), input)),
    create: member.projects.materials.create
      .use(addCosts)
      .handler(({ context, input }) => createMaterial(serviceContext(context), input)),
    update: member.projects.materials.update
      .use(editCosts)
      .use(wholeLibrary)
      .handler(({ context, input }) => updateMaterial(serviceContext(context), input)),
    archive: member.projects.materials.archive
      .use(archiveMaterials)
      .use(wholeLibrary)
      .handler(({ context, input }) => archiveMaterial(serviceContext(context), input.id)),
    restore: member.projects.materials.restore
      .use(archiveMaterials)
      .use(wholeLibrary)
      .handler(({ context, input }) => restoreMaterial(serviceContext(context), input.id)),
  },
  rates: {
    list: member.projects.rates.list
      .use(seeCosts)
      .handler(({ context, input }) => listRates(serviceContext(context), input)),
    add: member.projects.rates.add
      .use(addCosts)
      .handler(({ context, input }) => addRate(serviceContext(context), input)),
    withdraw: member.projects.rates.withdraw
      .use(editCosts)
      .use(wholeLibrary)
      .handler(({ context, input }) => withdrawRate(serviceContext(context), input)),
    restore: member.projects.rates.restore
      .use(editCosts)
      .use(wholeLibrary)
      .handler(({ context, input }) => restoreRate(serviceContext(context), input.id)),
  },
  boq: {
    list: member.projects.boq.list
      .use(seeCosts)
      .handler(({ context, input }) => listBoq(serviceContext(context), input)),
    getItem: member.projects.boq.getItem
      .use(seeCosts)
      .handler(({ context, input }) => getBoqItem(serviceContext(context), input.id)),
    addItem: member.projects.boq.addItem
      .use(addCosts)
      .use(boqChanges)
      .handler(({ context, input }) =>
        mailAfter(context, addBoqItem(serviceContext(context), input)),
      ),
    updateItem: member.projects.boq.updateItem
      .use(editCosts)
      .use(boqChanges)
      .handler(({ context, input }) =>
        mailAfter(context, updateBoqItem(serviceContext(context), input)),
      ),
    removeItem: member.projects.boq.removeItem
      .use(editCosts)
      .use(boqChanges)
      .handler(({ context, input }) =>
        mailAfter(context, removeBoqItem(serviceContext(context), input)),
      ),
  },
  budget: {
    get: member.projects.budget.get
      .use(seeCosts)
      .handler(({ context, input }) => getBudget(serviceContext(context), input)),
    baseline: member.projects.budget.baseline
      .use(editCosts)
      .use(keepOriginal)
      .handler(({ context, input }) => keepOriginalBudget(serviceContext(context), input)),
    supersede: member.projects.budget.supersede
      .use(editCosts)
      .use(supersedeOriginal)
      .handler(({ context, input }) =>
        mailAfter(context, supersedeOriginalBudget(serviceContext(context), input)).then(
          (r) => r.view,
        ),
      ),
  },
  vendors: {
    list: member.projects.vendors.list
      .use(seeVendors)
      .handler(({ context, input }) => listVendors(serviceContext(context), input)),
    get: member.projects.vendors.get
      .use(seeVendors)
      .handler(({ context, input }) => getVendor(serviceContext(context), input.id)),
    options: member.projects.vendors.options
      .use(seeVendors)
      .handler(({ context, input }) => vendorOptions(serviceContext(context), input)),
    create: member.projects.vendors.create
      .use(addVendors)
      .handler(({ context, input }) => createVendor(serviceContext(context), input)),
    update: member.projects.vendors.update
      .use(editVendors)
      .use(wholeVendors)
      .handler(({ context, input }) => updateVendor(serviceContext(context), input)),
    archive: member.projects.vendors.archive
      .use(archiveVendors)
      .use(wholeVendors)
      .handler(({ context, input }) => archiveVendor(serviceContext(context), input.id)),
    restore: member.projects.vendors.restore
      .use(archiveVendors)
      .use(wholeVendors)
      .handler(({ context, input }) => restoreVendor(serviceContext(context), input.id)),
    addRegistration: member.projects.vendors.addRegistration
      .use(editVendors)
      .use(wholeVendors)
      .handler(({ context, input }) => addRegistration(serviceContext(context), input)),
    removeRegistration: member.projects.vendors.removeRegistration
      .use(editVendors)
      .use(wholeVendors)
      .handler(({ context, input }) => removeRegistration(serviceContext(context), input)),
    certificateLink: member.projects.vendors.certificateLink
      .use(seeVendors)
      .handler(({ context, input }) => {
        const ctx = serviceContext(context)
        // Land's limiter: one budget of signed links per person, whatever the module.
        assertLinkAllowed(context.rateLimiter, ctx)
        return certificateLink(ctx, input)
      }),
  },
  requests: {
    list: member.projects.requests.list
      .use(seePurchases)
      .handler(({ context, input }) => listRequests(serviceContext(context), input)),
    get: member.projects.requests.get
      .use(seePurchases)
      .handler(({ context, input }) => getRequest(serviceContext(context), input.id)),
    create: member.projects.requests.create
      .use(requestMaterials)
      .handler(({ context, input }) => createRequest(serviceContext(context), input)),
    cancel: member.projects.requests.cancel
      .use(requestMaterials)
      .handler(({ context, input }) => cancelMaterialRequest(serviceContext(context), input)),
  },
  po: {
    list: member.projects.po.list
      .use(seePurchases)
      .handler(({ context, input }) => listPos(serviceContext(context), input)),
    get: member.projects.po.get
      .use(seePurchases)
      .handler(({ context, input }) => getPo(serviceContext(context), input.id)),
    suggest: member.projects.po.suggest
      .use(seePurchases)
      .handler(({ context, input }) => suggestPo(serviceContext(context), input)),
    create: member.projects.po.create
      .use(draftPos)
      .handler(({ context, input }) => createPo(serviceContext(context), input)),
    update: member.projects.po.update
      .use(draftPos)
      .handler(({ context, input }) => updatePo(serviceContext(context), input)),
    // Sending may email approvers (decision 0024): after the transaction commits.
    send: member.projects.po.send
      .use(sendPos)
      .handler(({ context, input }) => mailAfter(context, sendPo(serviceContext(context), input))),
    close: member.projects.po.close
      .use(sendPos)
      .handler(({ context, input }) => closePo(serviceContext(context), input)),
    cancel: member.projects.po.cancel
      .use(sendPos)
      .handler(({ context, input }) => cancelPo(serviceContext(context), input)),
    pdfLink: member.projects.po.pdfLink.use(seePurchases).handler(({ context, input }) => {
      const ctx = serviceContext(context)
      // Land's limiter: one budget of signed links per person, whatever the module.
      assertLinkAllowed(context.rateLimiter, ctx)
      return poPdfLink(ctx, input)
    }),
  },
  // Goods received (PR 6): saved on phones and sent by the outbox, so receive is idempotent.
  goods: {
    setup: member.projects.goods.setup
      .use(receiveGoodsPermission)
      .handler(({ context }) => goodsSetup(serviceContext(context))),
    receive: member.projects.goods.receive
      .use(receiveGoodsPermission)
      .handler(({ context, input }) => receiveGoods(serviceContext(context), input)),
    list: member.projects.goods.list
      .use(seePurchases)
      .handler(({ context, input }) => listGoods(serviceContext(context), input)),
    get: member.projects.goods.get
      .use(seePurchases)
      .handler(({ context, input }) => getGoods(serviceContext(context), input.id)),
    photoLinks: member.projects.goods.photoLinks.use(seePurchases).handler(({ context, input }) => {
      const ctx = serviceContext(context)
      // One batch of links per call, counted against the shared per-person link budget.
      assertLinkAllowed(context.rateLimiter, ctx)
      return goodsPhotoLinks(ctx, input.receiptId)
    }),
    reverse: member.projects.goods.reverse
      .use(reverseGoodsPermission)
      .handler(({ context, input }) => reverseGoods(serviceContext(context), input)),
  },
  // Import BoQ (PR 2): `platform.import` is checked in the service (NOT_FOUND without it). The
  // heavy calls are limited per person a minute (security H1): a 5,000-row file is 10 batches
  // and one check; fixes are cell edits in the preview.
  boqImport: {
    start: member.projects.boqImport.start
      .use(addCosts)
      .handler(({ context, input }) => startBoqImport(serviceContext(context), input)),
    addRows: member.projects.boqImport.addRows
      .use(addCosts)
      .use(userRateLimit('boqImport.addRows', 60))
      .handler(({ context, input }) => addBoqImportRows(serviceContext(context), input)),
    check: member.projects.boqImport.check
      .use(addCosts)
      .use(userRateLimit('boqImport.check', 30))
      .handler(({ context, input }) => checkBoqImport(serviceContext(context), input)),
    rows: member.projects.boqImport.rows
      .use(addCosts)
      .handler(({ context, input }) => boqImportRows(serviceContext(context), input)),
    fixRow: member.projects.boqImport.fixRow
      .use(addCosts)
      .use(userRateLimit('boqImport.fixRow', 240))
      .handler(({ context, input }) => fixBoqImportRow(serviceContext(context), input)),
    fixSection: member.projects.boqImport.fixSection
      .use(addCosts)
      .use(userRateLimit('boqImport.fixSection', 60))
      .handler(({ context, input }) => fixBoqImportSection(serviceContext(context), input)),
    commit: member.projects.boqImport.commit
      .use(addCosts)
      .use(boqChanges)
      .handler(({ context, input }) =>
        mailAfter(context, commitBoqImport(serviceContext(context), input)),
      ),
    discard: member.projects.boqImport.discard
      .use(addCosts)
      .handler(({ context, input }) => discardBoqImport(serviceContext(context), input)),
    list: member.projects.boqImport.list
      .use(seeCosts)
      .handler(({ context, input }) => listBoqImports(serviceContext(context), input)),
    waiting: member.projects.boqImport.waiting
      .use(seeCosts)
      .handler(({ context, input }) => listWaitingBoqImports(serviceContext(context), input)),
    undo: member.projects.boqImport.undo
      .use(editCosts)
      .use(boqChanges)
      .handler(({ context, input }) =>
        mailAfter(context, undoBoqImport(serviceContext(context), input)),
      ),
  },
}
