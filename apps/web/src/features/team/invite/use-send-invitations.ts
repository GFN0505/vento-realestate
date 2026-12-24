import { ORPCError } from '@orpc/client'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { errorReason } from '@vento/ui/lib/error-data'
import { toast } from 'sonner'
import { meQuery } from '@/features/account/api'
import { checklistQuery } from '@/features/checklist/checklist-queries'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { rolesQuery } from '@/features/preview/use-effective-permissions'
import { client, orpc } from '@/lib/orpc'
import { chosenAccess } from '../access-choice'
import { teamListKey } from '../team-queries'
import { rememberInviteRole } from './default-role'
import { type InviteDraft, type InviteRow, inviteDraft } from './use-invite-draft'

/** The batch and the rows that go (marked rows and rows past the plan's places stay behind). */
export type SendBatch = { draft: InviteDraft; rows: readonly InviteRow[]; organizationId?: string }

export const ENTITY_UNAVAILABLE =
  'One of the companies you chose is no longer available. Choose again.'

export type InviteErrors = { emails: string | null; role: string | null; entities: string | null }

export const NO_ERRORS: InviteErrors = { emails: null, role: null, entities: null }

/** Field errors before sending. Row problems (bad address, clashes, "That's you") are on rows. */
export function validateDraft(draft: InviteDraft, sendable = draft.rows): InviteErrors {
  return {
    emails: draft.rows.length === 0 ? 'Add at least one email' : null,
    role: draft.roleId === null && sendable.some((r) => r.roleId === null) ? 'Choose a role' : null,
    entities: accessError(draft.access),
  }
}

function accessError(access: InviteDraft['access']): string | null {
  if (access.mode === 'projects') {
    return access.projectIds.length === 0 ? 'Choose at least one project' : null
  }
  return access.mode === 'some' && access.ids.length === 0
    ? 'Choose at least one company, or allow all'
    : null
}

/** A new invitation keeps nothing, so a null project limit is simply left out. */
function invitationPayload(access: InviteDraft['access']) {
  const { entityIds, projectIds } = chosenAccess(access)
  return projectIds ? { entityIds, projectIds } : { entityIds }
}

function conflictLists(error: unknown) {
  if (!(error instanceof ORPCError) || error.code !== 'CONFLICT') return null
  const data: unknown = error.data
  if (typeof data !== 'object' || data === null) return null
  const members =
    'alreadyMembers' in data && Array.isArray(data.alreadyMembers) ? data.alreadyMembers : []
  const invited =
    'alreadyInvited' in data && Array.isArray(data.alreadyInvited) ? data.alreadyInvited : []
  const staff =
    'staffAccounts' in data && Array.isArray(data.staffAccounts) ? data.staffAccounts : []
  return {
    members: members.filter((e): e is string => typeof e === 'string'),
    staff: staff.filter((e): e is string => typeof e === 'string'),
    invited: invited.filter(
      (i): i is { email: string; id: string } =>
        typeof i === 'object' &&
        i !== null &&
        typeof i.email === 'string' &&
        typeof i.id === 'string',
    ),
  }
}

/** Sends the batch; on a refusal the rows stay and the exact problem is marked (spec). */
export function useSendInvitations(onSent: (sent: readonly string[]) => void) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  return useMutation({
    mutationFn: ({ draft, rows }: SendBatch) =>
      client.invitations.create({
        items: rows.map((row) => ({
          email: row.email,
          // validateDraft guarantees a role for every row.
          roleId: row.roleId ?? draft.roleId ?? '',
        })),
        ...invitationPayload(draft.access),
        // Only an owner invitation under an approval rule needs it; the server says when.
        reason: draft.reason.trim() || undefined,
      }),
    onMutate: () => inviteDraft.setError(null),
    onSuccess: (result, { draft, rows, organizationId }) => {
      const first = rows[0]
      if (organizationId && draft.roleId) rememberInviteRole(organizationId, draft.roleId)
      // Owner invitations under a rule wait for approval: the server's words say so.
      const requested = (result.requested?.length ?? 0) > 0
      // Open invitations are listed after the members, so offer the way to see them.
      toast.success(
        requested
          ? result.notice
          : result.sent === 1 && first
            ? `Invitation sent to ${first.email}`
            : `Invitations sent to ${result.sent} people`,
        {
          action: {
            label: 'View invited',
            onClick: () => void navigate({ to: '/settings/team', search: { show: 'invited' } }),
          },
        },
      )
      // Places used (me.plan), the list and Home's "Invite your team" all change.
      void queryClient.invalidateQueries({ queryKey: teamListKey() })
      void queryClient.invalidateQueries({ queryKey: meQuery().queryKey })
      void queryClient.invalidateQueries({ queryKey: checklistQuery().queryKey })
      onSent(rows.map((row) => row.email))
    },
    onError: (error) => {
      const lists = conflictLists(error)
      if (lists && lists.members.length + lists.invited.length + lists.staff.length > 0) {
        inviteDraft.markClashes(lists.members, lists.invited, lists.staff)
      }
      const reason = errorReason(error)
      if (
        reason === 'entity_unavailable' ||
        reason === 'project_unavailable' ||
        reason === 'role_unavailable' ||
        (error instanceof ORPCError && error.code === 'NOT_FOUND')
      ) {
        // An entity was archived (or a role deleted) meanwhile: refresh the choices.
        void queryClient.invalidateQueries({ queryKey: entitiesQuery().queryKey })
        void queryClient.invalidateQueries({ queryKey: rolesQuery().queryKey })
        void queryClient.invalidateQueries({ queryKey: orpc.projects.options.key() })
      }
      inviteDraft.setError(error)
    },
  })
}
