import { type AskPage, type FeatureKey, hasPermission, type PermissionModule } from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import { pageRecordOf } from './tools/records'

// The empty panel's five example questions (spec "User flow" 4), fitting the person's role and
// the organization's modules. Opened on a sale, unit, parcel or project the person can open
// (brick 2 spec point 9), the first one names that record; a pointer they can't open is ignored, never an error.

type Example = { text: string; feature: FeatureKey | null; module: PermissionModule | null }

const EXAMPLES: readonly Example[] = [
  { text: 'How much is overdue, and where?', feature: 'finance', module: 'sales' },
  { text: 'How much did we collect this month?', feature: 'finance', module: 'finance' },
  { text: 'Are we over budget anywhere?', feature: 'projects.costs', module: 'projects' },
  { text: 'How many units are still available?', feature: 'sales', module: 'sales' },
  { text: 'Which projects are behind schedule?', feature: 'projects', module: 'projects' },
  { text: 'Which titles are stalled?', feature: 'land', module: 'land' },
  {
    text: 'How many sales are waiting for an offer to be accepted?',
    feature: 'sales',
    module: 'sales',
  },
  { text: 'What’s waiting for my approval?', feature: null, module: null },
  { text: 'How do I reschedule a payment plan?', feature: 'finance', module: 'sales' },
  { text: 'What’s new in Vento Real Estate?', feature: null, module: null },
]

const MAX_EXAMPLES = 5

/** Up to five of brick 1's examples the person can actually ask about, in a fixed order. */
function generalExamples(ctx: Pick<ServiceContext, 'features' | 'member'>): string[] {
  return EXAMPLES.filter(
    (e) =>
      (e.feature === null || ctx.features.has(e.feature)) &&
      (e.module === null || hasPermission(ctx.member.permissions, e.module, 'view')),
  ).map((e) => e.text)
}

/** The record page's own question, when the page points at a record in the person's limits. */
async function recordExample(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'features' | 'member'>,
  page: AskPage | undefined,
): Promise<string | null> {
  const found = await pageRecordOf(ctx, page)
  if (!found) return null
  switch (found.key) {
    case 'subscription':
      return `What happened on ${found.sale.reference}?`
    case 'unit':
      return `Who changed ${found.unit.number}'s price?`
    case 'parcel':
      // By reference only: a parcel's name can carry a landowner's.
      return `What happened on ${found.parcel.reference} this month?`
    case 'project':
      return `What happened on ${found.project.name} this week?`
  }
}

/** Five examples: the record's first when the panel is on one, then brick 1's. */
export async function examplesFor(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'features' | 'member'>,
  page?: AskPage,
): Promise<string[]> {
  const first = await recordExample(ctx, page)
  return [...(first ? [first] : []), ...generalExamples(ctx)].slice(0, MAX_EXAMPLES)
}
