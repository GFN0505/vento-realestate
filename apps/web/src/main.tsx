import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { VentoClientProvider } from '@vento/ui/account/client-context'
import { createQueryClient } from '@vento/ui/account/query-client'
import { takeOverChunkReloads } from '@vento/ui/lib/chunk-errors'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { watchAccess } from '@/lib/access-watch'
import { client, orpc } from '@/lib/orpc'
import { createAppRouter } from '@/router'
// Self-hosted variable fonts (font-display: swap). Each file serves every weight, and the
// browser fetches only the unicode subsets a page uses. Inter for text, Geist for headings.
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/geist/wght.css'
import './styles.css'

// Offline, a page whose code can't download shows our Offline page, never the browser's.
takeOverChunkReloads()

const queryClient = createQueryClient({ orpc, setup: watchAccess })
// The account layer (@vento/ui/account) calls the API through this tab's client (decision 0013).
const vento = { client, orpc }
const router = createAppRouter(queryClient)

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element in index.html')

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <VentoClientProvider value={vento}>
        <RouterProvider router={router} />
      </VentoClientProvider>
    </QueryClientProvider>
  </StrictMode>,
)

// After the first paint: the site diary's outbox, offline start and service worker (decision
// 0031), for members who use it. Nothing of it is on the first load.
const whenIdle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 500))
whenIdle(
  () =>
    void import('@/features/site-diary/boot').then((m) =>
      m.bootSiteDiary(queryClient, () => void router.invalidate()),
    ),
  {
    timeout: 2000,
  },
)
