import { AUTH_BASE_PATH } from '@vento/shared'

// The session's expiry for the offline-start snapshot (decision 0031). `me` doesn't carry it;
// Better Auth's own session read does. Called only when the snapshot is saved, online.

const TIMEOUT_MS = 8000

type Read = (url: string, init: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

/** When this person's session ends (ISO), or null if it can't be told. */
export async function sessionExpiry(userId: string, read: Read = fetch): Promise<string | null> {
  const response = await read(`${AUTH_BASE_PATH}/get-session`, {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) return null
  const body: unknown = await response.json()
  if (!isRecord(body) || !isRecord(body.session) || !isRecord(body.user)) return null
  const { expiresAt } = body.session
  if (body.user.id !== userId || typeof expiresAt !== 'string') return null
  return Number.isNaN(Date.parse(expiresAt)) ? null : new Date(expiresAt).toISOString()
}
