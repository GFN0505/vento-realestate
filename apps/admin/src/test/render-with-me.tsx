import type { Me } from '@vento/shared'
import { renderWithMe as render } from '@vento/ui/test/render-with-me'
import type { ReactNode } from 'react'
import { vento } from '@/lib/console-client'

/** Renders with `me` already loaded, as the console's guard guarantees, through this app's client. */
export function renderWithMe(ui: ReactNode, me: Me) {
  return render(ui, me, { vento })
}
