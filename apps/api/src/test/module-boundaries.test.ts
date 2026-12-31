import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

// Decision 0042: Sales and Payments meet only at their seams. Each module's code may import the
// other's seam.ts and nothing else (the Sales router also mounts Payments' plan routes, as before
// slice 3). Tests may reach further.

const modules = join(import.meta.dirname, '..', 'modules')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) && !/\.test(-world)?\.tsx?$/.test(name) ? [path] : []
  })
}

function crossImports(from: string, to: string, allowed: readonly string[]): string[] {
  const pattern = new RegExp(`from '(?:@/modules/${to}|\\.\\./${to})/([^']+)'`, 'g')
  return sources(join(modules, from)).flatMap((path) =>
    [...readFileSync(path, 'utf8').matchAll(pattern)]
      .map((m) => m[1] ?? '')
      .filter((target) => !allowed.includes(target))
      .map((target) => `${path.slice(modules.length + 1)} → ${to}/${target}`),
  )
}

describe('module boundaries', () => {
  it('Sales imports only the Payments seam (and its router to mount)', () => {
    expect(crossImports('sales', 'payments', ['seam', 'payments.router'])).toEqual([])
  })

  it('Payments imports only the Sales seam', () => {
    expect(crossImports('payments', 'sales', ['seam'])).toEqual([])
  })

  // Finance slice 2 (plan §8): the ledger is reached only through its seam, and it depends on
  // no other module but the audit trail (decision 0056).
  it('every other module imports only the ledger seam', () => {
    const others = readdirSync(modules).filter(
      (name) => name !== 'ledger' && statSync(join(modules, name)).isDirectory(),
    )
    expect(others.flatMap((name) => crossImports(name, 'ledger', ['seam']))).toEqual([])
  })

  it('the ledger imports only the audit service from other modules', () => {
    const ledger = join(modules, 'ledger')
    const found = sources(ledger).flatMap((path) =>
      [...readFileSync(path, 'utf8').matchAll(/from '((?:@\/modules\/|\.)[^']+)'/g)]
        .map((m) => m[1] ?? '')
        .map((spec) =>
          spec.startsWith('@/modules/')
            ? join(modules, spec.slice('@/modules/'.length))
            : resolve(dirname(path), spec),
        )
        .filter((target) => target.startsWith(modules) && !target.startsWith(`${ledger}${sep}`))
        .map((target) => target.slice(modules.length + 1))
        .filter((target) => target !== join('audit', 'audit.service'))
        .map((target) => `${path.slice(modules.length + 1)} → ${target}`),
    )
    expect(found).toEqual([])
  })

  // Finance slice 8 (plan §8): Projects asks whether a delivery is billed only through the bills
  // seam, and reaches nothing else in Finance.
  it('Projects imports only the bills seam from Finance', () => {
    expect(crossImports('projects', 'finance', ['bills/seam'])).toEqual([])
  })

  // Finance slice 11 (plan §8): documents and reminders ask for a buyer's own account only
  // through the Paystack seam, never its runner, client or connection code.
  it('Payments and Sales reach Paystack only through its seam', () => {
    const paystack = (from: string) =>
      crossImports(from, 'finance', ['paystack/seam']).filter((t) =>
        t.includes('→ finance/paystack/'),
      )
    expect([...paystack('payments'), ...paystack('sales')]).toEqual([])
  })

  // Sales slice 4 (plan §12): files held for review are reached only through the records API.
  it('Sales reaches files only through files.records', () => {
    expect(crossImports('sales', 'files', ['files.records'])).toEqual([])
  })

  // Decisions 0041 and 0047 (plan §12): an ID number is opened only inside pii/ (Accept's
  // re-seal and key rotation). Outside it, only share-link tokens are opened (decision 0044).
  it('opens sealed ID numbers only inside pii/', () => {
    const src = join(import.meta.dirname, '..')
    const openers =
      /\b(openIdNumber|openWith|openValueWith|applicationIdRef)\b|@\/pii\/crypto'|\bopenValue\b/g
    const allowed: Readonly<Record<string, readonly string[]>> = {
      'modules/sales/price-sheet-links.ts': ['openValue'],
      // Card payment links' tokens (Finance slice 12, decision 0090), the same model as 0044's.
      'modules/finance/paystack/money/pay-links.ts': ['openValueWith'],
    }
    const found = sources(src)
      .filter((path) => !path.startsWith(join(src, 'pii')))
      .flatMap((path) => {
        const rel = path.slice(src.length + 1)
        return [...readFileSync(path, 'utf8').matchAll(openers)]
          .map((m) => m[0])
          .filter((name) => !(allowed[rel] ?? []).includes(name))
          .map((name) => `${rel} → ${name}`)
      })
    expect(found).toEqual([])
  })

  // Decision 0061 (Finance slice 11 plan §5): an integration secret (a Paystack secret key) is
  // opened only by the Paystack client and the webhook verifier; the rotation helper stays in
  // pii/. Anywhere else (a service, a router, a job) fails here.
  it('opens integration secrets only in the Paystack client and webhook verifier', () => {
    const src = join(import.meta.dirname, '..')
    const openers = /\bopenIntegrationSecret(?:With)?\b/g
    const allowed: Readonly<Record<string, readonly string[]>> = {
      [join('integrations', 'paystack', 'client.ts')]: ['openIntegrationSecret'],
      [join('integrations', 'paystack', 'webhook.ts')]: ['openIntegrationSecret'],
    }
    const found = sources(src)
      .filter((path) => !path.startsWith(join(src, 'pii')))
      .flatMap((path) => {
        const rel = path.slice(src.length + 1)
        return [...readFileSync(path, 'utf8').matchAll(openers)]
          .map((m) => m[0])
          .filter((name) => !(allowed[rel] ?? []).includes(name))
          .map((name) => `${rel} → ${name}`)
      })
    expect(found).toEqual([])
  })
})
