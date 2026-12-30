import { createAuth } from '@/auth/auth'
import { db, pool } from '@/db/client'
import { createMailer } from '@/email/mailer'
import { env } from '@/env'
import { createPaystack } from '@/integrations/paystack/transport'
import { requestScope, runWithRequestScope } from '@/lib/request-scope'
import { CONSOLE_ON_ADMIN_HOST } from '@/lib/surface'
import { createStorage } from '@/storage'
import { terminalIo } from './io'
import { operatorIdentity } from './operator'
import { runCommand } from './run'

// `pnpm flags …`, `pnpm plans …`, `pnpm superadmin …`, `pnpm approvals …`, `pnpm files …`,
// `pnpm imports …`, `pnpm pii …`, `pnpm sales …`, `pnpm payments …`, `pnpm finance …`, `pnpm ask …` (production: node
// dist/platform/cli/main.mjs flags …). Runs where devops grants database access; there is no web endpoint until the console.
const [group = '', ...args] = process.argv.slice(2)
const operator = operatorIdentity()
const mailer = createMailer(env)
// The command line resets only staff passwords, so its links go where staff sign in: the admin
// host once the console moves there (decision 0067), the web app until then.
const auth = createAuth({ db, mailer, surface: CONSOLE_ON_ADMIN_HOST ? 'console' : 'app' })

/** A super-admin's reset: Better Auth's own single-use link, outside the inbox's hourly cap. */
async function requestPasswordReset(email: string): Promise<void> {
  const scope = { ...requestScope(), requestId: 'cli', auth: { adminResetLink: true } }
  await runWithRequestScope(scope, () =>
    auth.api.requestPasswordReset({ body: { email, redirectTo: '/reset-password' } }),
  )
}

try {
  process.exitCode = await runCommand(group, args, {
    db,
    io: terminalIo(),
    operator,
    mailer,
    storage: createStorage(env),
    paystack: createPaystack(env),
    requestPasswordReset,
    now: () => new Date(),
    // Set only in the scheduler's environment: lets plans notify-trials, approvals expire,
    // files sweep, imports sweep, sales sweep, payments remind, finance catch-up,
    // credit-notes-send and paystack-sweep and ask sweep run without --by.
    scheduled: process.env.VENTO_CRON === '1',
  })
} finally {
  await pool.end()
}
