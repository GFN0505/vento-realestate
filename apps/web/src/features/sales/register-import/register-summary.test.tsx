import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { jobFixture } from './register.fixture'
import { registerImportsQuery } from './register-queries'
import { RegisterSummary } from './register-summary'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))

holdNetwork()

const PROJECT = { id: '0193b3a4-6c1e-7d2f-9a8b-000000000001', name: 'Parkview Residences' }

function renderSummary(summary: Partial<NonNullable<ReturnType<typeof jobFixture>['summary']>>) {
  const job = jobFixture()
  const withCounts = { ...job, summary: { ...(job.summary ?? ({} as never)), ...summary } }
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(registerImportsQuery(PROJECT.id).queryKey, {
    items: [withCounts],
    page: 1,
    pageSize: 20,
    total: 1,
  })
  render(
    <QueryClientProvider client={queryClient}>
      <RegisterSummary project={PROJECT} jobId={job.id} onContinue={() => {}} />
    </QueryClientProvider>,
  )
}

describe('the import summary', () => {
  it('says how many sales were allocated before Vento Real Estate', () => {
    renderSummary({ allocated: 3 })
    expect(screen.getByText('3 allocated before Vento Real Estate, with no letter.')).toBeVisible()
  })

  it('says nothing about allocation when none was imported', () => {
    renderSummary({ allocated: 0 })
    expect(screen.queryByText(/allocated before Vento Real Estate/)).toBeNull()
  })
})
