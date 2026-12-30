// Which code src/styles.css (Home's first-paint stylesheet) covers, shared by vite.config.ts
// (what waits for src/styles/full.css) and bundle-check (what it checks). Paths are manifest keys:
// relative to apps/web, a split route with its `?tsr-split=` part.

export const FULL_CSS = 'src/styles/full.css'

/** Home's route chunks (with the entry, index.html, they are Home's first load). */
export const HOME_ROUTE_IDS = [
  'src/routes/_app.tsx?tsr-split=component',
  'src/routes/_app/_shell.tsx?tsr-split=component',
  'src/routes/_app/_shell/index.tsx?tsr-split=component',
]

/** Lazy parts Home shows with no click: styled by src/styles.css, so they never wait. */
export const HOME_PARTS = [
  // The modules' Home panels, which Home's loader starts with the page.
  'src/features/finance/home/finance-home.ts',
  'src/features/land/home/land-home.ts',
  'src/features/projects/home/projects-home.ts',
  'src/features/sales/home/sales-home.ts',
  'src/features/shell/attention/needs-attention.tsx',
  // Home's and the shell's own pieces.
  'src/features/shell/kpi-glyphs.tsx',
  'src/features/shell/kpi-note.tsx',
  'src/features/shell/no-company-card.tsx',
  'src/features/ask/home-ask-examples.tsx',
  'src/features/checklist/setup-checklist.tsx',
  'src/components/shell/sidebar-resizer.tsx',
  'src/features/projects/filter/project-filter.tsx',
  'src/features/site-diary/chip/outbox-chip.tsx',
  // The toasts (an Undo on Home must not wait for the rest of the app's styles).
  '../../packages/ui/src/ui/sonner.tsx',
]

/**
 * Lazy code Home starts that draws nothing (data prefetches, the site diary's start-up): it must
 * not wait for full.css either. bundle-check still checks its classes, so a screen added to one
 * of these fails the build instead of showing unstyled.
 */
export const NO_STYLES = [
  'src/features/finance/home/finance-home-prefetch.ts',
  'src/features/land/home/land-home-prefetch.ts',
  'src/features/projects/home/projects-home-prefetch.ts',
  'src/features/sales/home/sales-home-prefetch.ts',
  'src/features/shell/attention/attention-prefetch.ts',
  'src/features/site-diary/boot.ts',
  'src/features/site-diary/setup/setup-cache.ts',
  'src/features/site-diary/offline/offline-boot.ts',
]
