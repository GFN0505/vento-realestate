import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ASK_COPY } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { EXAMPLES, emptyConversation } from './ask.fixture'
import { HOME_ASK_COPY, HomeAsk } from './home-ask'

const api = vi.hoisted(() => ({ ask: vi.fn(), conversation: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  const { createTanstackQueryUtils } = await import('@orpc/tanstack-query')
  const client = { ...real.client, ask: api }
  const mocked = createTanstackQueryUtils(client as unknown as typeof real.client)
  const orpc = new Proxy(real.orpc, {
    get: (target, key) => (key === 'ask' ? mocked.ask : Reflect.get(target, key)),
  })
  return { ...real, client, orpc }
})
const entry = vi.hoisted(() => ({ can: true, openAsk: vi.fn() }))
vi.mock('./ask-entry', () => ({
  useCanAsk: () => entry.can,
  openAsk: entry.openAsk,
  preloadAskPanel: () => undefined,
}))

holdNetwork()
beforeEach(() => {
  entry.can = true
  entry.openAsk.mockReset()
  api.conversation.mockReset().mockResolvedValue(emptyConversation())
})

const box = () => screen.getByRole('textbox', { name: ASK_COPY.placeholder })
const render = () => {
  renderWithMe(<HomeAsk />, testMe('owner'))
  return userEvent.setup()
}

describe('Ask on Home', () => {
  it('is not there without Ask', () => {
    entry.can = false
    render()
    expect(screen.queryByRole('heading', { name: /^Ask/ })).toBeNull()
    expect(api.conversation).not.toHaveBeenCalled()
  })

  it("offers Home's first three examples; one opens the panel with it asked", async () => {
    const user = render()
    expect(screen.getByRole('heading', { name: 'Ask AI' })).toBeVisible()
    await user.click(await screen.findByRole('button', { name: EXAMPLES[0] }))
    expect(entry.openAsk).toHaveBeenCalledWith(EXAMPLES[0])
    expect(screen.getAllByRole('listitem')).toHaveLength(Math.min(3, EXAMPLES.length))
    expect(api.conversation.mock.calls[0]?.[0]).toEqual({ page: { key: 'home' } })
  })

  it('asks what was typed on Enter and clears the box; a blank one sends nothing', async () => {
    const user = render()
    const send = screen.getByRole('button', { name: HOME_ASK_COPY.send })
    // Focusable while blank, so the panel can give focus back to it.
    expect(send).toHaveAttribute('aria-disabled', 'true')
    expect(send).toBeEnabled()
    await user.type(box(), '   {Enter}')
    expect(entry.openAsk).not.toHaveBeenCalled()
    await user.clear(box())
    await user.type(box(), 'What is overdue?{Enter}')
    expect(entry.openAsk).toHaveBeenCalledWith('What is overdue?')
    expect(box()).toHaveValue('')
  })

  it('keeps the box when the examples fail to load', async () => {
    api.conversation.mockReset().mockRejectedValue(new Error('offline'))
    render()
    expect(box()).toBeVisible()
    await vi.waitFor(() => expect(screen.queryByRole('list')).toBeNull())
  })
})
