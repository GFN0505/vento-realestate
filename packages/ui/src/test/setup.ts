// The same jsdom gaps apps/web/src/test/setup.ts fills, for this package's own tests.
import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// jsdom has no layout. input-otp probes for password-manager badges with elementFromPoint.
if (!document.elementFromPoint) document.elementFromPoint = () => null

// Radix radios and checkboxes measure themselves; jsdom has no ResizeObserver.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}

// jsdom has no matchMedia: by default nothing matches (a desktop-width screen, no preferences).
// Tests that need a phone or a mouse set their own before this runs, or replace it.
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
})) as unknown as typeof window.matchMedia

// jsdom has no layout, so no scrolling: forms scroll their first error into view on submit.
Element.prototype.scrollIntoView ??= () => {}

// CI runners are about 4x slower than a laptop: a form's submit → refusal → message chain can
// take over the 1 s default there, so findBy/waitFor wait longer before failing.
configure({ asyncUtilTimeout: 5000 })

afterEach(() => {
  cleanup()
  // The connection state is module-wide: a test that went offline (or whose failed request
  // started the health probe) mustn't leave the next test offline.
  window.dispatchEvent(new Event('online'))
})
