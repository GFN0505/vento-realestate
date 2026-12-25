import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useActivityLanding, wantsActivity } from './use-activity-landing'

const router = vi.hoisted(() => ({
  search: {} as Record<string, unknown>,
  status: 'idle' as 'idle' | 'pending',
  navigate: vi.fn<(options: { search: (prev: object) => object }) => void>(),
}))
vi.mock('@tanstack/react-router', () => ({
  useSearch: ({ select }: { select: (s: Record<string, unknown>) => unknown }) =>
    select(router.search),
  useRouterState: ({ select }: { select: (s: { status: string }) => unknown }) =>
    select({ status: router.status }),
  useNavigate: () => router.navigate,
}))

const scrolled = vi.fn()
let reduced = false

beforeEach(() => {
  router.search = {}
  router.status = 'idle'
  router.navigate.mockReset()
  scrolled.mockReset()
  reduced = false
  Element.prototype.scrollIntoView = scrolled
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce') }))
})
afterEach(() => vi.unstubAllGlobals())

function Page({ ready }: { ready: boolean }) {
  useActivityLanding('sale-activity', ready)
  return (
    <section aria-labelledby="sale-activity">
      <h2 id="sale-activity" tabIndex={-1}>
        Activity
      </h2>
    </section>
  )
}

describe('landing on Activity from an Ask link (?activity=1)', () => {
  it('scrolls the heading into view, focuses it and drops the parameter', async () => {
    router.search = { activity: 1, entity: 'e1' }
    render(<Page ready />)
    await waitFor(() => expect(router.navigate).toHaveBeenCalledTimes(1))
    expect(scrolled).toHaveBeenCalledWith({ block: 'start', inline: 'nearest', behavior: 'smooth' })
    expect(scrolled.mock.contexts[0]).toBe(screen.getByRole('heading', { name: 'Activity' }))
    expect(screen.getByRole('heading', { name: 'Activity' })).toHaveFocus()
    const options = router.navigate.mock.lastCall?.[0]
    expect(options).toMatchObject({ to: '.', replace: true, resetScroll: false })
    expect(options?.search({ activity: 1, entity: 'e1' })).toEqual({
      activity: undefined,
      entity: 'e1',
    })
  })

  it('jumps without smooth scrolling when motion is reduced', async () => {
    router.search = { activity: '1' }
    reduced = true
    render(<Page ready />)
    await waitFor(() =>
      expect(scrolled).toHaveBeenCalledWith({
        block: 'start',
        inline: 'nearest',
        behavior: 'auto',
      }),
    )
  })

  it('waits for the section to load and the page to settle', async () => {
    router.search = { activity: 1 }
    router.status = 'pending'
    const { rerender } = render(<Page ready={false} />)
    rerender(<Page ready />)
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    expect(scrolled).not.toHaveBeenCalled()
    router.status = 'idle'
    rerender(<Page ready />)
    await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1))
  })

  it('reads activity=1 as parsed or as typed, and nothing else', () => {
    expect(wantsActivity({ activity: 1 })).toBe(true)
    expect(wantsActivity({ activity: '1' })).toBe(true)
    expect(wantsActivity({ activity: 2 })).toBe(false)
    expect(wantsActivity({})).toBe(false)
  })

  it('does nothing without the parameter', async () => {
    render(<Page ready />)
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    expect(scrolled).not.toHaveBeenCalled()
    expect(router.navigate).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { name: 'Activity' })).not.toHaveFocus()
  })
})
