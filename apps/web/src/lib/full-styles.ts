/*
 * Every download beyond Home's first load brings the whole app's stylesheet (src/styles/full.css,
 * vite.full-css.ts): Vite's preload adds a <link rel="stylesheet"> and waits for it. On a weak
 * signal that download can fail. Vite would then fail the screen, and keep the dead <link>, which
 * it later takes for a loaded sheet: every later screen would open unstyled until a reload.
 * Instead the screen waits: the dead <link> is removed and the download tried again, after a
 * pause or as soon as the signal is back, a few times. Only then does the screen fail as before
 * (our Offline page, or the screen's error), and the next screen starts afresh.
 * vite.full-css.ts wraps Vite's preload in this.
 */

const PAUSES_MS = [1_000, 2_000, 4_000, 8_000]
const FAILED_CSS = /^Unable to preload CSS for (\S+)/

/** The stylesheet whose download failed, from Vite's preload error. */
export function failedStylesheet(error: unknown): string | null {
  return error instanceof Error ? (FAILED_CSS.exec(error.message)?.[1] ?? null) : null
}

/**
 * A <link> whose download failed. Chrome still gives it a sheet, one that can't be read. Our own
 * stylesheets load with `crossorigin`, so a loaded one always can.
 */
function isDead(link: HTMLLinkElement) {
  try {
    return !link.sheet || link.sheet.cssRules.length === 0
  } catch {
    return true
  }
}

function removeDeadLinks(doc: Document, href: string) {
  for (const link of doc.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]'))
    if (link.href === href && isDead(link)) link.remove()
}

function pause(win: Window, ms: number) {
  return new Promise<void>((resume) => {
    const done = () => {
      win.clearTimeout(timer)
      win.removeEventListener('online', done)
      resume()
    }
    const timer = win.setTimeout(done, ms)
    win.addEventListener('online', done, { once: true })
  })
}

/** Runs Vite's preload; when only a stylesheet failed, tries again before giving up. */
export async function withStylesheetRetry<T>(
  run: () => Promise<T>,
  win: Window = window,
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      const href = failedStylesheet(error)
      if (href) removeDeadLinks(win.document, href)
      const wait = PAUSES_MS[attempt]
      if (!href || wait === undefined) throw error
      await pause(win, wait)
    }
  }
}
