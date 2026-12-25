import { hasPermission, TITLE_STAGE_LABELS } from '@vento/shared'
import { landHome } from '@/modules/land/land-home.service'
import { basisLine, day, money } from './format'
import { type ToolContext, withParts } from './parts'
import { findCompany } from './scope'

// land_figures (plan §7): the Land & title home's own read. Counts and company names only:
// parcel lists, the queue and each encumbrance's details are dropped.

const canView = (p: Parameters<typeof hasPermission>[0]) => hasPermission(p, 'land', 'view')

async function homeFor(ctx: ToolContext, company: string) {
  const found = await findCompany(ctx, company)
  if (found.problem) return { problem: found.problem, home: null, company: null }
  const home = await landHome(ctx, { entityId: found.found?.id }, ctx.now)
  return { problem: null, home, company: found.found }
}

function landLink(ctx: ToolContext, entityId: string | undefined, label: string) {
  return ctx.links.mint('land', { label, search: entityId ? { entity: entityId } : {} })
}

export const landFigures = withParts({
  name: 'land_figures',
  description:
    'Land & title figures, as the Land & title home shows them: parcels by title stage and open encumbrances.',
  fields: {
    company:
      'One of the organization’s companies to narrow to, or "" for all (never the organization’s own name).',
  },
  parts: {
    title_stages: {
      says: 'titles in progress, how many are stalled (a stage over 90 days), titled parcels, parcels per current stage',
      feature: 'land',
      can: canView,
      async run(ctx, input) {
        const { problem, home, company } = await homeFor(ctx, input.company)
        if (problem || !home) return problem ?? {}
        const inProgress = home.titlesInProgress.count
        return {
          titles_in_progress: inProgress,
          stalled: home.titlesInProgress.stalled,
          titled: home.titledCount,
          by_stage: home.pipeline.map((s) => ({
            stage: TITLE_STAGE_LABELS[s.stageType],
            parcels: s.count,
          })),
          by_company: home.titlesInProgress.byEntity.map((e) => ({
            company: e.name,
            in_progress: e.count,
          })),
          basis: basisLine(inProgress + home.titledCount, 'parcel', 'parcels', company?.name),
          link: landLink(ctx, company?.id, 'Land & title'),
        }
      },
    },
    encumbrances: {
      says: 'parcels whose sales are blocked, active encumbrances, the oldest blocking date, units on blocked land',
      feature: 'land',
      can: canView,
      async run(ctx, input) {
        const { problem, home, company } = await homeFor(ctx, input.company)
        if (problem || !home) return problem ?? {}
        const e = home.encumbrances
        return {
          parcels_blocked: e.blockedParcels,
          active_encumbrances: e.activeCount,
          oldest_blocking_since: day(e.oldestBlockingSince),
          by_company: e.byEntity.map((b) => ({ company: b.name, parcels_blocked: b.count })),
          units_on_blocked_land: e.unitsBlocked && {
            units: e.unitsBlocked.count,
            value: money(e.unitsBlocked.value),
            unpriced: e.unitsBlocked.unpriced,
          },
          basis: basisLine(e.activeCount, 'encumbrance', 'encumbrances', company?.name),
          link: landLink(ctx, company?.id, 'Land & title'),
        }
      },
    },
  },
})
