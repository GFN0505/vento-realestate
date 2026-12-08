import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { findRepoRoot } from '@/lib/repo-root'
import { type EmailMessage, type Mailer, type SendResult, sendEachInTurn } from '../mailer'

/** First link or 6-digit code, so a developer can act on the email from the console. */
export function firstActionable(text: string): string | undefined {
  return text.match(/https?:\/\/\S+/)?.[0] ?? text.match(/\b\d{6}\b/)?.[0]
}

/**
 * Development: nothing leaves the machine. Prints a one-line summary and writes the full
 * message as JSON (Playwright reads these to get verification codes).
 */
export function createDevTransport(dir: string): Mailer {
  const root = findRepoRoot(import.meta.dirname) ?? process.cwd()
  const folder = isAbsolute(dir) ? dir : join(root, dir)
  const send = async (message: EmailMessage): Promise<SendResult> => {
    await mkdir(folder, { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const safeTo = message.to.replace(/[^a-z0-9@._-]/gi, '_')
    const file = join(folder, `${stamp}-${message.tag}-${safeTo}.json`)
    // Attachments are listed by name and size: their bytes would bury the message.
    const attachments = message.attachments?.map((a) => ({
      name: a.name,
      contentType: a.contentType,
      bytes: a.content.byteLength,
    }))
    await writeFile(
      file,
      JSON.stringify({ ...message, attachments, sentAt: new Date().toISOString() }, null, 2),
    )
    process.stdout.write(
      `\n[dev email] to ${message.to}: ${message.subject}\n  ${firstActionable(message.text) ?? ''}\n  saved ${file}\n`,
    )
    return { status: 'sent', messageId: `dev-${randomUUID()}` }
  }
  return { send, sendBatch: (messages) => sendEachInTurn(send, messages) }
}
