import { CONTACT_ROLE_LABELS, type ContactRole, hasPermission } from '@vento/shared'
import type { ServiceContext } from '@/access/context'

// Who may see and change which of a contact's roles (Sales slice 2 plan §2, owner answers 8 and
// 9). One contact can be a vendor and a buyer; its shared details (name, phone, email, address,
// country, city, time zone, RC number) may change from a role's sheet only when the editor could
// edit every other role it holds, so a limited sales agent can't change a contractor's phone
// (vendors' decision B).

type Ctx = Pick<ServiceContext, 'member' | 'features'>

/** Vendors and contractors: Projects view with procurement available (vendors' own rule). */
function canSeeVendors(ctx: Ctx): boolean {
  return (
    hasPermission(ctx.member.permissions, 'projects', 'view') &&
    ctx.features.has('projects.procurement')
  )
}

/** Whether the viewer may see that a contact holds this role (and the contact through it). */
export function canSeeRole(ctx: Ctx, role: ContactRole): boolean {
  if (role === 'buyer') return hasPermission(ctx.member.permissions, 'sales', 'view')
  return canSeeVendors(ctx)
}

/** The roles of `roles` the viewer may see. */
export function visibleRoles(ctx: Ctx, roles: readonly ContactRole[]): ContactRole[] {
  return roles.filter((r) => canSeeRole(ctx, r))
}

/** Every role the viewer may see, for filtering lists in SQL. */
export function rolesInView(ctx: Ctx): ContactRole[] {
  return visibleRoles(ctx, ['buyer', 'vendor', 'contractor'])
}

/** Whether the editor could change this role's record from its own sheet. */
export function canEditRole(ctx: Ctx, role: ContactRole): boolean {
  if (role === 'buyer') return hasPermission(ctx.member.permissions, 'sales', 'edit')
  // Vendors' decision B: Projects edit, with every company and project.
  return (
    canSeeVendors(ctx) &&
    hasPermission(ctx.member.permissions, 'projects', 'edit') &&
    ctx.member.entityIds === null &&
    ctx.member.projectIds === null
  )
}

/**
 * Why the buyer sheet can't change this contact's shared details, or null when it can:
 * "Lawal Electricals Ltd is also a vendor. Change its name and phone from Vendors."
 */
export function sharedFieldsLocked(
  ctx: Ctx,
  contact: { name: string; roles: readonly ContactRole[] },
  from: ContactRole = 'buyer',
): string | null {
  const blocking = contact.roles.find((r) => r !== from && !canEditRole(ctx, r))
  if (!blocking) return null
  // A role the viewer can't see isn't named to them.
  if (!canSeeRole(ctx, blocking)) {
    return `${contact.name}'s name and phone are managed elsewhere in Vento Real Estate. Ask an owner to change them.`
  }
  const role = CONTACT_ROLE_LABELS[blocking].toLowerCase()
  return `${contact.name} is also a ${role}. Change its name and phone from Vendors.`
}
