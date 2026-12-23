import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RescheduleCompare } from './reschedule-compare'

const refusal = vi.hoisted(() => ({ code: 'FORBIDDEN' as 'FORBIDDEN' | 'NOT_FOUND' }))
vi.mock('@/lib/orpc', () => ({
  orpc: {
    sales: {
      reschedules: {
        requestView: {
          queryOptions: ({ input }: { input: unknown }) => ({
            queryKey: ['requestView', input],
            queryFn: () => Promise.reject(new ORPCError(refusal.code)),
            retry: false,
          }),
        },
      },
    },
  },
}))

function show() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <RescheduleCompare requestId="01900000-0000-7000-8000-0000000000c1" />
    </QueryClientProvider>,
  )
}

describe('RescheduleCompare for someone who may not read the schedules', () => {
  it.each(['FORBIDDEN', 'NOT_FOUND'] as const)(
    'shows nothing on %s, and no Try again that could never work',
    async (code) => {
      refusal.code = code
      show()
      await vi.waitFor(() => expect(document.querySelector('[data-slot="skeleton"]')).toBeNull())
      expect(screen.queryByRole('alert')).toBeNull()
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    },
  )
})
