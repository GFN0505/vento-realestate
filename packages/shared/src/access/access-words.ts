/**
 * "Only Victoria Gardens Phase 2", "Only A and B", "Only A, B and C": a project limit in words,
 * the same in emails, audit history and on screen. Names keep the order they're given.
 */
export function projectAccessText(names: readonly string[]): string {
  if (names.length === 0) return 'No projects'
  if (names.length === 1) return `Only ${names[0]}`
  return `Only ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}
