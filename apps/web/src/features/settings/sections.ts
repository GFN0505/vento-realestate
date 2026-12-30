import type { NavAccess } from '@/features/shell/nav'
import { can } from '@/lib/permissions'

/*
 * The settings sections, in the order they appear (spec "Settings layout"). Only sections that
 * are built go here, and each says who can view it, so the sub-navigation, the phone list, the
 * `/settings` redirect and ⌘K never show a section someone can't open (decision 12). My security
 * (3d) is personal: everyone can open it, so it's last, after a divider, and it's where `/settings`
 * lands for people without settings access.
 */

export type SettingsPath =
  | '/settings/organization'
  | '/settings/companies'
  | '/settings/branding'
  | '/settings/team'
  | '/settings/roles'
  | '/settings/approval-rules'
  | '/settings/audit-log'
  | '/settings/sales'
  | '/settings/application-form'
  | '/settings/payment-plans'
  | '/settings/integrations'
  | '/settings/security'

export type SettingsKey =
  | 'organization'
  | 'companies'
  | 'branding'
  | 'team'
  | 'roles'
  | 'approval-rules'
  | 'audit-log'
  | 'sales'
  | 'application-form'
  | 'payment-plans'
  | 'integrations'
  | 'security'

type SectionAccess = Pick<NavAccess, 'permissions' | 'allEntities' | 'projectLimited'> &
  Partial<Pick<NavAccess, 'features'>>

export type SettingsSection = {
  key: SettingsKey
  label: string
  /** The organization's sections, then the person's own (drawn after a divider). */
  group: 'organization' | 'personal'
  to: SettingsPath
  can: (access: SectionAccess) => boolean
}

const canViewSettings = (access: SectionAccess) => can(access.permissions, 'settings', 'view')

/**
 * The audit log shows sign-ins and changes across companies: Settings edit and every company
 * (spec open question 1). The server refuses anyone else.
 */
export const canSeeAuditLog = (access: SectionAccess) =>
  can(access.permissions, 'settings', 'edit') && access.allEntities === true

export const SETTINGS_SECTIONS: readonly SettingsSection[] = [
  {
    key: 'organization',
    label: 'Organization',
    group: 'organization',
    to: '/settings/organization',
    can: canViewSettings,
  },
  {
    key: 'companies',
    label: 'Companies',
    group: 'organization',
    to: '/settings/companies',
    can: canViewSettings,
  },
  {
    // Sales slice 3: how letters, price sheets and forms look to buyers. Platform (no flag);
    // everyone with Settings view reads it, owners and admins with every company change it.
    key: 'branding',
    label: 'Branding',
    group: 'organization',
    to: '/settings/branding',
    can: canViewSettings,
  },
  {
    key: 'team',
    label: 'Team',
    group: 'organization',
    to: '/settings/team',
    can: canViewSettings,
  },
  {
    key: 'roles',
    label: 'Roles & permissions',
    group: 'organization',
    to: '/settings/roles',
    can: canViewSettings,
  },
  {
    key: 'approval-rules',
    label: 'Approval rules',
    group: 'organization',
    to: '/settings/approval-rules',
    // Owners edit; everyone else with Settings view reads (spec open question 1).
    can: canViewSettings,
  },
  {
    // Finance slice 11: each company's Paystack card. Finance view with `finance.paystack`, without
    // Settings (as Payment plans); company-level, so not for a member limited to projects.
    key: 'integrations',
    label: 'Integrations',
    group: 'organization',
    to: '/settings/integrations',
    can: (a) =>
      a.features?.has('finance.paystack') === true &&
      a.projectLimited !== true &&
      can(a.permissions, 'finance', 'view'),
  },
  {
    key: 'audit-log',
    label: 'Audit log',
    group: 'organization',
    to: '/settings/audit-log',
    can: canSeeAuditLog,
  },
  {
    // Sales slice 1: the discount limit. An organization section like the others: Settings view
    // and Sales view (people without Settings never see a settings page, decision 12); owners
    // and admins with every company change it. The route's guard checks the same two.
    key: 'sales',
    label: 'Sales',
    group: 'organization',
    to: '/settings/sales',
    can: (access) =>
      access.features?.has('sales') === true &&
      canViewSettings(access) &&
      can(access.permissions, 'sales', 'view'),
  },
  {
    // Sales slice 4: each company's buyer application form. Its own flag, and Sales view only:
    // the Sales role has no Settings access but keeps the form with Documents edit (plan §8).
    // The route's guard checks the same two.
    key: 'application-form',
    label: 'Application form',
    group: 'organization',
    to: '/settings/application-form',
    can: (access) =>
      access.features?.has('sales.applications') === true &&
      can(access.permissions, 'sales', 'view'),
  },
  {
    // Payments slice 1: the plans a sale picks from. Read with Sales view, changed by owners and
    // admins with every company; rides the `sales` flag like the section above. Payments slice 4
    // adds its Automatic reminders switch, so Finance view (with `finance`) opens it without
    // Settings, as Sales keeps the application form. The route's guard checks the same.
    key: 'payment-plans',
    label: 'Payment plans',
    group: 'organization',
    to: '/settings/payment-plans',
    can: (access) =>
      access.features?.has('sales') === true &&
      (canViewSettings(access) ||
        (access.features.has('finance') && can(access.permissions, 'finance', 'view'))) &&
      can(access.permissions, 'sales', 'view'),
  },
  {
    key: 'security',
    label: 'My security',
    group: 'personal',
    to: '/settings/security',
    // Personal: no permission needed, also while previewing a role (spec).
    can: () => true,
  },
]

export function visibleSections(access: SectionAccess): SettingsSection[] {
  return SETTINGS_SECTIONS.filter((section) => section.can(access))
}

/**
 * A menu with one entry is clutter: the sub-navigation (and the phone list) appear only once a
 * member can open two or more sections.
 */
export function showsSettingsNav(sections: readonly SettingsSection[]): boolean {
  return sections.length >= 2
}

/** Where `/settings` goes: the phone list when there's a choice to make, else the first section. */
export function settingsLanding(
  sections: readonly SettingsSection[],
  phone: boolean,
): SettingsPath | 'list' | null {
  const first = sections[0]
  if (!first) return null
  return phone && showsSettingsNav(sections) ? 'list' : first.to
}
