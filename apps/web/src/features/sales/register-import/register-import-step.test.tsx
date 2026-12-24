import { ORPCError } from '@orpc/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { resetConnectionForTests } from '@vento/ui/lib/connection'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { countsFixture } from './register.fixture'
import { RegisterImportStep } from './register-import-step'
import { registerCountsQuery, registerImportsKey } from './register-queries'

const imports = vi.hoisted(() => ({ commit: vi.fn(), check: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { registerImport: imports } },
}))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  resetConnectionForTests(true)
})
afterEach(() => resetConnectionForTests(true))

const JOB = '0193b3a4-6c1e-7d2f-9a8b-123456789abc'

function renderStep(counts = countsFixture()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  queryClient.setQueryData(registerCountsQuery(JOB).queryKey, counts)
  const onImported = vi.fn()
  const onRecheck = vi.fn()
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
  render(
    <QueryClientProvider client={queryClient}>
      <RegisterImportStep
        projectName="Parkview Residences"
        jobId={JOB}
        onCommitting={() => {}}
        onImported={onImported}
        onBack={() => {}}
        onRecheck={onRecheck}
      />
    </QueryClientProvider>,
  )
  return { onImported, onRecheck, invalidate }
}

describe('the Import step', () => {
  it('says what will be added and that nobody is messaged, then imports', async () => {
    imports.commit.mockResolvedValue({})
    const { onImported } = renderStep()
    expect(
      screen.getByRole('heading', { name: 'Ready to import 11 rows into Parkview Residences' }),
    ).toBeVisible()
    expect(screen.getByText('₦320,000,000.00')).toBeVisible()
    expect(screen.getByText(/Buyers won't be messaged/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Import 11 rows' }))
    expect(imports.commit).toHaveBeenCalledWith({ jobId: JOB })
    expect(onImported).toHaveBeenCalled()
    expect(toasts.success).toHaveBeenCalledWith('Sales register imported · 11 rows')
  })

  it('counts the sales allocated before Vento Real Estate under Sales', () => {
    renderStep(countsFixture({ allocated: 2 }))
    expect(screen.getByText('2 allocated before Vento Real Estate')).toBeVisible()
  })

  it('says nothing about allocation when no row has a date', () => {
    renderStep()
    expect(screen.queryByText(/allocated before Vento Real Estate/)).toBeNull()
  })

  it('is off while a row still needs fixing, and says how many', () => {
    renderStep(countsFixture({ needsFix: 2 }))
    const button = screen.getByRole('button', { name: 'Import 11 rows' })
    expect(button).toBeDisabled()
    expect(button).toHaveAccessibleDescription('2 rows still need fixing.')
  })

  it('reads the history again when the line drops mid-import, to find out if it went through', async () => {
    imports.commit.mockRejectedValue(new TypeError('Failed to fetch'))
    const { invalidate, onImported } = renderStep()
    await userEvent.click(screen.getByRole('button', { name: 'Import 11 rows' }))
    expect(onImported).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: registerImportsKey() })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: registerCountsQuery(JOB).queryKey })
  })

  it('reads the history again when the job is no longer staged (imported in another tab)', async () => {
    imports.commit.mockRejectedValue(
      new ORPCError('CONFLICT', { data: { reason: 'job_not_staged' } }),
    )
    const { invalidate } = renderStep()
    await userEvent.click(screen.getByRole('button', { name: 'Import 11 rows' }))
    expect(invalidate).toHaveBeenCalledWith({ queryKey: registerImportsKey() })
  })

  it.each(['rows_changed', 'rows_need_fixing'])(
    'offers Check rows again after %s, and goes back to the preview',
    async (reason) => {
      imports.commit.mockRejectedValue(new ORPCError('CONFLICT', { data: { reason } }))
      imports.check.mockResolvedValue(countsFixture({ needsFix: 1 }))
      const { onRecheck } = renderStep()
      await userEvent.click(screen.getByRole('button', { name: 'Import 11 rows' }))
      await userEvent.click(await screen.findByRole('button', { name: 'Check rows again' }))
      expect(imports.check).toHaveBeenCalledWith({ jobId: JOB })
      expect(onRecheck).toHaveBeenCalled()
    },
  )

  it('is off offline, and says why', () => {
    resetConnectionForTests(false)
    renderStep()
    expect(screen.getByRole('button', { name: 'Import 11 rows' })).toBeDisabled()
    expect(screen.getByText("You're offline. Import when you're back online.")).toBeVisible()
  })
})
