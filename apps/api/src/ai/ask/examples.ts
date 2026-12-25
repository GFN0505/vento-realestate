import { type FeatureKey, hasPermission, type PermissionModule } from '@vento/shared'
import type { ServiceContext } from '@/access/context'

// The empty panel's five example questions (spec "User flow" 4), fitting the person's role and
// the organization's modules. A simple first version: lane B may refine the wording and order.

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

/** Up to five examples the person can actually ask about, in a fixed order. */
export function examplesFor(ctx: Pick<ServiceContext, 'features' | 'member'>): string[] {
  return EXAMPLES.filter(
    (e) =>
      (e.feature === null || ctx.features.has(e.feature)) &&
      (e.module === null || hasPermission(ctx.member.permissions, e.module, 'view')),
  )
    .slice(0, 5)
    .map((e) => e.text)
}
