import { hasPermission, type PermissionAction, type PermissionModule } from '@vento/shared'
import type { ServiceContext } from '@/access/context'
import { whoCanGrant } from '@/access/who-can-grant'
import { forbidden } from '@/lib/errors'

/**
 * A FORBIDDEN refusal inside a service, worded as the middleware's would be ("Only … can link
 * parcels. Ask …"), for a second permission a procedure needs beyond its own (Projects linking
 * parcels needs Land & title view).
 */
export async function assertModulePermission(
  ctx: Pick<ServiceContext, 'db' | 'organizationId' | 'member' | 'user'>,
  module: PermissionModule,
  action: PermissionAction,
  doing: string,
): Promise<void> {
  if (hasPermission(ctx.member.permissions, module, action)) return
  const advice = await whoCanGrant(ctx.db, {
    organizationId: ctx.organizationId,
    module,
    action,
    doing,
    excludeUserId: ctx.user.id,
  })
  throw forbidden(
    'permission',
    advice.message,
    advice.askName && advice.askRole
      ? { askName: advice.askName, askRole: advice.askRole }
      : undefined,
  )
}
