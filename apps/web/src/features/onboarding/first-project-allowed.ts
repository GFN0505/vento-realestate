import type { Me } from '@vento/shared'
import { featuresOf } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'

/**
 * Whether the first-project step is for this person (plan §8): setup is done, the organization
 * has Projects, and they may create one. Setup's last step and the step's own route both ask.
 */
export function firstProjectAllowed(me: Me): boolean {
  return (
    me.nextStep === 'ready' &&
    featuresOf(me).has('projects') &&
    can(me.member?.permissions ?? null, 'projects', 'create')
  )
}
