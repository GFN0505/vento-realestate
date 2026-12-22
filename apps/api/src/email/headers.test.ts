import { describe, expect, it } from 'vitest'
import { createMailer, headerSafe, withSafeHeaders } from './mailer'
import type { MemoryMailer } from './transports/memory'

// Security review: a company or buyer name with CR/LF can't add a header to a letter email.

describe('email headers', () => {
  it('makes names and subjects one line', () => {
    expect(headerSafe('Vento Homes Ltd\r\nBcc: x@evil.example')).toBe(
      'Vento Homes Ltd Bcc: x@evil.example',
    )
    const safe = withSafeHeaders({
      to: 'a@example.com\r\nBcc: x@evil.example',
      subject: 'Letter\nof offer',
      html: '',
      text: '',
      tag: 'sales_letter',
      fromName: 'A\rB',
      replyTo: { name: 'C\nD', email: 'sales@example.com' },
    })
    expect([safe.to, safe.subject, safe.fromName, safe.replyTo?.name]).toEqual([
      'a@example.com Bcc: x@evil.example',
      'Letter of offer',
      'A B',
      'C D',
    ])
  })

  it('cleans every message the app mailer sends', async () => {
    const mailer = createMailer({
      EMAIL_TRANSPORT: 'memory',
      EMAIL_DEV_DIR: '',
      NODE_ENV: 'test',
    }) as MemoryMailer
    await mailer.send({
      to: 'a@example.com',
      subject: 'Hi\r\nX-Injected: 1',
      html: '',
      text: '',
      tag: 'sales_letter',
    })
    expect(mailer.messages[0]?.subject).toBe('Hi X-Injected: 1')
  })
})
