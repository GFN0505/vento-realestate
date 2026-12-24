import { AuthLayout } from '@vento/ui/components/auth/auth-layout'
import type { BrandCopy } from '@vento/ui/components/auth/brand-panel'
import type { ComponentProps } from 'react'

/** The staff front door's panel (SCREENS §15, pattern): no Terms, which staff never sign up to. */
export const STAFF_BRAND: BrandCopy = {
  headline: 'Vento Real Estate staff',
  line: 'Every customer workspace, plan and release, behind two-step sign-in.',
  legal: false,
}

/** The customer front door's layout with the staff panel: sign-in, reset, two-step, sign-up. */
export function StaffAuthLayout(props: Omit<ComponentProps<typeof AuthLayout>, 'brand'>) {
  return <AuthLayout {...props} brand={STAFF_BRAND} />
}
