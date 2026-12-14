// Which steps the script walks (design §2 "Progress and steps"): the server draws every step the
// company's form has; a company that needn't say where the money comes from has nothing on step
// 3 (occupation is an individual's), so that step leaves the sequence and the rest renumber.

export type StepFacts = { key: string; index: number }

export function stepSequence(
  steps: readonly StepFacts[],
  answers: { company: boolean; sourceOfFundsRequired: boolean },
): StepFacts[] {
  return steps.filter((s) => s.key !== 'funds' || !answers.company || answers.sourceOfFundsRequired)
}

/** "1.2 MB", "640 KB": the size beside a chosen file. */
export function fileSize(bytes: number): string {
  if (bytes >= 1_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1000))} KB`
}

/** "IMG_20261214_…_0042.jpg" kept to `max` characters by cutting the middle. */
export function middleTruncate(name: string, max = 28): string {
  if (name.length <= max) return name
  const keep = max - 1
  const head = Math.ceil(keep / 2)
  return `${name.slice(0, head)}…${name.slice(name.length - (keep - head))}`
}

/** Whole megabytes, rounded up, for "That file is 14 MB" (the server rounds the same way). */
export const wholeMb = (bytes: number): number => Math.ceil(bytes / (1024 * 1024))
