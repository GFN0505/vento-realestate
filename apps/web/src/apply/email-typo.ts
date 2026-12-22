// Design §2 step 1: "Did you mean name@gmail.com?" under Email, for the domains people mistype
// most. Only a suggestion: the person picks it with a button, nothing changes on its own.

const COMMON = ['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'ymail.com']

/** Edits (insert, delete, change, swap two neighbours) to turn a into b, stopping past 2. */
function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  )
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const row = d[i] as number[]
      const up = d[i - 1] as number[]
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      row[j] = Math.min((up[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (up[j - 1] ?? 0) + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j] ?? 0, ((d[i - 2] as number[])[j - 2] ?? 0) + 1)
      }
    }
  }
  return (d[a.length] as number[])[b.length] ?? 3
}

/** The common domain this address probably meant, or null ("gmial.com" → "gmail.com"). */
export function emailDomainSuggestion(email: string): string | null {
  const at = email.trim().lastIndexOf('@')
  if (at < 1) return null
  const domain = email
    .trim()
    .slice(at + 1)
    .toLowerCase()
  if (domain === '' || COMMON.includes(domain)) return null
  let best: string | null = null
  let bestDistance = 3
  for (const known of COMMON) {
    const n = distance(domain, known)
    if (n < bestDistance) {
      best = known
      bestDistance = n
    }
  }
  return best
}

/** The address with its domain swapped for the suggestion. */
export function withDomain(email: string, domain: string): string {
  const trimmed = email.trim()
  return `${trimmed.slice(0, trimmed.lastIndexOf('@') + 1)}${domain}`
}
