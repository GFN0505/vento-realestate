import type { NextStep } from '@vento/shared'
import { meQuery as meQueryFor } from '@vento/ui/account/me-query'
import { orpc } from '@/lib/orpc'

/** Who is signed in, through this tab's client (decision 0013). See `@vento/ui/account/me-query`. */
export function meQuery() {
  return meQueryFor(orpc)
}

/** The page each `nextStep` lives on. `ready` people can go anywhere in the app. */
export const NEXT_STEP_PATH: Record<Exclude<NextStep, 'ready'>, string> = {
  onboarding_organization: '/onboarding',
  onboarding_entity: '/onboarding',
  two_step_setup: '/two-step/setup',
  console: '/console',
}
