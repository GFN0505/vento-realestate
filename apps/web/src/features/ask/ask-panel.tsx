import { AiMarker } from '@vento/ui/components/ai-marker'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@vento/ui/ui/sheet'
import { SquarePenIcon, XIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { shellUi, useOverlay } from '@/features/shell/shell-ui'
import { useAskAnnouncement } from './ask-announcement'
import { AskComposer } from './ask-composer'
import { ASK_UI } from './ask-copy'
import { askReturnFocus, takeAskQuestion } from './ask-entry'
import { useAskPage } from './ask-page'
import { AskThread } from './ask-thread'
import { useAsk } from './use-ask'

const FINE_POINTER = '(pointer: fine)'

/** The page under the panel, from its top, title focused (a link to the page already open). */
function showPageTop() {
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  window.scrollTo({ top: 0, behavior: still ? 'auto' : 'smooth' })
  document.querySelector<HTMLElement>('#main h1')?.focus({ preventScroll: true })
}

/**
 * Ask (boards AskVento*, plan §6): a right panel of about 480 px on wider screens, full screen on
 * phones. Lazy, mounted on first open and kept, so the thread and anything typed survive a close.
 * Radix traps focus and closes on Esc; focus goes back to whatever opened it, except after a
 * link, when the page it opened takes focus as any route change does.
 */
export function AskPanel() {
  const open = useOverlay('ask')
  const ask = useAsk(useAskPage())
  const online = useOnline()
  const [draft, setDraft] = useState('')
  const composer = useRef<HTMLTextAreaElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const announcement = useAskAnnouncement(open, ask.thread.turns, ask.queued)
  // Set when a link closes the panel: focus then belongs to the new page, not the opener.
  const leftByLink = useRef(false)
  // Set when a link names the page already open: the panel closes onto its top and title.
  const toPageTop = useRef(false)

  // ⌘K's Tab: the question it carried is asked as the panel opens.
  const { queue } = ask
  useLayoutEffect(() => {
    if (!open) return
    const question = takeAskQuestion()
    if (question) queue(question)
  }, [open, queue])

  const close = () => shellUi.close('ask')
  const focusComposer = () => {
    if (window.matchMedia(FINE_POINTER).matches) composer.current?.focus()
  }
  const full = ask.thread.full
  const startNew = () => {
    // The question a full conversation turned away waits in the box, ready to send again.
    const last = ask.thread.turns.at(-1)
    const refused =
      full && last?.status === 'done' && last.turn.reply?.kind === 'conversation_full'
        ? last.turn.question
        : null
    if (refused && draft.trim() === '') setDraft(refused)
    ask.startNew()
    focusComposer()
  }
  // Leaving a full conversation brings the composer back: put the cursor in it once it's there.
  const wasFull = useRef(full)
  useEffect(() => {
    if (wasFull.current && !full) focusComposer()
    wasFull.current = full
  })
  const pick = (question: string) => {
    ask.send(question)
    focusComposer()
  }
  // While full, the composer's banner is the one New conversation.
  const hasTurns = (ask.thread.turns.length > 0 || ask.queued !== null) && !full

  return (
    <Sheet open={open} onOpenChange={(next) => !next && close()}>
      <SheetContent
        ref={content}
        side="right"
        showCloseButton={false}
        tabIndex={-1}
        className="w-full gap-0 max-sm:border-l-0 sm:w-[480px]"
        onOpenAutoFocus={(event) => {
          // The keyboard comes up only where there's a pointer to type with; phones get the panel.
          event.preventDefault()
          if (window.matchMedia(FINE_POINTER).matches) composer.current?.focus()
          else content.current?.focus()
        }}
        onCloseAutoFocus={(event) => {
          if (leftByLink.current) {
            leftByLink.current = false
            event.preventDefault()
            return
          }
          if (toPageTop.current) {
            toPageTop.current = false
            event.preventDefault()
            showPageTop()
            return
          }
          const back = askReturnFocus()
          if (!back) return
          event.preventDefault()
          back.focus()
        }}
      >
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 sm:px-5">
          <SheetTitle className="flex items-center gap-2">
            {ASK_UI.title}
            <AiMarker />
          </SheetTitle>
          <SheetDescription className="sr-only">{ASK_UI.description}</SheetDescription>
          <div className="flex-1" />
          {hasTurns && (
            <Button variant="ghost" size="sm" onClick={startNew} className="max-sm:h-11">
              <SquarePenIcon aria-hidden />
              {ASK_UI.newConversation}
            </Button>
          )}
          <SheetClose
            aria-label="Close"
            className="-mr-2 inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            <XIcon aria-hidden className="size-5" />
          </SheetClose>
        </header>
        {/* Focusable, so the keyboard can scroll a long thread. */}
        <section
          aria-label="Conversation"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region needs focus to scroll by keyboard (WCAG 2.1.1)
          tabIndex={0}
          className="min-h-0 flex-1 scroll-pb-4 overflow-y-auto overscroll-contain px-4 py-5 outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-5"
        >
          {/* A link closes the panel on every screen: it's modal (focus stays in it), so the
              page it opens would sit inert behind it. The thread is kept for the next open. */}
          <AskThread
            ask={ask}
            onPick={pick}
            onLink={(landing) => {
              // On the page already open there's no page change to move focus, so the panel
              // does: to the top and the title. A same-record Activity link lands by itself.
              if (landing === 'same_page') toPageTop.current = true
              else leftByLink.current = true
              close()
            }}
          />
        </section>
        <AskComposer
          ref={composer}
          value={draft}
          onChange={setDraft}
          onSend={() => {
            if (ask.send(draft)) setDraft('')
          }}
          pending={ask.pending}
          offline={!online}
          full={full}
          onNewConversation={startNew}
        />
        <div role="status" aria-live="polite" className="sr-only">
          {announcement}
        </div>
      </SheetContent>
    </Sheet>
  )
}
