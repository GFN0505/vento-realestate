import { APPLICATION_PAGE_WORDS as P } from '@vento/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerOf, send } from './send'

const reply = (status: number, body: unknown) => ({
  status,
  responseText: typeof body === 'string' ? body : JSON.stringify(body),
})

describe('what the server’s answer means', () => {
  it('reads a thank-you, field errors and the used-link page', () => {
    expect(
      answerOf(reply(200, { status: 'submitted', title: 'T', html: '<main>x</main>' })),
    ).toEqual({ status: 'submitted', title: 'T', html: '<main>x</main>' })
    expect(
      answerOf(reply(422, { status: 'invalid', errors: { name: 'Enter your name' } })),
    ).toEqual({ status: 'invalid', errors: { name: 'Enter your name' } })
    expect(
      answerOf(
        reply(404, { status: 'gone', message: 'Used', title: 'Application link', html: 'h' }),
      ),
    ).toEqual({ status: 'gone', message: 'Used', title: 'Application link', html: 'h' })
  })

  it('shows a broken body’s own words, not a field error', () => {
    expect(answerOf(reply(422, { status: 'error', message: P.malformed }))).toEqual({
      status: 'error',
      message: P.malformed,
    })
  })

  it('treats a 408 as a dropped connection, so the button offers Try again', () => {
    expect(answerOf(reply(408, { status: 'error' }))).toEqual({
      status: 'network',
      message: P.sendFailed,
    })
  })

  it('maps limits and size, and a proxy’s HTML page to a fault on our side', () => {
    expect(answerOf(reply(429, { status: 'limited' })).status).toBe('limited')
    expect(answerOf(reply(413, { status: 'too_big' })).status).toBe('too_big')
    expect(answerOf(reply(502, '<html>Bad gateway</html>'))).toEqual({
      status: 'error',
      message: P.serverFault,
    })
  })
})

type Listener = () => void

/** One XHR per send; `next` decides how each ends. */
class FakeXhr {
  static outcomes: ((x: FakeXhr) => void)[] = []
  static sent = 0
  status = 0
  responseText = ''
  timeout = 0
  headers: Record<string, string> = {}
  private listeners: Record<string, Listener> = {}
  upload = { addEventListener: () => {} }
  addEventListener(type: string, fn: Listener): void {
    this.listeners[type] = fn
  }
  open(): void {}
  setRequestHeader(name: string, value: string): void {
    this.headers[name] = value
  }
  send(): void {
    FakeXhr.sent += 1
    const outcome = FakeXhr.outcomes.shift()
    queueMicrotask(() => outcome?.(this))
  }
  fire(type: string): void {
    this.listeners[type]?.()
  }
}

describe('sending', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    FakeXhr.outcomes = []
    FakeXhr.sent = 0
  })

  it('a dropped connection answers network, and the retry sends the form again', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    FakeXhr.outcomes = [
      (x) => x.fire('error'),
      (x) => {
        x.status = 200
        x.responseText = JSON.stringify({ status: 'submitted', title: 'Thanks', html: 'ok' })
        x.fire('load')
      },
    ]
    const hooks = { progress: () => {}, slow: () => {} }
    const first = await send('/apply/x', new FormData(), hooks)
    expect(first).toEqual({ status: 'network', message: P.sendFailed })
    const second = await send('/apply/x', new FormData(), hooks)
    expect(second.status).toBe('submitted')
    expect(FakeXhr.sent).toBe(2)
  })

  it('a timeout reads as a dropped connection', async () => {
    vi.stubGlobal('XMLHttpRequest', FakeXhr)
    FakeXhr.outcomes = [(x) => x.fire('timeout')]
    const answer = await send('/apply/x', new FormData(), { progress: () => {}, slow: () => {} })
    expect(answer.status).toBe('network')
  })
})
