import { createFileRoute } from '@tanstack/react-router'
import { ConsoleNotFoundPage } from '@/features/shell/console-not-found'

/** Any other address on the admin host: the 404 inside the console shell. */
export const Route = createFileRoute('/_console/$')({
  component: ConsoleNotFoundPage,
})
