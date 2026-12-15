/** "a•••@example.com": enough to recognise, not to read. */
export function maskEmail(email: string | null): string | null {
  if (!email) return null
  const [user = '', domain = ''] = email.split('@')
  return `${user.slice(0, 1)}•••@${domain}`
}
