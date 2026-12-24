import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ListTeamOutput } from '@vento/shared'
import { useMe } from '@vento/ui/account/use-me'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { useEffect, useRef, useState } from 'react'
import { entitiesQuery, useCurrentEntity } from '@/features/entity/use-current-entity'
import { rolesQuery, useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { shellUi, useOverlay } from '@/features/shell/shell-ui'
import { accessProjectsQuery, projectChoice } from '../project-access-field'
import { grantableRoles } from '../role-notes'
import { teamListKey } from '../team-queries'
import { AccessLine } from './access-line'
import { defaultInviteRole } from './default-role'
import { EmailBox } from './email-box'
import { InviteFooter } from './invite-footer'
import { planInvite } from './invite-plan'
import { InviteRows } from './invite-rows'
import { OwnerApprovalField } from './owner-approval-field'
import { peopleLimit, planPlacesMessage } from './plan-places'
import { RoleField } from './role-for-everyone'
import { inviteDraft, useInviteDraft, useKeepAvailableProjects } from './use-invite-draft'
import { useResendInstead } from './use-resend-instead'
import { NO_ERRORS, useSendInvitations, validateDraft } from './use-send-invitations'

/**
 * Invite people (pattern: side-sheet form). One sheet for Team, Home's checklist and ⌘K, mounted
 * once in the shell. Paste emails, check the role (preselected), Send.
 */
export function InviteSheet() {
  const open = useOverlay('invite')
  const me = useMe()
  const access = useEffectiveAccess()
  const queryClient = useQueryClient()
  const draft = useInviteDraft()
  const roles = useQuery(rolesQuery())
  const entities = useQuery(entitiesQuery())
  const picked = useCurrentEntity()
  const limits = me.member?.entityIds ?? null
  const projectLimits = me.member?.projects ?? null
  const projects = projectChoice(me)
  const projectOptions = useQuery(accessProjectsQuery(open && Boolean(projects?.canPick)))
  const projectNames = new Map(projectOptions.data?.items.map((p) => [p.id, p.name]))
  useKeepAvailableProjects(projectOptions.data)
  const grantable = roles.data
    ? grantableRoles(roles.data.items, access.roleKey === 'owner')
    : undefined
  const [tried, setTried] = useState(false)
  const emailRef = useRef<HTMLTextAreaElement>(null)
  const roleRef = useRef<HTMLButtonElement>(null)
  const height = useVisualViewportHeight(open)
  const close = () => shellUi.close('invite')
  const send = useSendInvitations((sent) => {
    inviteDraft.removeMany(sent)
    // Marked rows that were skipped stay, to fix or remove; otherwise the sheet is done.
    if (inviteDraft.get().rows.length > 0) return
    inviteDraft.reset(limits, projectLimits)
    setTried(false)
    close()
  })
  const resend = useResendInstead()
  // Owners on a limited plan see the limit before sending; everyone else hears it from the server.
  const limit = access.showUpgradeHints ? peopleLimit(me.plan) : null
  const plan = planInvite(draft.rows, me.user.email, limit)
  const placesMessage = planPlacesMessage(limit, plan.sendable.length)
  const errors = tried ? validateDraft(draft, plan.sendable) : NO_ERRORS

  // Opening: "Invite again" fills its row; otherwise a sheet with nothing typed starts fresh.
  // Runs once per opening (a ref, so React's dev double-run can't wipe a prefill it just took).
  const opened = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs once per opening
  useEffect(() => {
    if (!open) {
      opened.current = false
      return
    }
    if (opened.current) return
    opened.current = true
    const fill = shellUi.takeInvitePrefill()
    const current = inviteDraft.get()
    const fresh = fill !== null || (current.rows.length === 0 && current.text === '')
    if (fresh) inviteDraft.reset(limits, projectLimits)
    if (fill) {
      // A prefill (email and last role) wins over every default below.
      inviteDraft.add(fill.emails.join('\n'))
      if (fill.roleId) inviteDraft.setRole(fill.roleId)
    } else if (fresh && picked.entity && !picked.locked && !projectLimits) {
      // With one entity picked in the top bar, new people start with access to just that entity.
      inviteDraft.setAccess({ mode: 'some', ids: [picked.entity.id], projectIds: [] })
    }
    setTried(false)
  }, [open])

  // A role is chosen from the start, so a disabled Send never waits on one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-chooses after Cancel clears the role
  useEffect(() => {
    if (!open || !grantable || inviteDraft.get().roleId) return
    const pages = queryClient
      .getQueriesData<ListTeamOutput>({ queryKey: teamListKey() })
      .map(([, page]) => page)
    const roleId = defaultInviteRole(grantable, me.organization?.id, pages)
    if (roleId) inviteDraft.setRole(roleId)
  }, [open, grantable, draft.roleId, queryClient, me.organization?.id])

  function submit(only?: number) {
    if (draft.text.trim()) inviteDraft.add(draft.text)
    const current = inviteDraft.get()
    const next = planInvite(current.rows, me.user.email, limit)
    const found = validateDraft(current, next.sendable)
    setTried(true)
    if (found.emails) return emailRef.current?.focus()
    if (next.sendable.length === 0) {
      const row = document.querySelector<HTMLElement>('[data-problem] button[aria-label^="Remove"]')
      row?.scrollIntoView?.({ block: 'nearest' })
      return row?.focus()
    }
    if (found.role) return roleRef.current?.focus()
    if (found.entities) {
      // The field opens on this render; focus its first tick box once it's there.
      return requestAnimationFrame(() =>
        document.querySelector<HTMLElement>('[data-access-field] [data-slot="checkbox"]')?.focus(),
      )
    }
    if (send.isPending) return
    const fits = next.left === null || next.sendable.length <= next.left
    if (!fits && only === undefined) return
    const rows = fits ? next.sendable : next.sendable.slice(0, only)
    send.mutate({ draft: current, rows, organizationId: me.organization?.id })
  }

  function cancel() {
    // Cancel discards on purpose; Esc and × keep what's typed for next time.
    inviteDraft.reset(limits, projectLimits)
    close()
  }

  return (
    <Sheet open={open} onOpenChange={(next) => !next && close()}>
      <SheetFrame
        title="Invite people"
        description={`They'll get an email to join ${me.organization?.name ?? 'your organization'}. Invitations last 7 days.`}
        height={height}
        onOpenAutoFocus={(event) => {
          // The cursor goes in the box on desktop only; phones keep the keyboard down.
          event.preventDefault()
          if (hasFinePointer()) emailRef.current?.focus()
          else (event.currentTarget as HTMLElement).focus()
        }}
        footer={
          <InviteFooter
            count={plan.sendable.length}
            total={draft.rows.length}
            error={draft.error}
            problems={plan.problems}
            placesMessage={placesMessage}
            left={plan.left}
            pending={send.isPending}
            onSend={() => submit()}
            onSendOnly={() => submit(plan.left ?? 0)}
            onCancel={cancel}
          />
        }
      >
        <form
          className="flex flex-col gap-5"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <div className="flex flex-col gap-2.5">
            <EmailBox inputRef={emailRef} error={errors.emails} onSubmit={() => submit()} />
            <InviteRows
              rows={draft.rows}
              roles={grantable ?? []}
              batchRoleId={draft.roleId}
              perRow={draft.perRow}
              over={plan.over}
              viewerEmail={me.user.email}
              resending={resend.variables?.email ?? null}
              onResendInstead={(row, id) => resend.mutate({ id, email: row.email })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <RoleField
              roles={grantable}
              value={draft.roleId}
              onChange={inviteDraft.setRole}
              error={errors.role}
              triggerRef={roleRef}
              label={draft.perRow ? 'Role for the rest' : 'Role'}
              joining
            />
            {draft.rows.length > 1 && (
              <button
                type="button"
                onClick={() => inviteDraft.setPerRow(!draft.perRow)}
                className="self-start rounded-sm font-semibold text-link text-xs underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:py-2"
              >
                {draft.perRow ? 'Same role for everyone' : 'Give people different roles'}
              </button>
            )}
          </div>
          <AccessLine
            value={draft.access}
            onChange={inviteDraft.setAccess}
            entities={entities.data?.items}
            limits={limits}
            projects={projects}
            projectNames={projectNames}
            error={errors.entities}
          />
          <OwnerApprovalField
            rows={plan.sendable}
            batchRoleId={draft.roleId}
            roles={grantable}
            reason={draft.reason}
            onReason={inviteDraft.setReason}
            error={draft.error}
          />
        </form>
      </SheetFrame>
    </Sheet>
  )
}
