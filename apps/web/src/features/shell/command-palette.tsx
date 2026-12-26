import { useNavigate } from '@tanstack/react-router'
import { Command, CommandEmpty, CommandInput, CommandList } from '@vento/ui/ui/command'
import { Kbd } from '@vento/ui/ui/kbd'
import { useCommandState } from 'cmdk'
import { XIcon } from 'lucide-react'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { lazy, type ReactNode, Suspense, useLayoutEffect, useState } from 'react'
import { openAsk, useCanAsk } from '@/features/ask/ask-entry'
import { AskRow, askRowScore, EnterHint, OpenAskRow } from './ask-row'
import { commandScore } from './command-filter'
import { journalRowScore } from './journal-row'
import { navHref } from './nav-paths'
import { BestFirst, useBestFirst } from './palette-best-first'
import { shellUi, useOverlay } from './shell-ui'

// The results (every module's commands and their reads) come in their own chunk on first open;
// the input is already there, so typing never waits for them.
let resultsPromise: Promise<typeof import('./command-results')> | null = null
const loadResults = () => {
  resultsPromise ??= import('./command-results').catch((error: unknown) => {
    resultsPromise = null
    throw error
  })
  return resultsPromise
}
const CommandResults = lazy(() => loadResults().then((m) => ({ default: m.CommandResults })))

/**
 * ⌘K (board ExecutiveHome palette): Go to, Actions and Recently opened. Full screen with 44px
 * rows on phones. Lazy: its chunk downloads on idle after Home, or when the search bar is
 * hovered. Esc closes and Radix returns focus to where it was.
 */
export function CommandPalette() {
  const open = useOverlay('palette')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState<'root' | 'preview'>('root')
  const best = useBestFirst(search)
  const navigate = useNavigate()
  const [ready, setReady] = useState(resultsPromise !== null)
  // Ask (plan §6): with `ai.ask` and AI view, Tab on a typed search asks it instead.
  const question = search.trim()
  const canAsk = useCanAsk() && page === 'root'
  const asking = canAsk && question !== ''
  // Letters typed while this chunk downloaded go into the input as it appears.
  useLayoutEffect(() => {
    if (!open) return
    const ahead = shellUi.takeTypedAhead()
    if (ahead) setSearch(ahead)
    void loadResults()
      .then(() => setReady(true))
      .catch(() => {})
  }, [open])

  function onOpenChange(next: boolean) {
    if (next) return
    shellUi.close('palette')
    setSearch('')
    setPage('root')
  }

  function ask(withQuestion = true) {
    onOpenChange(false)
    openAsk(withQuestion ? question : undefined, 'palette')
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="data-[state=open]:fade-in-0 data-[state=closed]:fade-out-0 fixed inset-0 z-50 bg-overlay data-[state=closed]:animate-out data-[state=open]:animate-in max-sm:hidden motion-reduce:animate-none" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Opaque popover surface: nothing on the page shows through.
          className="data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] data-[state=closed]:fade-out-0 fixed inset-0 z-50 flex flex-col overflow-hidden bg-popover text-popover-foreground outline-none duration-150 data-[state=closed]:animate-out data-[state=open]:animate-in sm:inset-x-0 sm:top-[110px] sm:bottom-auto sm:mx-auto sm:max-h-[min(520px,calc(100dvh-140px))] sm:w-[min(580px,calc(100vw-2rem))] sm:rounded-xl sm:border sm:shadow-[0_24px_64px_rgb(10_12_30/0.35)] motion-reduce:animate-none"
        >
          <DialogPrimitive.Title className="sr-only">Search or run a command</DialogPrimitive.Title>
          <Command
            label="Search or run a command"
            loop
            onPointerMove={best.onPointerMove}
            filter={(value, text, keywords) =>
              // Ask “…” always matches and sorts last; "ask…" puts Open Ask first (ask-row.tsx); a
              // JE number's row goes first (journal-commands.tsx).
              askRowScore(value, text) ??
              journalRowScore(value) ??
              commandScore(keywords?.[0] ?? '', text, keywords?.slice(1))
            }
            onKeyDown={(event) => {
              best.onKeyDown(event)
              if (event.key === 'Backspace' && search === '' && page !== 'root') {
                event.preventDefault()
                setPage('root')
              }
              // Only from the input: Tab elsewhere (the phones' Close) still moves focus.
              const inInput = event.target instanceof HTMLInputElement
              if (event.key === 'Tab' && !event.shiftKey && asking && inInput) {
                event.preventDefault()
                ask()
              }
            }}
          >
            <CommandInput
              value={search}
              onValueChange={setSearch}
              placeholder={
                page === 'preview' ? 'Choose a role to preview' : 'Type a page or action'
              }
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
            >
              <DialogPrimitive.Close
                aria-label="Close"
                className="-mr-2 inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring sm:hidden"
              >
                <XIcon aria-hidden className="size-5" />
              </DialogPrimitive.Close>
              <Kbd className="max-sm:hidden">Esc</Kbd>
            </CommandInput>
            {ready && <CommandEmpty>No pages or actions match "{search.trim()}".</CommandEmpty>}
            {!ready && <ResultsLoading />}
            <ResultsList>
              <Suspense fallback={null}>
                <CommandResults
                  page={page}
                  search={search}
                  onPreviewPage={() => {
                    setSearch('')
                    setPage('preview')
                  }}
                  close={() => onOpenChange(false)}
                  navigate={(to) => {
                    onOpenChange(false)
                    void navigate({ to: navHref(to) })
                  }}
                />
              </Suspense>
              {canAsk && <OpenAskRow onSelect={() => ask(false)} />}
              {asking && <AskRow question={question} onSelect={() => ask()} />}
            </ResultsList>
            <BestFirst search={search} moved={best.moved} />
            <div className="flex gap-4 border-t px-[18px] py-2.5 text-[11px] text-muted-foreground max-sm:hidden">
              <span>↑↓ to move</span>
              <EnterHint />
              <span>{page === 'root' ? 'Esc to close' : '⌫ to go back'}</span>
              {asking && <span className="ml-auto">Tab to ask</span>}
            </div>
          </Command>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

/**
 * With nothing matching, the list (a listbox) is hidden and only the "No pages or actions
 * match" line shows: an empty listbox is an error to screen readers (axe
 * `aria-required-children`). Its rows stay mounted so the filter can bring them back.
 */
function ResultsList({ children }: { children: ReactNode }) {
  const empty = useCommandState((state) => state.filtered.count === 0)
  return (
    <CommandList hidden={empty} className="max-sm:pb-[env(safe-area-inset-bottom)]">
      {children}
    </CommandList>
  )
}

/** Three quiet rows while the results download (first open on a slow connection). */
function ResultsLoading() {
  return (
    <div aria-hidden className="flex flex-col gap-2 p-3">
      <div className="h-8 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
      <div className="h-8 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
      <div className="h-8 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
    </div>
  )
}
