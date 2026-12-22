import type { Me, PermissionSet } from '@vento/shared'
import { can } from '@/lib/permissions'

/**
 * Projects create, unless the member is limited to chosen projects: a new one would sit outside
 * their limit, so the server refuses it (`project_limit_create`, decision 0030).
 * Lives in lib: setup's first-project step asks it on Home's first load.
 */
export function canCreateProjects(permissions: PermissionSet | null, me: Me): boolean {
  return can(permissions, 'projects', 'create') && me.member?.projectIds == null
}
