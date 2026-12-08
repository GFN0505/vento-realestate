// The key-encryption keys (decision 0041): `PII_KEKS` is "k2:<base64>,k1:<base64>", the first
// one current. Parsed here without the database, so env.ts can refuse a bad value at startup.
// No message ever contains key material.

export type Kek = { id: string; key: Buffer }

/** The current KEK and every one still listed (older ones unwrap keys not yet rewrapped). */
export type Keyring = { current: Kek; all: ReadonlyMap<string, Buffer> }

export const KEK_ID_PATTERN = /^k[0-9]{1,4}$/
export const KEK_BYTES = 32

/**
 * Outside production, with no PII_KEKS set, this fixed placeholder is used (the LOCAL_S3
 * pattern). It protects nothing: production refuses to start with it (env.ts).
 */
export const LOCAL_PII_KEKS = 'k1:dmVudG8tbG9jYWwtcGlpLWtlay1wbGFjZWhvbGRlciE='

export class KeyringError extends Error {}

/** Parses PII_KEKS; throws KeyringError describing the problem, never the key. */
export function parseKeks(raw: string): Keyring {
  const entries = raw
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean)
  if (entries.length === 0) throw new KeyringError('PII_KEKS has no keys')
  const all = new Map<string, Buffer>()
  for (const [i, entry] of entries.entries()) {
    const colon = entry.indexOf(':')
    const id = colon < 0 ? '' : entry.slice(0, colon)
    if (!KEK_ID_PATTERN.test(id)) {
      throw new KeyringError(`PII_KEKS key ${i + 1}: start it with an id like k1: or k2:`)
    }
    const b64 = entry.slice(colon + 1)
    const key = Buffer.from(b64, 'base64')
    if (key.length !== KEK_BYTES || key.toString('base64') !== b64) {
      throw new KeyringError(
        `PII_KEKS key ${id}: use 32 random bytes in base64 (openssl rand -base64 32)`,
      )
    }
    if (all.has(id)) throw new KeyringError(`PII_KEKS lists ${id} twice`)
    all.set(id, key)
  }
  const [firstId = ''] = all.keys()
  const current = all.get(firstId)
  if (!current) throw new KeyringError('PII_KEKS has no keys')
  return { current: { id: firstId, key: current }, all }
}

/** Startup problems for env.ts, in its "KEY: message" shape. */
export function kekProblems(raw: string | undefined, production: boolean): string[] {
  if (!raw) return production ? ['PII_KEKS: Required (openssl rand -base64 32)'] : []
  try {
    const ring = parseKeks(raw)
    const placeholder = parseKeks(LOCAL_PII_KEKS).current.key
    if (production && [...ring.all.values()].some((k) => k.equals(placeholder))) {
      return ['PII_KEKS: Use your own key, not the local placeholder']
    }
    return []
  } catch (error) {
    return [error instanceof KeyringError ? error.message : 'PII_KEKS: could not be read']
  }
}
