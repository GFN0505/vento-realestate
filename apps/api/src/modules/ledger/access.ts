import { os as baseOs } from '@orpc/server'
import { COMPANY_LEVEL_MESSAGE, chartAllCompaniesMessage } from '@vento/shared'
import type { MemberContext } from '@/access/context'
import { requireAllEntities } from '@/access/middleware'
import { forbidden } from '@/lib/errors'

// Who reaches Accounting (Finance slice 2 plan §6, decision 0060, owner Q2). The books are kept per
// company, so a member limited to projects has no ledger at all: an empty list, and FORBIDDEN on
// every write. The chart is shared by every company, so changing it (add, rename, archive, restore)
// needs every company too; switching an account on or off needs only that company.

/** Runs after requirePermission, before requireAllEntities, so its words win for project limits. */
export function requireCompanyLevel() {
  return baseOs.$context<{ member: MemberContext }>().middleware(async ({ context, next }) => {
    if (context.member.projectIds !== null) {
      throw forbidden('company_level_required', COMPANY_LEVEL_MESSAGE)
    }
    return next()
  })
}

/** The whole group's chart: "The chart is shared by every company. Ask … to change it." */
export const requireWholeChart = () => requireAllEntities(chartAllCompaniesMessage)
