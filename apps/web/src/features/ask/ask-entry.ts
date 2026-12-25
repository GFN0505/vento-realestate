import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { outsideDialogs, shellUi } from '@/features/shell/shell-ui'
import { can } from '@/lib/permissions'

/*
 * Ask's doors (plan §6): ⌘K's Tab, the top bar's Ask and the phones' More. This file is in Home's
 * first load, so it stays tiny: the panel, its reads and its copy arrive lazily.
 */

/**
 * Whether to show Ask: the organization has `ai.ask` and the member (or the previewed role) has
 * AI view. Cosmetic only; the server answers NOT_FOUND or FORBIDDEN on its own.
 */
export function useCanAsk(): boolean {
  const access = useEffectiveAccess()
  return access.features.has('ai.ask') && can(access.permissions, 'ai', 'view')
}

let question: string | null = null
let returnFocus: HTMLElement | null = null

/**
 * Opens the panel, optionally sending `ask` at once (⌘K's Tab). Focus goes back to whatever
 * opened it on close; from ⌘K, that's what opened the palette.
 */
export function openAsk(ask?: string, from: 'palette' | 'page' = 'page'): void {
  question = ask?.trim() || null
  returnFocus =
    from === 'palette' ? shellUi.paletteOpener() : outsideDialogs(document.activeElement)
  preloadAskPanel()
  shellUi.open('ask')
}

/** The panel takes the question once, when it opens. */
export function takeAskQuestion(): string | null {
  const taken = question
  question = null
  return taken
}

/** Where focus returns when the panel closes, if it's still on the page. */
export function askReturnFocus(): HTMLElement | null {
  return returnFocus?.isConnected ? returnFocus : null
}

let panelPromise: Promise<typeof import('./ask-panel')> | null = null

/** The panel's code. A failed download (offline) is forgotten, so the next open refetches. */
export function loadAskPanel() {
  panelPromise ??= import('./ask-panel').catch((error: unknown) => {
    panelPromise = null
    throw error
  })
  return panelPromise
}

/** Starts the download when someone heads for an Ask door. */
export function preloadAskPanel(): void {
  loadAskPanel().catch(() => {
    // Offline: opening the panel tries again.
  })
}
