import { describe, expect, it, vi } from 'vitest'
import { keepOpenForToasts } from './toaster-outside'

function outsideEvent(target: Element) {
  const event = new CustomEvent('dismissableLayer.pointerDownOutside', {
    cancelable: true,
    detail: { originalEvent: { target } as unknown as Event },
  })
  return event
}

describe('a sheet or dialog with a toast over it', () => {
  it('stays open when the press is on a toast, such as its Undo', () => {
    const toaster = document.createElement('ol')
    toaster.setAttribute('data-sonner-toaster', '')
    const undo = document.createElement('button')
    toaster.append(undo)
    const handler = vi.fn()
    const event = outsideEvent(undo)

    keepOpenForToasts(handler)(event)

    expect(event.defaultPrevented).toBe(true)
    expect(handler).not.toHaveBeenCalled()
  })

  it('still closes for a press anywhere else', () => {
    const handler = vi.fn()
    const event = outsideEvent(document.createElement('div'))

    keepOpenForToasts(handler)(event)

    expect(event.defaultPrevented).toBe(false)
    expect(handler).toHaveBeenCalledWith(event)
  })
})
