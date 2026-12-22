import { type RenderedEmail, renderEmail } from './layout'

/**
 * To every other active owner when an owner supersedes a project's original budget (decision
 * 0038, security L8): nobody approves it, so every owner hears of it.
 */
export function budgetSupersededEmail(p: {
  ownerName: string
  organizationName: string
  projectName: string
  /** "₦3,050,000,000". */
  fromTotal: string
  toTotal: string
  version: number
  reason: string
  at: string
  on: string
  url: string
}): RenderedEmail {
  const subject = `Vento Real Estate: ${p.ownerName} superseded the original budget of ${p.projectName}`
  return renderEmail(subject, 'An original budget was superseded', [
    {
      kind: 'p',
      text: `${p.ownerName} superseded the original budget of ${p.projectName} in ${p.organizationName} at ${p.at} on ${p.on}: ${p.fromTotal} → ${p.toTotal} (version ${p.version}).`,
    },
    { kind: 'p', text: `Their reason: “${p.reason}”` },
    {
      kind: 'p',
      text: 'Nobody else approves this, so every owner is told. The earlier version stays in the budget history.',
    },
    { kind: 'button', label: 'Open the budget', url: p.url },
    {
      kind: 'small',
      text: "You're getting this because you're an owner. If you didn't expect this change, talk to the other owners.",
    },
  ])
}
