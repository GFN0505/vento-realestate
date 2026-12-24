import { ORPCError } from '@orpc/client'
import { type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query'
import type { ListTeamOutput, RoleRef, TeamMemberRow } from '@vento/shared'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { errorReason } from '@vento/ui/lib/error-data'
import { toast } from 'sonner'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { rolesQuery } from '@/features/preview/use-effective-permissions'
import { client, orpc } from '@/lib/orpc'
import type { AccessPayload } from './access-choice'
import { ENTITY_UNAVAILABLE } from './invite/use-send-invitations'
import { teamListKey } from './team-queries'
import { replaceRow } from './use-change-role'
import type { TeamActions } from './use-team-actions'

export type SaveAccess = { row: TeamMemberRow; role: RoleRef; access: AccessPayload }

/**
 * The member sheet's Save changes. Success replaces the row and closes the sheet; a refusal keeps
 * the sheet and its choices and says why (an archived company or project refreshes the list).
 */
export function useSaveAccess(listKey: QueryKey, actions: TeamActions, onSaved: () => void) {
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: ({ row, role, access }: SaveAccess) =>
      client.members.updateAccess({ memberId: row.id, roleId: role.id, ...access }),
    onSuccess: (result, { row }) => {
      queryClient.setQueryData<ListTeamOutput>(listKey, (data) =>
        replaceRow(data, row.id, () => result.row),
      )
      void queryClient.invalidateQueries({ queryKey: teamListKey(), refetchType: 'none' })
      // A rule sent it for approval: the row is unchanged until it's approved.
      toast.success(
        result.outcome && !result.outcome.ran
          ? result.outcome.notice
          : `Access updated for ${row.name}`,
      )
      onSaved()
    },
    onError: (error, { row }) => {
      if (error instanceof ORPCError && error.code === 'NOT_FOUND') {
        actions.failed(actions.memberGone(row))(error)
        onSaved()
      }
      if (errorReason(error) === 'entity_unavailable') {
        void queryClient.invalidateQueries({ queryKey: entitiesQuery().queryKey })
      }
      if (errorReason(error) === 'project_unavailable') {
        void queryClient.invalidateQueries({ queryKey: orpc.projects.options.key() })
      }
      // A custom role deleted meanwhile: the server's message asks to choose another.
      if (errorReason(error) === 'role_unavailable') {
        void queryClient.invalidateQueries({ queryKey: rolesQuery().queryKey })
      }
    },
  })
  const error = mutation.error
  const errorText =
    !error || (error instanceof ORPCError && ['NOT_FOUND', 'UNAUTHORIZED'].includes(error.code))
      ? null
      : errorReason(error) === 'entity_unavailable'
        ? ENTITY_UNAVAILABLE
        : // project_unavailable included: the server names the project ("… is archived. Choose another project.").
          apiErrorMessage(error)
  return Object.assign(mutation, { errorText })
}
