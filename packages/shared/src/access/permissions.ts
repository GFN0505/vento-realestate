import { z } from 'zod'

/** Modules a permission applies to. Removing a value later needs a planned migration. */
export const PERMISSION_MODULES = [
  'land',
  'projects',
  'sales',
  'finance',
  'accounting',
  'facility',
  'hr',
  'compliance',
  'documents',
  'analytics',
  // Decision 0070: Ask (and later AI features) as a permission module whose only action is View.
  'ai',
  'settings',
] as const
export const permissionModule = z.enum(PERMISSION_MODULES)
export type PermissionModule = z.infer<typeof permissionModule>

export const PERMISSION_ACTIONS = ['view', 'create', 'edit', 'delete', 'export', 'approve'] as const
export const permissionAction = z.enum(PERMISSION_ACTIONS)
export type PermissionAction = z.infer<typeof permissionAction>

export const MODULE_LABELS: Record<PermissionModule, string> = {
  land: 'Land & title',
  projects: 'Projects & construction',
  sales: 'Sales & CRM',
  finance: 'Finance',
  accounting: 'Accounting',
  facility: 'Facility & estate',
  hr: 'HR & payroll',
  compliance: 'Compliance',
  documents: 'Documents & contracts',
  analytics: 'Executive analytics',
  ai: 'AI',
  settings: 'Settings',
}

/**
 * Modules that offer fewer than every action (decision 0070). AI only has View, shown as
 * "Ask"; any other action in it is refused by the role page and the server. Missing = all.
 */
export const MODULE_ACTIONS: Partial<Record<PermissionModule, readonly PermissionAction[]>> = {
  ai: ['view'],
}

/** Refusal copy for an action a module doesn't offer. */
export const MODULE_ACTION_MESSAGES: Partial<Record<PermissionModule, string>> = {
  ai: 'AI only has Ask.',
}

/** The actions a module offers, in grid order. */
export function actionsOfModule(module: PermissionModule): readonly PermissionAction[] {
  return MODULE_ACTIONS[module] ?? PERMISSION_ACTIONS
}

/** Modules in `set` holding an action they don't offer (empty when the set is valid). */
export function modulesWithUnofferedActions(set: Partial<PermissionSet>): PermissionModule[] {
  return PERMISSION_MODULES.filter((m) =>
    (set[m] ?? []).some((a) => !actionsOfModule(m).includes(a)),
  )
}

/** Levels used in the role table. "+ approve" is `view` plus `approve`. */
export const PERMISSION_LEVELS = {
  full: ['view', 'create', 'edit', 'delete', 'export', 'approve'],
  edit: ['view', 'create', 'edit', 'export'],
  view: ['view'],
  viewApprove: ['view', 'approve'],
  none: [],
} as const satisfies Record<string, readonly PermissionAction[]>
export type PermissionLevel = keyof typeof PERMISSION_LEVELS

/** Every module with the actions allowed in it (empty array = no access). */
export const permissionSet = z.record(permissionModule, z.array(permissionAction))
export type PermissionSet = z.infer<typeof permissionSet>

/**
 * A permission set read back from storage (an approval request's payload): a module added since
 * it was written (Accounting, decision 0060) reads as no access, so a request made before that
 * release still approves. New input stays strict (`permissionSet`).
 */
export const storedPermissionSet = z.preprocess(
  (value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? { ...Object.fromEntries(PERMISSION_MODULES.map((m) => [m, []])), ...value }
      : value,
  permissionSet,
)

export function hasPermission(
  permissions: PermissionSet,
  module: PermissionModule,
  action: PermissionAction,
): boolean {
  return permissions[module].includes(action)
}

/** Modules a role can approve in, e.g. for "Can approve: Sales & CRM, Finance". */
export function approvableModules(permissions: PermissionSet): PermissionModule[] {
  return PERMISSION_MODULES.filter((m) => permissions[m].includes('approve'))
}

/** An empty set: every module, no actions. */
export function emptyPermissionSet(): PermissionSet {
  return Object.fromEntries(PERMISSION_MODULES.map((m) => [m, []])) as unknown as PermissionSet
}
