import { describe, expect, it, vi } from 'vitest'
import { sessionExpiry } from './session-expiry'

const USER = '01938000-0000-7000-8000-0000000000a1'
const answer = (body: unknown, status = 200) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }))

describe('session expiry', () => {
  it("reads when this person's session ends", async () => {
    const read = answer({ session: { expiresAt: '2026-12-07T08:00:00.000Z' }, user: { id: USER } })
    expect(await sessionExpiry(USER, read)).toBe('2026-12-07T08:00:00.000Z')
    expect(read).toHaveBeenCalledWith('/api/auth/get-session', expect.anything())
  })

  it("tells nothing for someone else's session, no session or a refusal", async () => {
    const other = { session: { expiresAt: '2026-12-07T08:00:00.000Z' }, user: { id: 'x' } }
    expect(await sessionExpiry(USER, answer(other))).toBeNull()
    expect(await sessionExpiry(USER, answer(null))).toBeNull()
    expect(await sessionExpiry(USER, answer({}, 401))).toBeNull()
    expect(
      await sessionExpiry(USER, answer({ session: { expiresAt: 'soon' }, user: { id: USER } })),
    ).toBeNull()
  })
})
