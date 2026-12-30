import { z } from 'zod'
import { entityRef } from '../access/schema'
import { roleRef } from '../account/schema'
import { pendingApproval } from '../approvals/outcome'
import { id, paginated, paginationInput } from '../common/schemas'

const datetime = z.iso.datetime()

/** The Team page's chips: everyone (members and open invitations), invited only, removed. */
export const teamShow = z.enum(['everyone', 'invited', 'removed'])
export type TeamShow = z.infer<typeof teamShow>

export const listTeamInput = paginationInput
  .extend({
    /** Name or email, matched anywhere. */
    q: z.string().trim().max(100).optional(),
    /** A role from another organization simply matches nobody (it's a filter, not a lookup). */
    roleId: id.optional(),
    show: teamShow.default('everyone'),
    /**
     * The location switcher (decision 0014): people who can work in this entity (all-entities
     * access or a limit including it; owners always). Outside the viewer's limits, or unknown:
     * an empty list. Chip counts follow it too.
     */
    entityId: id.optional(),
    pageSize: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict()
export type ListTeamInput = z.input<typeof listTeamInput>

/**
 * Which entities or projects a person or invitation can see, as far as the viewer may know: a
 * viewer limited to some entities (or projects) gets only the names inside their own access,
 * plus how many others there are ("and 1 other"). `projects`: limited to chosen projects
 * (decision 0030); elsewhere in Vento that means those projects' companies.
 */
export const entityAccess = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({
    kind: z.literal('some'),
    entities: z.array(entityRef),
    hiddenCount: z.number().int().min(0),
  }),
  z.object({
    kind: z.literal('projects'),
    projects: z.array(entityRef),
    hiddenCount: z.number().int().min(0),
  }),
])
export type EntityAccess = z.infer<typeof entityAccess>

/**
 * Derived from the person, not stored: `on` · `reset_pending` (an owner or admin reset it and
 * they haven't set a new password yet) · `setup_required` (the role or the organization's
 * "Require two-step for everyone" needs it, or after a reset) · `off`.
 */
export const twoStepState = z.enum(['on', 'off', 'setup_required', 'reset_pending'])
export type TwoStepState = z.infer<typeof twoStepState>

/**
 * Whether the invitation email arrived, separate from its status. `queued` and `sent` show no
 * badge; `failed`, `bounced` and `complained` show "Email not delivered". A `queued` row older
 * than 10 minutes is reported as `failed` (the send never happened).
 */
export const invitationDelivery = z.enum(['queued', 'sent', 'failed', 'bounced', 'complained'])
export type InvitationDelivery = z.infer<typeof invitationDelivery>

/** Why a row has no actions for this viewer, with the one line the sheet shows. */
export const readOnlyReason = z.enum([
  'self',
  'owner',
  /** Can see companies the viewer can't. */
  'wider_access',
  /** Their role can do things the viewer's can't (the permission ceiling). */
  'wider_permissions',
])
export type ReadOnlyReason = z.infer<typeof readOnlyReason>
export const readOnly = z.object({ reason: readOnlyReason, message: z.string() }).nullable()
export type ReadOnly = z.infer<typeof readOnly>

export const teamMemberRow = z.object({
  kind: z.literal('member'),
  id,
  userId: id,
  name: z.string(),
  email: z.string(),
  isYou: z.boolean(),
  role: roleRef,
  access: entityAccess,
  twoStep: twoStepState,
  /** Their passkeys (every organization: passkeys belong to the person). "2 passkeys". */
  passkeyCount: z.number().int().min(0),
  joinedAt: datetime,
  /** Updated at most hourly; shown by day. */
  lastActiveAt: datetime.nullable(),
  /** Computed on the server from the viewer's permissions and the manage rules. */
  can: z.object({
    changeAccess: z.boolean(),
    /** Only when two-step is on or they have a passkey. */
    resetTwoStep: z.boolean(),
    remove: z.boolean(),
  }),
  readOnly,
  /** Making them an owner waits for approval ("Owner · waiting for approval"); null if not. */
  pendingApproval: pendingApproval.nullable().optional(),
})
export type TeamMemberRow = z.infer<typeof teamMemberRow>

export const teamInvitationRow = z.object({
  kind: z.literal('invitation'),
  id,
  email: z.string(),
  role: roleRef,
  access: entityAccess,
  /** `expired`: still open, past its expiry; Resend brings it back. */
  status: z.enum(['pending', 'expired']),
  invitedByName: z.string(),
  lastSentAt: datetime,
  expiresAt: datetime,
  delivery: invitationDelivery,
  deliveryChangedAt: datetime.nullable(),
  can: z.object({ resend: z.boolean(), withdraw: z.boolean() }),
  readOnly,
})
export type TeamInvitationRow = z.infer<typeof teamInvitationRow>

export const teamRemovedRow = z.object({
  kind: z.literal('removed'),
  /** The removed membership. */
  id,
  userId: id,
  name: z.string(),
  email: z.string(),
  /** The role they had, for "Invite again". */
  role: roleRef,
  removedAt: datetime,
  /** null for removals recorded before this was kept. */
  removedByName: z.string().nullable(),
})
export type TeamRemovedRow = z.infer<typeof teamRemovedRow>

export const teamRow = z.discriminatedUnion('kind', [
  teamMemberRow,
  teamInvitationRow,
  teamRemovedRow,
])
export type TeamRow = z.infer<typeof teamRow>

export const listTeamOutput = paginated(teamRow).extend({
  /** For the context line and the chips: the whole organization, or the chosen entity only. */
  counts: z.object({
    members: z.number().int().min(0),
    /** Open invitations, expired ones included (they're listed until resent or withdrawn). */
    invited: z.number().int().min(0),
    removed: z.number().int().min(0),
  }),
})
export type ListTeamOutput = z.infer<typeof listTeamOutput>

/** Setup checklist items, in display order. Later bricks append theirs. */
export const checklistItemKey = z.enum([
  'organization',
  'first_entity',
  /** "Add your other companies (SPVs)": owners and admins with all-companies access only. */
  'other_companies',
  'two_step',
  'invite_team',
  /** "Create your first project": owners and admins who can create projects, with Projects. */
  'first_project',
  /**
   * "Add units to {project}" (Sales slice 1): viewers who can add units, with Sales, once a
   * project exists in their scope.
   */
  'first_units',
  /**
   * "Start your books for {company}" (Finance slice 3): Accounting edit at company level, with
   * Accounting, while a company in scope hasn't started its books.
   */
  'start_books',
  /**
   * "Connect Paystack for {company}" (Finance slice 11): Finance edit, with Paystack, while a
   * company in scope with an open naira sale has no live connection.
   */
  'connect_paystack',
])
export type ChecklistItemKey = z.infer<typeof checklistItemKey>

export const checklistItem = z.object({
  key: checklistItemKey,
  done: z.boolean(),
  /** What made it done: "Vento Homes Ltd", "On for you", "3 people invited"… null while open. */
  detail: z.string().nullable(),
  /** The project the item is about ("Add units to Victoria Gardens Phase 2"), when it has one. */
  project: z.object({ id, name: z.string() }).optional(),
  /** The company the item is about ("Start your books for Victoria Gardens Dev. Ltd"). */
  entity: z.object({ id, name: z.string() }).optional(),
})
export type ChecklistItem = z.infer<typeof checklistItem>

export const checklist = z.object({
  /** Draw the card on Home: not hidden, and not all done since before today (Lagos). */
  shown: z.boolean(),
  /** Hidden by this person; ⌘K "Show setup checklist" is offered. */
  hidden: z.boolean(),
  items: z.array(checklistItem),
  allDone: z.boolean(),
})
export type Checklist = z.infer<typeof checklist>
