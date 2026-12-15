/** "a•••@example.com": enough to recognise, not to read. */
export function maskEmail(email: string | null): string | null {
  if (!email) return null
  const [user = '', domain = ''] = email.split('@')
  // A one-character name ("a@example.com") still reads "a•••@…": the dots stand for any length,
  // so the mask never says how short the name is.
  return `${user.slice(0, 1)}•••@${domain}`
}
