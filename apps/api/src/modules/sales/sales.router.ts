import { requireAllEntities, requirePermission } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { sendAll } from '@/email/mailer'
import { member } from '@/orpc'
import {
  createPriceList,
  removePriceList,
  sendPriceList,
  updatePriceList,
} from './price-lists.service'
import { listPriceLists, priceListDetail, priceOverview } from './price-lists-read'
import { salesHome } from './sales-home.service'
import { getSalesSettings, updateSalesSettings } from './sales-settings.service'
import { unitActivity } from './unit-activity.service'
import { createUnitType, listUnitTypes, removeUnitType, updateUnitType } from './unit-types.service'
import { archiveUnit, restoreUnit, setReleased, updateUnit } from './units.service'
import { bulkCreateUnits, previewUnits } from './units-create.service'
import { listUnits, unitDetail, unitGrid } from './units-read'

// Sales & CRM (plan §5). `member.sales.*` carries the `sales` feature gate (NOT_FOUND when it
// isn't available), then each procedure checks its permission. Scope (company and project
// limits) is the services', through projectScope.
const view = requirePermission('sales', 'view', 'see units and prices')
const addUnits = requirePermission('sales', 'create', 'add units')
const editUnits = requirePermission('sales', 'edit', 'edit units')
const changePrices = requirePermission('sales', 'edit', 'change price lists')
const archiveUnits = requirePermission('sales', 'delete', 'archive units')
const changeSettings = requirePermission('settings', 'edit', 'change the sales settings')
const wholeOrganization = requireAllEntities(
  (owner) =>
    `Only people with access to every company and project can change the sales settings. ${
      owner ? `Ask ${owner} (owner).` : 'Ask an owner.'
    }`,
)

export const salesRouter = {
  unitTypes: {
    list: member.sales.unitTypes.list
      .use(view)
      .handler(({ context, input }) => listUnitTypes(serviceContext(context), input)),
    create: member.sales.unitTypes.create
      .use(addUnits)
      .handler(({ context, input }) => createUnitType(serviceContext(context), input)),
    update: member.sales.unitTypes.update
      .use(editUnits)
      .handler(({ context, input }) => updateUnitType(serviceContext(context), input)),
    remove: member.sales.unitTypes.remove
      .use(editUnits)
      .handler(({ context, input }) => removeUnitType(serviceContext(context), input)),
  },
  units: {
    preview: member.sales.units.preview
      .use(addUnits)
      .handler(({ context, input }) => previewUnits(serviceContext(context), input)),
    bulkCreate: member.sales.units.bulkCreate
      .use(addUnits)
      .handler(({ context, input }) => bulkCreateUnits(serviceContext(context), input)),
    grid: member.sales.units.grid
      .use(view)
      .handler(({ context, input }) => unitGrid(serviceContext(context), input)),
    list: member.sales.units.list
      .use(view)
      .handler(({ context, input }) => listUnits(serviceContext(context), input)),
    get: member.sales.units.get
      .use(view)
      .handler(({ context, input }) => unitDetail(serviceContext(context), input.id)),
    update: member.sales.units.update
      .use(editUnits)
      .handler(({ context, input }) => updateUnit(serviceContext(context), input)),
    setReleased: member.sales.units.setReleased
      .use(editUnits)
      .handler(({ context, input }) => setReleased(serviceContext(context), input)),
    archive: member.sales.units.archive
      .use(archiveUnits)
      .handler(({ context, input }) => archiveUnit(serviceContext(context), input)),
    restore: member.sales.units.restore
      .use(archiveUnits)
      .handler(({ context, input }) => restoreUnit(serviceContext(context), input)),
    activity: member.sales.units.activity
      .use(view)
      .handler(({ context, input }) => unitActivity(serviceContext(context), input)),
  },
  priceLists: {
    list: member.sales.priceLists.list
      .use(view)
      .handler(({ context, input }) => listPriceLists(serviceContext(context), input)),
    overview: member.sales.priceLists.overview
      .use(view)
      .handler(({ context, input }) => priceOverview(serviceContext(context), input)),
    get: member.sales.priceLists.get
      .use(view)
      .handler(({ context, input }) => priceListDetail(serviceContext(context), input.id)),
    create: member.sales.priceLists.create
      .use(changePrices)
      .handler(({ context, input }) => createPriceList(serviceContext(context), input)),
    update: member.sales.priceLists.update
      .use(changePrices)
      .handler(({ context, input }) => updatePriceList(serviceContext(context), input)),
    remove: member.sales.priceLists.remove
      .use(changePrices)
      .handler(({ context, input }) => removePriceList(serviceContext(context), input)),
    // Approvers are emailed once the transaction committed, so a mail failure never undoes it.
    send: member.sales.priceLists.send.use(changePrices).handler(async ({ context, input }) => {
      const { emails, ...result } = await sendPriceList(serviceContext(context), input)
      await sendAll(context.mailer, emails)
      return result
    }),
  },
  settings: {
    get: member.sales.settings.get
      .use(view)
      .handler(({ context }) => getSalesSettings(serviceContext(context))),
    update: member.sales.settings.update
      .use(changeSettings)
      .use(wholeOrganization)
      .handler(({ context, input }) => updateSalesSettings(serviceContext(context), input)),
  },
  home: member.sales.home
    .use(view)
    .handler(({ context, input }) => salesHome(serviceContext(context), input)),
}
