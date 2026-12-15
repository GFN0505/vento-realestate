import type { EffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'

/*
 * Who sees the sales register import (Sales slice 5 plan §6; owner, 14 Dec 2026). Cosmetic: the
 * server checks every step again. A leaf with no Sales imports, so the route's loader, the Units
 * pages and ⌘K can all read it cheaply.
 */

type Access = Pick<EffectiveAccess, 'features' | 'permissions' | 'roleKey'>

/** The import needs `sales` and Excel import switched on. */
const available = (a: Access) => a.features.has('sales') && a.features.has('platform.import')

/**
 * Import and Undo: Owners and Admins with Sales create only (an imported sale is active without
 * the KYC gate). A preview of another role follows that role.
 */
export function canImportSales(a: Access): boolean {
  return (
    available(a) &&
    (a.roleKey === 'owner' || a.roleKey === 'admin') &&
    can(a.permissions, 'sales', 'create')
  )
}

/** Import history stays readable with Sales view. */
export function seesImportHistory(a: Access): boolean {
  return available(a) && can(a.permissions, 'sales', 'view')
}

export const PAID_LOCKED = 'Only people who record receipts import paid to date.'
export const PAID_NO_FINANCE =
  'Paid to date comes in with Finance, which isn’t on for your organization.'

/**
 * Why the Paid to date group can't be mapped here, or undefined when it can: Finance must be on
 * for the organization, and the person must record receipts (Finance create).
 */
export function paidLock(a: Access): string | undefined {
  if (!a.features.has('finance')) return PAID_NO_FINANCE
  if (!can(a.permissions, 'finance', 'create')) return PAID_LOCKED
  return undefined
}
