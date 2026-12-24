import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

// The production start-up checks (RUNBOOK §13): env.ts exits before anything listens.

function startWith(extra: Record<string, string>) {
  return spawnSync(process.execPath, ['--import', 'tsx', '-e', "await import('./src/env.ts')"], {
    cwd: new URL('..', import.meta.url).pathname,
    env: {
      PATH: process.env.PATH ?? '',
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://u:p@localhost:5432/x',
      BETTER_AUTH_SECRET: 'a'.repeat(40),
      WEB_ORIGIN: 'https://realestate.example.com',
      ADMIN_ORIGIN: 'https://admin.realestate.example.com',
      SUPPORT_EMAIL: 'support@example.com',
      ...extra,
    },
    encoding: 'utf8',
    timeout: 20_000,
  })
}

describe('production environment', { timeout: 30_000 }, () => {
  it('refuses to start without TRUSTED_IP_HEADER', () => {
    const run = startWith({})
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('TRUSTED_IP_HEADER: Required in production')
  })

  it('gets past that check with it set', () => {
    const run = startWith({ TRUSTED_IP_HEADER: 'x-real-ip' })
    expect(run.stderr).not.toContain('TRUSTED_IP_HEADER')
  })

  it('refuses to start without ADMIN_ORIGIN', () => {
    const run = startWith({ ADMIN_ORIGIN: '' })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('ADMIN_ORIGIN: Required in production')
  })

  it('refuses an admin origin over http', () => {
    const run = startWith({ ADMIN_ORIGIN: 'http://admin.realestate.example.com' })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('ADMIN_ORIGIN: Use https://')
  })

  it("refuses an admin origin on the web app's host", () => {
    const run = startWith({ ADMIN_ORIGIN: 'https://realestate.example.com:8443' })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain("ADMIN_ORIGIN: Use a different host from WEB_ORIGIN's")
  })
})
