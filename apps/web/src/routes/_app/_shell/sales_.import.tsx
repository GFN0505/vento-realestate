import { createFileRoute } from '@tanstack/react-router'
import { RegisterImportRoute } from '@/features/sales/register-import/register-import-door'
import type { RegisterSearch } from '@/features/sales/register-import/register-search'

// Import sales register (Sales slice 5 plan §6): a full page outside Sales' tabs (`_` keeps the
// layout out), for the top bar's project. Owners and Admins with Sales create, `sales` and Excel
// import (owner, 14 Dec 2026): anyone else gets a 404, from the door (no loader, so Home's first
// load carries only the door's name). The spreadsheet reader loads only after a file is chosen.
export const Route = createFileRoute('/_app/_shell/sales_/import')({
  staticData: { projectFilter: true },
  // Read as typed here and checked in the page's chunk (register-search.ts).
  validateSearch: (search: Record<string, unknown>) => search as RegisterSearch,
  component: RegisterImportRoute,
})
