import { canView, NAV, type NavAccess } from '@/features/shell/nav'
import { can } from '@/lib/permissions'

/** The organization has the site diary and the role can view Projects (the Site diary entry). */
export function canViewDiary(access: NavAccess): boolean {
  const item = NAV.find((i) => i.key === 'diary')
  return item !== undefined && canView(access, item)
}

/** …and can add entries (projects.create). */
export function canAddDiary(access: NavAccess): boolean {
  return canViewDiary(access) && can(access.permissions, 'projects', 'create')
}
