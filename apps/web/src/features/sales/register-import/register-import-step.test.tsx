import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetConnectionForTests } from '@/lib/connection'
import { holdNetwork } from '@/test/hold-network'
import { countsFixture } from './register.fixture'
import { RegisterImportStep } from './register-import-step'
import { registerCountsQuery } from './register-queries'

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
  render(
    <QueryClientProvider client={queryClient}>
      <RegisterImportStep
        projectName="Parkview Residences"
        jobId={JOB}
        onCommitting={() => {}}
        onImported={onImported}
        onBack={() => {}}
        onRecheck={() => {}}
      />
    </QueryClientProvider>,
  )
  return { onImported }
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

  it('is off while a row still needs fixing', () => {
    renderStep(countsFixture({ needsFix: 2 }))
    expect(screen.getByRole('button', { name: 'Import 11 rows' })).toBeDisabled()
  })

  it('is off offline, and says why', () => {
    resetConnectionForTests(false)
    renderStep()
    expect(screen.getByRole('button', { name: 'Import 11 rows' })).toBeDisabled()
    expect(screen.getByText("You're offline. Import when you're back online.")).toBeVisible()
  })
})
