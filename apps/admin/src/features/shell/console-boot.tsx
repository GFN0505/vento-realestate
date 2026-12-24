import { PageSkeleton } from '@vento/ui/shell/page-skeleton'

/**
 * The first frame while the session is checked, before the shell can draw: the navy sidebar's
 * place on lg+ and a page skeleton where the page will be (ConsoleShell's geometry), rather than
 * a blank screen. Stays in the main chunk (TanStack doesn't split a route's pendingComponent).
 */
export function ConsoleBoot() {
  return (
    <>
      <div aria-hidden className="fixed inset-y-0 left-0 hidden w-60 bg-sidebar lg:block" />
      <div className="min-h-dvh px-4 pt-5 sm:px-6 lg:pt-7 lg:pr-8 lg:pl-68">
        <PageSkeleton />
      </div>
    </>
  )
}
