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

  // Ask (decision 0069): no key is allowed (every question then fails as no_model, not counted);
  // a model ID that isn't Claude's, or a bad support address, stops the start.
  it('starts without ANTHROPIC_API_KEY', () => {
    const run = startWith({ TRUSTED_IP_HEADER: 'x-real-ip' })
    expect(run.stderr).not.toContain('ANTHROPIC_API_KEY')
    expect(run.stderr).not.toContain('ASK_VENTO')
  })

  it('refuses an Ask model that isn’t a Claude model ID', () => {
    const run = startWith({ TRUSTED_IP_HEADER: 'x-real-ip', ASK_VENTO_MODEL: 'gpt-4o' })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('ASK_VENTO_MODEL: Use a Claude model ID')
  })

  // Paystack (decision 0087): the fake is refused in production, http is the default there, and
  // the live-keys switch takes on or off only.
  it('refuses the fake Paystack in production', () => {
    const run = startWith({ TRUSTED_IP_HEADER: 'x-real-ip', PAYSTACK_TRANSPORT: 'fake' })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('PAYSTACK_TRANSPORT: Use http in production')
  })

  it('starts with Paystack unset (http, live keys off) or with live keys on', () => {
    expect(startWith({ TRUSTED_IP_HEADER: 'x-real-ip' }).stderr).not.toContain('PAYSTACK')
    const on = startWith({
      TRUSTED_IP_HEADER: 'x-real-ip',
      PAYSTACK_TRANSPORT: 'http',
      PAYSTACK_LIVE_KEYS: 'on',
    })
    expect(on.stderr).not.toContain('PAYSTACK')
  })

  it('refuses a live-keys switch that isn’t on or off', () => {
    const run = startWith({ TRUSTED_IP_HEADER: 'x-real-ip', PAYSTACK_LIVE_KEYS: 'yes' })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('PAYSTACK_LIVE_KEYS')
  })

  it('refuses an Ask support email that isn’t one', () => {
    const run = startWith({ TRUSTED_IP_HEADER: 'x-real-ip', ASK_VENTO_SUPPORT_EMAIL: 'support' })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('ASK_VENTO_SUPPORT_EMAIL')
  })

  // Finance slice 12 PR 2: a checkout host that isn't a bare host name stops the start, never
  // silently dropped (a typo would otherwise refuse every card payment).
  it.each([
    'https://checkout.paystack.com',
    'checkout.paystack.com:443',
    'checkout.paystack.com,',
    'evil/x',
  ])('refuses the checkout host %j', (hosts) => {
    const run = startWith({ TRUSTED_IP_HEADER: 'x-real-ip', PAYSTACK_CHECKOUT_HOSTS: hosts })
    expect(run.status).toBe(1)
    expect(run.stderr).toContain('PAYSTACK_CHECKOUT_HOSTS')
  })

  it('takes a list of checkout hosts', () => {
    const run = startWith({
      TRUSTED_IP_HEADER: 'x-real-ip',
      PAYSTACK_TRANSPORT: 'http',
      PAYSTACK_CHECKOUT_HOSTS: 'checkout.paystack.com, Pay.Example.com',
    })
    expect(run.stderr).not.toContain('PAYSTACK_CHECKOUT_HOSTS')
  })
})
