import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { VentoClientProvider } from '@vento/ui/account/client-context'
import { createQueryClient } from '@vento/ui/account/query-client'
import { takeOverChunkReloads } from '@vento/ui/lib/chunk-errors'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { vento } from '@/lib/console-client'
import { createAdminRouter } from '@/router'
// Self-hosted variable fonts (font-display: swap), the same as the customer app's.
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/geist/wght.css'
import './styles.css'

// Offline, a page whose code can't download shows our Offline page, never the browser's.
takeOverChunkReloads()

// No service worker here (plan §7): the console is never used offline, and nothing of it is
// cached on a staff device beyond the browser's own.
const queryClient = createQueryClient({ orpc: vento.orpc })
const router = createAdminRouter(queryClient)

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
