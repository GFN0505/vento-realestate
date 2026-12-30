/*
 * Paystack's channel in words (Finance slice 12), for a receipt Paystack recorded and a payment in
 * Unmatched money in. Paystack's own names stay off the screen; an unknown one reads as itself,
 * spaced and capitalised, rather than as a code.
 */

const CHANNELS: Readonly<Record<string, string>> = {
  card: 'Card',
  dedicated_nuban: 'Transfer to a dedicated account',
  bank_transfer: 'Bank transfer',
  bank: 'Bank account',
  ussd: 'USSD',
  qr: 'QR code',
  mobile_money: 'Mobile money',
  eft: 'EFT',
  apple_pay: 'Apple Pay',
}

export function channelText(channel: string): string {
  const known = CHANNELS[channel]
  if (known) return known
  const words = channel.replaceAll('_', ' ').trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Paystack'
}
