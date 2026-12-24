import { readItem, writeItem } from '@vento/ui/lib/storage'

// The form's memory on this device (spec: "area, default last used"): the last project, and the
// last area per project. Per person; sign-out removes every `vento:diary:` key.

const projectKey = (userId: string) => `vento:diary:project:${userId}`
const areaKey = (userId: string, projectId: string) => `vento:diary:area:${userId}:${projectId}`

export function lastProject(userId: string): string | null {
  return readItem(projectKey(userId))
}

/** '' = Site-wide; null = nothing remembered. */
export function lastArea(userId: string, projectId: string): string | null {
  return readItem(areaKey(userId, projectId))
}

export function rememberChoice(userId: string, projectId: string, areaId: string) {
  writeItem(projectKey(userId), projectId)
  writeItem(areaKey(userId, projectId), areaId)
}
