import { requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { member } from '@/orpc'
import { requireCompanyLevel, requireWholeChart } from './access'
import {
  archiveAccount,
  createAccount,
  renameAccount,
  restoreAccount,
  switchAccount,
} from './chart.service'
import { listChart } from './chart-read'

// Accounting (Finance slice 2 plan §6, owner Q2). `member.accounting.*` rides `finance.ledger`, so
// the gate answers NOT_FOUND before any permission. Changing the chart needs Accounting edit and
// every company; switching an account on or off needs Accounting edit in that company.

const view = requirePermission('accounting', 'view', 'see the ledger')
const edit = requirePermission('accounting', 'edit', 'change the chart of accounts')
const switchEdit = requirePermission('accounting', 'edit', 'switch accounts on and off')
// The page reads on every filter and search; writes are one click each, Undo included.
const listLimit = userRateLimit('ledger-chart-list', 120)
const writeLimit = userRateLimit('ledger-chart-write', 60)
const companyLevel = requireCompanyLevel()
const wholeChart = requireWholeChart()

export const accountingRouter = {
  chart: {
    list: member.accounting.chart.list
      .use(view)
      .use(listLimit)
      .handler(({ context, input }) => listChart(serviceContext(context), input)),
    create: member.accounting.chart.create
      .use(edit)
      .use(companyLevel)
      .use(wholeChart)
      .use(writeLimit)
      .handler(({ context, input }) => createAccount(serviceContext(context), input)),
    rename: member.accounting.chart.rename
      .use(edit)
      .use(companyLevel)
      .use(wholeChart)
      .use(writeLimit)
      .handler(({ context, input }) => renameAccount(serviceContext(context), input)),
    archive: member.accounting.chart.archive
      .use(edit)
      .use(companyLevel)
      .use(wholeChart)
      .use(writeLimit)
      .handler(({ context, input }) => archiveAccount(serviceContext(context), input)),
    restore: member.accounting.chart.restore
      .use(edit)
      .use(companyLevel)
      .use(wholeChart)
      .use(writeLimit)
      .handler(({ context, input }) => restoreAccount(serviceContext(context), input)),
    switch: member.accounting.chart.switch
      .use(switchEdit)
      .use(companyLevel)
      .use(writeLimit)
      .handler(({ context, input }) => switchAccount(serviceContext(context), input)),
  },
}
