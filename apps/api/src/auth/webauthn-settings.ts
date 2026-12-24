// One source for a WebAuthn relying party (decisions 0019, 0067), read by the passkey plugin and
// by the console's in-place passkey check, so the two can't drift. Each surface has its own,
// fixed origin (lib/surface.ts#originFor): never one taken from the request.

export type WebAuthnSettings = {
  /** The surface's host name: passkeys are bound to it. */
  rpID: string
  rpName: string
  /** The exact origin a browser signs for. */
  origin: string
  /** Every passkey must check the person (biometric or PIN). */
  userVerification: 'required'
}

export function webAuthnSettings(origin: string): WebAuthnSettings {
  const url = new URL(origin)
  return {
    rpID: url.hostname,
    rpName: 'Vento Real Estate',
    origin: url.origin,
    userVerification: 'required',
  }
}
