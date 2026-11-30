import { foreignKey, index, pgTable, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { id, timestamps } from '../columns'
import { invitations, members } from './access'
import { projects } from './projects'

// Project access limits (decision 0030), stored like entity limits. Their own file because
// projects.ts already imports access.ts. Read only through access/effective-limits.ts; written
// only by access/limit-writes.ts (kept rows stay, others are replaced). 0031 keeps an archived
// project out at insert and the parent columns fixed.

export const memberProjectLimits = pgTable(
  'member_project_limits',
  {
    id: id(),
    organizationId: uuid().notNull(),
    memberId: uuid().notNull(),
    projectId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('member_project_limits_unique').on(t.memberId, t.projectId),
    index('member_project_limits_org_project_idx').on(t.organizationId, t.projectId),
    foreignKey({
      name: 'member_project_limits_member_fk',
      columns: [t.organizationId, t.memberId],
      foreignColumns: [members.organizationId, members.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'member_project_limits_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete('restrict'),
  ],
)

export const invitationProjectLimits = pgTable(
  'invitation_project_limits',
  {
    id: id(),
    organizationId: uuid().notNull(),
    invitationId: uuid().notNull(),
    projectId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('invitation_project_limits_unique').on(t.invitationId, t.projectId),
    index('invitation_project_limits_org_project_idx').on(t.organizationId, t.projectId),
    foreignKey({
      name: 'invitation_project_limits_invitation_fk',
      columns: [t.organizationId, t.invitationId],
      foreignColumns: [invitations.organizationId, invitations.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'invitation_project_limits_project_fk',
      columns: [t.organizationId, t.projectId],
      foreignColumns: [projects.organizationId, projects.id],
    }).onDelete('restrict'),
  ],
)
