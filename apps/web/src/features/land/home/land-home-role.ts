import type { SystemRoleKey } from '@vento/shared'

/**
 * Owners and admins get the executive side of Land & title on Home: blocked parcels in *Needs
 * attention* (spec question 4), not Land & legal's queue and panels.
 */
export const isExecutiveLand = (roleKey: SystemRoleKey | null): boolean =>
  roleKey === 'owner' || roleKey === 'admin'
