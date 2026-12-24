import { ORPCError } from '@orpc/client'
import { QueryClient } from '@tanstack/react-query'
import type { ParsedLocation } from '@tanstack/react-router'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { isStaff, requireStaff, staffMeQuery } from './staff-session'

vi.mock('./sign-out', () => ({ signOut: vi.fn(async () => {}) }))

const staff = (nextStep: Me['nextStep'] = 'console'): Me => ({
  ...testMe('viewer'),
  organization: null,
  member: null,
  nextStep,
  console: { twoStepOn: nextStep === 'console' },
})
const at = { href: '/releases?filter=beta' } as ParsedLocation

/** A query client whose `me` is already this answer (or whose fetch of it fails so). */
function withMe(me: Me | Error) {
  const queryClient = new QueryClient()
  if (me instanceof Error) vi.spyOn(queryClient, 'ensureQueryData').mockRejectedValue(me)
  else queryClient.setQueryData(staffMeQuery().queryKey, me)
  return queryClient
}

const redirectOf = (error: unknown) =>
  (error as { options: { to: string; search?: object } }).options

describe('the console guard', () => {
  it('lets an active super-admin in', async () => {
    await expect(requireStaff(withMe(staff()), at)).resolves.toMatchObject({ nextStep: 'console' })
  })

  it('sends a signed-out visitor to sign-in, and back here after', async () => {
    const error = await requireStaff(withMe(new ORPCError('UNAUTHORIZED')), at).catch((e) => e)
    expect(redirectOf(error)).toMatchObject({ to: '/sign-in', search: { redirect: at.href } })
  })

  it('sends staff without two-step to its setup first', async () => {
    const error = await requireStaff(withMe(staff('two_step_setup')), at).catch((e) => e)
    expect(redirectOf(error)).toMatchObject({ to: '/two-step/setup' })
  })

  it('signs a customer session out and names the customer address', async () => {
    const error = await requireStaff(withMe(testMe('owner')), at).catch((e) => e)
    expect(redirectOf(error)).toMatchObject({ to: '/sign-in', search: { elsewhere: 'customer' } })
  })

  it('counts a staff account still setting two-step up as staff', () => {
    const joining: Me = {
      ...staff('two_step_setup'),
      console: null,
      twoStepRequiredBy: { reason: 'super_admin', organizationName: '', roleName: null },
    }
    expect(isStaff(joining)).toBe(true)
    expect(isStaff(testMe('owner'))).toBe(false)
  })
})
