import { ORPCError } from '@orpc/client'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ASK_COPY, askLimitReachedCopy } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { shellUi } from '@/features/shell/shell-ui'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { answer, CONVERSATION, EXAMPLES, emptyConversation } from './ask.fixture'
import { ASK_UI } from './ask-copy'
import { openAsk } from './ask-entry'
import { AskPanel } from './ask-panel'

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
const navigate = vi.hoisted(() => vi.fn())
const here = vi.hoisted(() => ({ pathname: '/' }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useRouter: () => ({ navigate }),
  useLocation: ({ select }: { select: (l: { pathname: string }) => unknown }) =>
    select({ pathname: here.pathname }),
}))
const page = vi.hoisted(() => ({ current: { key: 'home' } as Record<string, string> }))
vi.mock('./ask-page', () => ({ useAskPage: () => page.current }))

holdNetwork()
beforeEach(() => {
  api.ask.mockReset()
  api.conversation.mockReset().mockResolvedValue(emptyConversation())
  navigate.mockReset()
  page.current = { key: 'home' }
  here.pathname = '/'
  act(() => shellUi.close('ask'))
})

function openPanel(question?: string) {
  const view = renderWithMe(<AskPanel />, testMe('owner'))
  act(() => openAsk(question))
  return { ...view, user: userEvent.setup() }
}

/** The thread's copy, not the live region's (which repeats the answer for screen readers). */
const shown = { ignore: '[role=status], script, style' }
const markers = () => document.querySelectorAll('[data-slot=ai-marker]').length

const composer = () => screen.getByRole('textbox', { name: ASK_COPY.placeholder })
const sent = () => api.ask.mock.calls.map(([input]) => input)

describe('the Ask panel', () => {
  it('starts with what Ask does and examples; an example asks at once', async () => {
    api.ask.mockImplementation(async ({ question }) => answer(question))
    const { user } = openPanel()
    expect(await screen.findByText(ASK_COPY.empty)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: EXAMPLES[0] }))
    expect(sent()).toEqual([{ question: EXAMPLES[0], page: { key: 'home' } }])
    expect(await screen.findByText('Based on 14 sales you have access to.')).toBeInTheDocument()
    // The header's marker, and one on the answer.
    expect(markers()).toBe(2)
    expect(screen.getByRole('link', { name: 'Overdue buyers · Parkview' })).toHaveAttribute(
      'href',
      '/sales/overdue',
    )
    expect(screen.getByRole('region', { name: 'Conversation' })).toHaveAttribute('tabindex', '0')
  })

  it('reads the examples for the record it was opened on, without the shell’s filters', async () => {
    const UNIT = '01900000-0000-7000-8000-00000000a001'
    page.current = { key: 'unit', recordId: UNIT, entityId: CONVERSATION }
    api.conversation.mockResolvedValue({
      conversation: null,
      examples: ['What happened on B-12?', ...EXAMPLES],
    })
    openPanel()
    const examples = await screen.findAllByRole('button', { name: /\?$/ })
    expect(examples[0]).toHaveAccessibleName('What happened on B-12?')
    expect(api.conversation).toHaveBeenCalledWith(
      { page: { key: 'unit', recordId: UNIT } },
      expect.anything(),
    )
  })

  it('keeps the last page’s examples in place, not tappable, while the next page’s load', async () => {
    openPanel()
    expect(await screen.findByRole('button', { name: EXAMPLES[0] })).toBeEnabled()
    api.conversation.mockReturnValue(new Promise(() => {}))
    // Another page, then Ask opened again there (a link closes the panel).
    page.current = { key: 'unit', recordId: '01900000-0000-7000-8000-00000000a002' }
    act(() => shellUi.close('ask'))
    act(() => openAsk())
    await waitFor(() => expect(screen.getByRole('button', { name: EXAMPLES[0] })).toBeDisabled())
  })

  it('a link to the page already open replaces its entry, then shows its top and title', async () => {
    here.pathname = '/sales/overdue'
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
    api.ask.mockImplementation(async ({ question }) => answer(question))
    const view = openPanel()
    const main = document.createElement('main')
    main.id = 'main'
    main.innerHTML = '<h1 tabindex="-1">Overdue buyers</h1>'
    document.body.append(main)
    await view.user.click(await screen.findByRole('button', { name: EXAMPLES[0] }))
    await view.user.click(await screen.findByRole('link', { name: 'Overdue buyers · Parkview' }))
    expect(navigate).toHaveBeenCalledWith({ href: '/sales/overdue', replace: true })
    await waitFor(() => expect(main.querySelector('h1')).toHaveFocus())
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }))
    main.remove()
  })

  it('a link to another page adds a history entry and leaves focus to that page', async () => {
    api.ask.mockImplementation(async ({ question }) => answer(question))
    const { user } = openPanel()
    await user.click(await screen.findByRole('button', { name: EXAMPLES[0] }))
    await user.click(await screen.findByRole('link', { name: 'Overdue buyers · Parkview' }))
    expect(navigate).toHaveBeenCalledWith({ href: '/sales/overdue' })
  })

  it('says "Working it out…" to screen readers, then the answer', async () => {
    let finish: (value: unknown) => void = () => {}
    api.ask.mockReturnValue(new Promise((resolve) => (finish = resolve)))
    const { user } = openPanel()
    await user.type(await screenComposer(), 'How much is overdue?{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent(ASK_COPY.working)
    await act(async () => finish(answer('How much is overdue?')))
    expect(screen.getByRole('status')).toHaveTextContent(/₦186,400,000 is overdue/)
    // Reopening on the same conversation reads nothing out again.
    act(() => shellUi.close('ask'))
    act(() => openAsk())
    expect(await screen.findByRole('status')).toHaveTextContent(/^$/)
  })

  it('sends on Enter, keeps Shift+Enter as a new line, and follows up in the same conversation', async () => {
    api.ask.mockImplementation(async ({ question }) => answer(question))
    const { user } = openPanel()
    await user.type(await screenComposer(), 'First line{Shift>}{Enter}{/Shift}second')
    expect(composer()).toHaveValue('First line\nsecond')
    await user.keyboard('{Enter}')
    await screen.findByText('Based on 14 sales you have access to.')
    expect(composer()).toHaveValue('')
    await user.type(composer(), 'And Lekki?{Enter}')
    expect(sent()[1]).toMatchObject({ question: 'And Lekki?', conversationId: CONVERSATION })
  })

  it('shows the limit without an AI marker, as a notice', async () => {
    api.ask.mockResolvedValue({
      ...answer('Q', {
        kind: 'limit_reached',
        answer: askLimitReachedCopy(40),
        basis: null,
        links: [],
      }),
      conversationId: null,
    })
    const { user } = openPanel()
    await user.type(await screenComposer(), 'Q{Enter}')
    expect(await screen.findByText(askLimitReachedCopy(40), shown)).toBeInTheDocument()
    expect(markers()).toBe(1)
  })

  it('offers one New conversation once this one is full, with the question waiting in it', async () => {
    api.ask.mockResolvedValue(
      answer(
        'Q',
        { kind: 'conversation_full', answer: ASK_COPY.conversationFull, links: [] },
        true,
      ),
    )
    const { user } = openPanel()
    await user.type(await screenComposer(), 'Q{Enter}')
    const rest = await screen.findByRole('button', { name: ASK_UI.newConversation })
    // The composer's banner is the only one: the header's hides and the notice is text.
    expect(screen.getAllByRole('button', { name: ASK_UI.newConversation })).toHaveLength(1)
    expect(screen.queryByRole('textbox')).toBeNull()
    await user.click(rest)
    const box = await screenComposer()
    expect(box).toHaveValue('Q')
    api.ask.mockResolvedValue(answer('Q'))
    await user.type(box, '{Enter}')
    await waitFor(() => expect(sent()[1]).toEqual({ question: 'Q', page: { key: 'home' } }))
  })

  it('keeps the question when the send fails, and Try again sends it again', async () => {
    api.ask.mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 }))
    api.ask.mockImplementation(async ({ question }) => answer(question))
    const { user } = openPanel()
    await user.type(await screenComposer(), 'How much is overdue?{Enter}')
    expect(
      await screen.findByText("Ask couldn't answer that just now. Try again.", shown),
    ).toBeInTheDocument()
    expect(screen.getByText('How much is overdue?')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: ASK_UI.tryAgain }))
    expect(await screen.findByText('Based on 14 sales you have access to.')).toBeInTheDocument()
    expect(sent()).toHaveLength(2)
  })

  it('tries again after the model was unavailable', async () => {
    api.ask.mockResolvedValueOnce(
      answer('Q', { kind: 'unavailable', answer: ASK_COPY.unavailable, basis: null, links: [] }),
    )
    api.ask.mockImplementation(async ({ question }) => answer(question))
    const { user } = openPanel()
    await user.type(await screenComposer(), 'Q{Enter}')
    await user.click(await screen.findByRole('button', { name: ASK_UI.tryAgain }))
    expect(await screen.findByText('Based on 14 sales you have access to.')).toBeInTheDocument()
    expect(screen.queryByText(ASK_COPY.unavailable, shown)).toBeNull()
  })

  it('asks ⌘K’s question as it opens, continuing the latest conversation', async () => {
    api.conversation.mockResolvedValue({
      conversation: { id: CONVERSATION, full: false, turns: [answer('Earlier').turn] },
      examples: EXAMPLES,
    })
    api.ask.mockImplementation(async ({ question }) => answer(question))
    openPanel('How much is overdue in Parkview?')
    expect(screen.getByText('How much is overdue in Parkview?')).toBeInTheDocument()
    expect(await screen.findByText('Earlier')).toBeInTheDocument()
    await screen.findAllByText('Based on 14 sales you have access to.')
    expect(sent()).toEqual([
      {
        question: 'How much is overdue in Parkview?',
        page: { key: 'home' },
        conversationId: CONVERSATION,
      },
    ])
  })

  it('counts characters from 400 and New conversation clears the thread', async () => {
    api.ask.mockImplementation(async ({ question }) => answer(question))
    const { user } = openPanel()
    const box = await screenComposer()
    await user.click(box)
    await user.paste('x'.repeat(420))
    expect(screen.getByText('420 / 500')).toBeInTheDocument()
    await user.keyboard('{Enter}')
    await screen.findByText('Based on 14 sales you have access to.')
    await user.click(screen.getByRole('button', { name: ASK_UI.newConversation }))
    expect(screen.getByText(ASK_COPY.empty)).toBeInTheDocument()
  })

  it('says when the conversation can’t load, with Retry', async () => {
    api.conversation.mockRejectedValue(new ORPCError('INTERNAL_SERVER_ERROR', { status: 500 }))
    const { user } = openPanel()
    expect(await screen.findByText(ASK_UI.loadFailed, {}, { timeout: 4000 })).toBeInTheDocument()
    api.conversation.mockResolvedValue(emptyConversation())
    await user.click(screen.getByRole('button', { name: ASK_UI.retry }))
    expect(await screen.findByText(ASK_COPY.empty)).toBeInTheDocument()
  })

  it('closes on Esc and keeps what was typed', async () => {
    const { user } = openPanel()
    await user.type(await screenComposer(), 'Half a question')
    await user.keyboard('{Escape}')
    expect(shellUi.isOpen('ask')).toBe(false)
    act(() => openAsk())
    expect(await screenComposer()).toHaveValue('Half a question')
    expect(within(screen.getByRole('dialog')).getByText(ASK_UI.title)).toBeInTheDocument()
  })
})

async function screenComposer() {
  return screen.findByRole('textbox', { name: ASK_COPY.placeholder })
}
