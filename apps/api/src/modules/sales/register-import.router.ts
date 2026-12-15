import { requireOwnerOrAdmin, requirePermission, userRateLimit } from '@/access/middleware'
import { serviceContext } from '@/access/service-context'
import { db } from '@/db/client'
import { member } from '@/orpc'
import { OWNER_OR_ADMIN } from './register-import/access'
import { commitRegisterImport } from './register-import/commit'
import { fixRegisterGroup, fixRegisterRow, registerImportRows } from './register-import/rows'
import {
  addRegisterRows,
  checkRegisterImport,
  discardRegisterImport,
  startRegisterImport,
} from './register-import/start'
import { importedRows, refreshImportStatistics } from './register-import/statistics'
import { listRegisterImports } from './register-import/summary'
import { undoRegisterImport } from './register-import/undo'

// Import existing sales (Sales slice 5 plan §6, owner decision 14 Dec 2026). `member.sales.*`
// carries the `sales` gate and the services `platform.import` (NOT_FOUND without either). Every
// step that writes, and the preview, needs Sales create (Undo: Sales edit) AND an Owner or Admin
// role: an imported sale is active without the KYC gate. The history stays open to Sales view.
const importSales = requirePermission('sales', 'create', 'import sales')
const undoImports = requirePermission('sales', 'edit', 'undo an import')
const seeImports = requirePermission('sales', 'view', 'see imports')
const ownersAndAdmins = requireOwnerOrAdmin(OWNER_OR_ADMIN)

export const registerImportRouter = {
  start: member.sales.registerImport.start
    .use(importSales)
    .use(ownersAndAdmins)
    .handler(({ context, input }) => startRegisterImport(serviceContext(context), input)),
  addRows: member.sales.registerImport.addRows
    .use(importSales)
    .use(ownersAndAdmins)
    .use(userRateLimit('registerImport.addRows', 60))
    .handler(({ context, input }) => addRegisterRows(serviceContext(context), input)),
  check: member.sales.registerImport.check
    .use(importSales)
    .use(ownersAndAdmins)
    .use(userRateLimit('registerImport.check', 30))
    .handler(({ context, input }) => checkRegisterImport(serviceContext(context), input)),
  rows: member.sales.registerImport.rows
    .use(importSales)
    .use(ownersAndAdmins)
    .handler(({ context, input }) => registerImportRows(serviceContext(context), input)),
  fixRow: member.sales.registerImport.fixRow
    .use(importSales)
    .use(ownersAndAdmins)
    .use(userRateLimit('registerImport.fixRow', 60))
    .handler(({ context, input }) => fixRegisterRow(serviceContext(context), input)),
  fixGroup: member.sales.registerImport.fixGroup
    .use(importSales)
    .use(ownersAndAdmins)
    .use(userRateLimit('registerImport.fixGroup', 60))
    .handler(({ context, input }) => fixRegisterGroup(serviceContext(context), input)),
  commit: member.sales.registerImport.commit
    .use(importSales)
    .use(ownersAndAdmins)
    // Each Import writes up to 2,000 sales in one transaction (security L4).
    .use(userRateLimit('registerImport.commit', 6))
    .handler(async ({ context, input }) => {
      const ctx = serviceContext(context)
      const out = await commitRegisterImport(ctx, input)
      // After the commit, and not awaited: the response doesn't wait for the statistics.
      void refreshImportStatistics(db, ctx.organizationId, importedRows(out.summary))
      return out
    }),
  discard: member.sales.registerImport.discard
    .use(importSales)
    .use(ownersAndAdmins)
    .handler(({ context, input }) => discardRegisterImport(serviceContext(context), input)),
  list: member.sales.registerImport.list
    .use(seeImports)
    .handler(({ context, input }) => listRegisterImports(serviceContext(context), input)),
  undo: member.sales.registerImport.undo
    .use(undoImports)
    .use(ownersAndAdmins)
    .use(userRateLimit('registerImport.undo', 6))
    .handler(({ context, input }) => undoRegisterImport(serviceContext(context), input)),
}
