import type { PermissionModule } from '@vento/shared'
import { navItemForModule } from './nav'

/*
 * Under Home's numbers: "Numbers appear as Finance and Sales go live." Its own small chunk, so
 * Home's first load carries only the test of whether there is a note (slice 4 plan §8, trim 3).
 */

/**
 * "Numbers appear as Finance and Sales go live."; "More numbers appear as …" once some tiles are
 * live; null when nothing waits.
 */
export function kpiNote(names: readonly string[], someLive = false): string | null {
  if (names.length === 0) return null
  const list =
    names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `${someLive ? 'More numbers' : 'Numbers'} appear as ${list} ${names.length === 1 ? 'goes' : 'go'} live.`
}

export function KpiNote({
  modules,
  someLive = false,
}: {
  modules: readonly PermissionModule[]
  someLive?: boolean
}) {
  const names = [...new Set(modules.map((m) => navItemForModule(m)?.label ?? m))]
  return <p className="text-muted-foreground text-xs">{kpiNote(names, someLive)}</p>
}
