import {
  type ImportHistoryProps,
  importHistoryLoader,
  LazyImportHistory as LazySheet,
} from '@/features/import/import-history-lazy'

/* The BoQ's import history sheet comes in its own chunk, when someone opens it. */

const loader = importHistoryLoader(() =>
  import('./import-history-sheet').then((m) => m.ImportHistorySheet),
)

export const preloadImportHistory = loader.preload

export function LazyImportHistory(props: ImportHistoryProps) {
  return <LazySheet loader={loader} {...props} />
}
