import { readItem, writeItem } from '@vento/ui/lib/storage'

/*
 * Decision 0030: the project filter is a view filter like the company switcher (decision 0014),
 * held in the address (`?project=`) and remembered per organization on this device. It never
 * grants access; the server intersects it with the viewer's scope.
 */

export const PROJECT_NOT_AVAILABLE = "That project isn't available. Showing all projects."

type Option = { id: string; name: string }

const key = (organizationId: string) => `vento-project:${organizationId}`

export function rememberedProject(organizationId: string): string | null {
  return readItem(key(organizationId))
}

export function rememberProject(organizationId: string, projectId: string | null): void {
  writeItem(key(organizationId), projectId)
}

/**
 * Which project the page shows, from the options the server returned (already in scope). The
 * same answer for unknown, archived and out-of-scope ids, so a link never reveals which exist.
 */
export function resolveProject<T extends Option>(
  requested: string | undefined,
  options: readonly T[],
): { project: T | null; invalid: boolean } {
  if (!requested) return { project: null, invalid: false }
  const found = options.find((p) => p.id === requested)
  return found ? { project: found, invalid: false } : { project: null, invalid: true }
}
