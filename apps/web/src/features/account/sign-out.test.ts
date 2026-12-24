import { QueryClient } from '@tanstack/react-query'
import { authClient } from '@vento/ui/account/auth-client'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetOfflineStart } from '@/features/site-diary/setup/setup-cache'
import { orpc } from '@/lib/orpc'
import { signOut } from './sign-out'

vi.mock('@vento/ui/account/auth-client', () => ({ authClient: { signOut: vi.fn() } }))
vi.mock('@/features/site-diary/setup/setup-cache', () => ({ forgetOfflineStart: vi.fn() }))

beforeEach(() => {
  vi.mocked(authClient.signOut).mockReset()
  vi.mocked(forgetOfflineStart).mockReset().mockResolvedValue(undefined)
})

describe('sign-out', () => {
  it("deletes the diary's offline start, even when me isn't cached", async () => {
    vi.mocked(authClient.signOut).mockResolvedValue({ data: { success: true }, error: null })
    await signOut(new QueryClient())
    expect(forgetOfflineStart).toHaveBeenCalledTimes(1)
  })

  it('deletes it even when the sign-out request fails', async () => {
    vi.mocked(authClient.signOut).mockRejectedValue(new TypeError('Failed to fetch'))
    const queryClient = new QueryClient()
    queryClient.setQueryData(orpc.account.me.queryKey(), testMe('project_manager'))
    await expect(signOut(queryClient)).rejects.toThrow('Failed to fetch')
    expect(forgetOfflineStart).toHaveBeenCalledTimes(1)
  })
})
