import type { ParcelCandidate } from '@vento/shared'

/*
 * The notes a parcel carries when linked to a project (spec question 6): it links anyway, the
 * notes say what to know. Shared by New project's picker and the Link parcel sheet.
 */
export function candidateNotes(c: ParcelCandidate, projectCompany: string | null): string[] {
  const notes: string[] = []
  if (c.otherCompany && projectCompany) {
    notes.push(`Held by ${c.entityName}, not ${projectCompany}.`)
  } else if (c.otherCompany) {
    notes.push(`Held by ${c.entityName}.`)
  }
  if (c.notAcquired) notes.push("Isn't acquired yet.")
  if (c.blocked) notes.push('Encumbered · blocks new sales')
  else if (c.encumbered) notes.push("Encumbered · sales aren't blocked")
  for (const p of c.linkedTo) notes.push(`Already on ${p.name}`)
  return notes
}
