// A short, stable fingerprint of a text (two 32-bit FNV-1a hashes, 16 hex characters), for
// optimistic checks that compare what a person saw with what the server works out again. Not a
// security hash: a collision only means a stale screen isn't noticed, and the server always posts
// its own figures. No dependencies, so the browser and the server get the same answer.

const PRIME = 0x01000193

function fnv1a(text: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, PRIME) >>> 0
  }
  return h >>> 0
}

/** "9f2c41d07a3be815" for any text; the same text always gives the same 16 characters. */
export function textDigest(text: string): string {
  const a = fnv1a(text, 0x811c9dc5).toString(16).padStart(8, '0')
  const b = fnv1a(text, 0x01b3a5c7).toString(16).padStart(8, '0')
  return `${a}${b}`
}
