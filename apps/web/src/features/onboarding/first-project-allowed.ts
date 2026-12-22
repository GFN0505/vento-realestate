import type { Me } from '@vento/shared'
import { featuresOf } from '@/features/preview/use-effective-permissions'
import { canCreateProjects } from '@/lib/can-create-projects'

/**
 * Whether the first-project step is for this person (plan §8): setup is done, the organization
 * has Projects, and they may create one (not
 * a member limited to chosen projects). Setup's last step and the step's own route both ask.
 */
export function firstProjectAllowed(me: Me): boolean {
  return (
    me.nextStep === 'ready' &&
    featuresOf(me).has('projects') &&
    canCreateProjects(me.member?.permissions ?? null, me)
  )
}
