import { buildSchedule } from '@vento/shared'
import { requireAllEntities, requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { member } from '@/orpc'
import {
  createPlanTemplate,
  removePlanTemplate,
  restorePlanTemplate,
  retirePlanTemplate,
  setDefaultPlanTemplate,
  updatePlanTemplate,
} from './plans.service'
import { listPlanTemplates, offeredOnProject } from './plans-read'

// Payments slice 1 (plan §5–§6). Plans and schedules ride `member.sales.*`, so the `sales` gate
// answers NOT_FOUND when Sales isn't available, before any permission. Reads need Sales view;
// template writes need Settings edit and access to every company and project.
const view = requirePermission('sales', 'view', 'see payment plans')
// Pure and cheap, but typed into: as many as a person can type, and no more (security review).
const previewLimit = userRateLimit('schedule-preview', 120)
const changePlans = requirePermission('settings', 'edit', 'change payment plans')
const wholeOrganization = requireAllEntities(
  (owner) =>
    `Only owners and admins change payment plans. ${owner ? `Ask ${owner} (owner).` : 'Ask an owner.'}`,
)

export const planTemplatesRouter = {
  list: member.sales.planTemplates.list
    .use(view)
    .handler(({ context, input }) => listPlanTemplates(serviceContext(context), input)),
  forProject: member.sales.planTemplates.forProject.use(view).handler(({ context, input }) => {
    const ctx = serviceContext(context)
    return offeredOnProject(ctx.db, ctx, input.projectId)
  }),
  create: member.sales.planTemplates.create
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => createPlanTemplate(serviceContext(context), input)),
  update: member.sales.planTemplates.update
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => updatePlanTemplate(serviceContext(context), input)),
  retire: member.sales.planTemplates.retire
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => retirePlanTemplate(serviceContext(context), input.id)),
  restore: member.sales.planTemplates.restore
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => restorePlanTemplate(serviceContext(context), input.id)),
  remove: member.sales.planTemplates.remove
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => removePlanTemplate(serviceContext(context), input.id)),
  setDefault: member.sales.planTemplates.setDefault
    .use(changePlans)
    .use(wholeOrganization)
    .handler(({ context, input }) => setDefaultPlanTemplate(serviceContext(context), input.id)),
}

export const schedulesRouter = {
  // Pure: the shared function on validated input. Nothing is read or written.
  preview: member.sales.schedules.preview
    .use(view)
    .use(previewLimit)
    .handler(({ input }) => buildSchedule(input)),
}
