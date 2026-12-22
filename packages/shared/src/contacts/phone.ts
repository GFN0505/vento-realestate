// Phone numbers (Sales slice 2 plan §2). Buyers' phones are stored in E.164 ("+447911123456");
// vendors' as typed ("0803 000 4101"). `phoneKey` makes both comparable for the duplicate check.
// Its SQL twin is `contact_phone_key()` in migration 0049, which fills `contacts.phone_key` for
// every row: the parity test in apps/api keeps the two equal, so change both together.

/** Fewer digits than this is not a number anyone can be reached on. */
const MIN_KEY_DIGITS = 7

/**
 * The digits of a phone number in international form, or null when it isn't one:
 * 1. only digits are kept;
 * 2. a leading `+` means the digits are already international;
 * 3. a leading `00` (international dialling) is dropped;
 * 4. a Nigerian mobile written nationally (`0` + 70/71/80/81/90/91 + 8 digits) gains 234;
 * 5. the same without its leading 0 (10 digits) gains 234;
 * 6. fewer than 7 digits gives null.
 * Other national numbers ("07911 123456") stay as typed: forms always send E.164.
 */
export function phoneKey(raw: string | null | undefined): string | null {
  if (raw == null) return null
  const digits = raw.replace(/\D/g, '')
  let key: string
  if (/^\s*\+/.test(raw)) key = digits
  else if (digits.startsWith('00')) key = digits.slice(2)
  else if (/^0[789][01]\d{8}$/.test(digits)) key = `234${digits.slice(1)}`
  else if (/^[789][01]\d{8}$/.test(digits)) key = `234${digits}`
  else key = digits
  return key.length >= MIN_KEY_DIGITS ? key : null
}

/** E.164: a plus, a country code and up to 15 digits in all. */
export const E164_PATTERN = /^\+[1-9]\d{7,14}$/
