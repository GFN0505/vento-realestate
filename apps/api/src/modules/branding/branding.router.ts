import { requireAllEntities, requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { member } from '@/orpc'
import { getBranding, saveBranding, saveCompanyBranding } from './branding.service'
import { previewBranding } from './branding-preview'

// Company branding (plan §5–§6) on `platform`: no feature flag, every plan has it. The
// organization's brand needs Settings edit with every company; a company's own, Settings edit
// and that company (checked in the service).
const view = requirePermission('settings', 'view', 'see the branding')
const edit = requirePermission('settings', 'edit', 'change branding')
const wholeOrganization = requireAllEntities(
  (owner) =>
    `Only people with access to every company change the organization's branding. ${
      owner ? `Ask ${owner} (owner).` : 'Ask an owner.'
    }`,
)
const previewLimit = userRateLimit('branding.preview', 60)

export const brandingRouter = {
  get: member.branding.get
    .use(view)
    .handler(({ context, input }) => getBranding(serviceContext(context), input)),
  save: member.branding.save
    .use(edit)
    .use(wholeOrganization)
    .handler(({ context, input }) => saveBranding(serviceContext(context), input)),
  saveCompany: member.branding.saveCompany
    .use(edit)
    .handler(({ context, input }) => saveCompanyBranding(serviceContext(context), input)),
  preview: member.branding.preview
    .use(edit)
    .use(previewLimit)
    .handler(({ context, input }) => previewBranding(serviceContext(context), input)),
}
