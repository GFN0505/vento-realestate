import { lazy, Suspense } from 'react'

// The 500 page loads only when needed, keeping it out of the first load. The offline page stays
// in the main bundle: it must show when chunks can't download.
const ServerError = lazy(() =>
  import('@vento/ui/components/errors/server-error-page').then((m) => ({
    default: m.ServerErrorPage,
  })),
)

export function LazyServerErrorPage(props: Parameters<typeof ServerError>[0]) {
  return (
    <Suspense fallback={null}>
      <ServerError {...props} />
    </Suspense>
  )
}
